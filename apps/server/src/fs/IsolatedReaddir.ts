// @effect-diagnostics nodeBuiltinImport:off globalTimers:off extendsNativeError:off - a process pool beneath the Effect runtime; it exists so a stuck syscall can never reach it
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";

/**
 * Directory listings run in a helper process, never on the server's 4-thread libuv pool: a listing
 * stuck in the kernel (privacy prompt, hung NFS, dead FUSE) cannot be cancelled and would pin a thread.
 * A helper that does not answer is killed with SIGKILL and replaced.
 */

export const HELPER_COUNT = 4;
/** After this long without an answer the helper is presumed stuck in the kernel and is killed. */
export const HELPER_REAP_MS = 10_000;
/** Killed helpers that have not exited yet (uninterruptible sleep). Past this, listings fail fast. */
export const MAX_UNREAPED_HELPERS = 8;
export const MAX_QUEUED_REQUESTS = 256;

export type DirectoryEntryKind = "file" | "directory" | "symlink" | "other";

/** The slice of `fs.Dirent` the server uses. */
export interface DirectoryEntry {
  readonly name: string;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export class DirectoryReadError extends Error {
  override readonly name = "DirectoryReadError";
  readonly code: string | undefined;
  readonly stuck: boolean;
  constructor(message: string, code: string | undefined, stuck: boolean) {
    super(message);
    this.code = code;
    this.stuck = stuck;
  }
}

/**
 * The helper's program: JSON lines in, JSON lines out. Self-contained, it is shipped as text to `node -e`.
 * @internal
 */
export function runReaddirHelper(): void {
  const fs = process.getBuiltinModule("node:fs");
  let pending = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    pending += chunk;
    for (let at = pending.indexOf("\n"); at >= 0; at = pending.indexOf("\n")) {
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      if (line === "") continue;
      const request = JSON.parse(line) as { id: number; dir: string; recursive?: boolean };
      let reply: unknown;
      try {
        if (request.recursive) {
          reply = { id: request.id, names: fs.readdirSync(request.dir, { recursive: true }) };
        } else {
          reply = {
            id: request.id,
            entries: fs
              .readdirSync(request.dir, { withFileTypes: true })
              .map((entry: { name: string; isDirectory(): boolean; isSymbolicLink(): boolean; isFile(): boolean }) => [
                entry.name,
                entry.isDirectory() ? "d" : entry.isSymbolicLink() ? "l" : entry.isFile() ? "f" : "o",
              ]),
          };
        }
      } catch (error) {
        const failure = error as { code?: string; message?: string };
        reply = { id: request.id, error: { code: failure.code, message: failure.message } };
      }
      process.stdout.write(`${JSON.stringify(reply)}\n`);
    }
  });
  process.stdin.on("end", () => process.exit(0));
}

const helperSource = () => `(${runReaddirHelper.toString()})()`;

export interface HelperLaunch {
  /** Single executables host the helper behind a hidden subcommand and have no `-e`. */
  readonly executablePath: string;
  readonly isExecutable: boolean;
}

interface Request {
  readonly id: number;
  readonly dir: string;
  readonly recursive: boolean;
  resolve(reply: Reply): void;
  reject(error: Error): void;
}

type Reply =
  | { readonly id: number; readonly entries: ReadonlyArray<readonly [string, string]> }
  | { readonly id: number; readonly names: ReadonlyArray<string> }
  | { readonly id: number; readonly error: { readonly code?: string; readonly message?: string } };

interface Helper {
  readonly process: NodeChildProcess.ChildProcess;
  current: Request | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  buffer: string;
  dead: boolean;
}

const kindOf = (code: string): DirectoryEntryKind =>
  code === "d" ? "directory" : code === "l" ? "symlink" : code === "f" ? "file" : "other";

const entryOf = (name: string, kind: DirectoryEntryKind): DirectoryEntry => ({
  name,
  isFile: () => kind === "file",
  isDirectory: () => kind === "directory",
  isSymbolicLink: () => kind === "symlink",
});

export class ReaddirIsolation {
  private readonly helpers = new Set<Helper>();
  private readonly queue: Request[] = [];
  private unreaped = 0;
  private nextId = 1;
  private closed = false;

  private readonly launch: HelperLaunch;
  private readonly options: { readonly reapAfterMs?: number; readonly helperCount?: number };

  constructor(
    launch: HelperLaunch,
    options: { readonly reapAfterMs?: number; readonly helperCount?: number } = {},
  ) {
    this.launch = launch;
    this.options = options;
  }

  /** Helpers started and not yet exited, including killed ones the kernel has not released. */
  stats() {
    return { live: this.helpers.size, unreaped: this.unreaped, queued: this.queue.length };
  }

  readdir(dir: string): Promise<ReadonlyArray<DirectoryEntry>> {
    return this.request(dir, false).then((reply) => {
      if (!("entries" in reply)) throw new DirectoryReadError("Malformed helper reply", undefined, false);
      return reply.entries.map(([name, code]) => entryOf(name, kindOf(code)));
    });
  }

  readdirRecursive(dir: string): Promise<ReadonlyArray<string>> {
    return this.request(dir, true).then((reply) => {
      if (!("names" in reply)) throw new DirectoryReadError("Malformed helper reply", undefined, false);
      return reply.names;
    });
  }

  close(): void {
    this.closed = true;
    for (const helper of this.helpers) this.kill(helper, new DirectoryReadError("Shutting down", undefined, false));
    for (const request of this.queue.splice(0)) request.reject(new DirectoryReadError("Shutting down", undefined, false));
  }

  private request(dir: string, recursive: boolean): Promise<Reply> {
    return new Promise<Reply>((resolve, reject) => {
      if (this.closed) return reject(new DirectoryReadError("Shutting down", undefined, false));
      if (this.unreaped >= MAX_UNREAPED_HELPERS) {
        return reject(
          new DirectoryReadError(
            `Directory listings are suspended: ${this.unreaped} helpers are stuck in the kernel`,
            "EBUSY",
            true,
          ),
        );
      }
      if (this.queue.length >= MAX_QUEUED_REQUESTS) {
        return reject(new DirectoryReadError("Too many directory listings queued", "EBUSY", false));
      }
      this.queue.push({ id: this.nextId++, dir, recursive, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    while (this.queue.length > 0) {
      let helper = [...this.helpers].find((candidate) => !candidate.dead && !candidate.current);
      if (!helper) {
        const live = [...this.helpers].filter((candidate) => !candidate.dead).length;
        if (live >= (this.options.helperCount ?? HELPER_COUNT)) return;
        helper = this.spawn();
        if (!helper) {
          for (const request of this.queue.splice(0)) {
            request.reject(new DirectoryReadError("Could not start a directory helper", "EAGAIN", false));
          }
          return;
        }
      }
      const request = this.queue.shift()!;
      helper.current = request;
      helper.timer = setTimeout(() => {
        this.kill(
          helper,
          new DirectoryReadError(
            `Directory listing did not return in ${this.options.reapAfterMs ?? HELPER_REAP_MS}ms: ${request.dir}`,
            "ETIMEDOUT",
            true,
          ),
        );
      }, this.options.reapAfterMs ?? HELPER_REAP_MS);
      helper.process.stdin!.write(
        `${JSON.stringify({ id: request.id, dir: request.dir, recursive: request.recursive })}\n`,
      );
    }
  }

  private spawn(): Helper | undefined {
    const { executablePath, isExecutable } = this.launch;
    let child: NodeChildProcess.ChildProcess;
    try {
      child = NodeChildProcess.spawn(
        executablePath,
        isExecutable ? ["__fs-helper"] : ["-e", helperSource()],
        {
          stdio: ["pipe", "pipe", "ignore"],
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        },
      );
    } catch {
      return undefined;
    }
    const helper: Helper = { process: child, current: undefined, timer: undefined, buffer: "", dead: false };
    this.helpers.add(helper);
    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", (chunk: string) => {
      helper.buffer += chunk;
      for (let at = helper.buffer.indexOf("\n"); at >= 0; at = helper.buffer.indexOf("\n")) {
        const line = helper.buffer.slice(0, at);
        helper.buffer = helper.buffer.slice(at + 1);
        const request = helper.current;
        if (line === "" || !request) continue;
        helper.current = undefined;
        clearTimeout(helper.timer);
        const reply = JSON.parse(line) as Reply;
        if ("error" in reply) {
          request.reject(new DirectoryReadError(reply.error.message ?? "readdir failed", reply.error.code, false));
        } else {
          request.resolve(reply);
        }
        this.pump();
      }
    });
    child.stdin!.on("error", () => {});
    child.on("error", () => this.retire(helper, new DirectoryReadError("Directory helper failed", "EIO", false)));
    child.on("exit", () => {
      this.helpers.delete(helper);
      if (helper.dead) this.unreaped = Math.max(0, this.unreaped - 1);
      this.retire(helper, new DirectoryReadError("Directory helper exited", "EIO", false));
    });
    return helper;
  }

  private kill(helper: Helper, error: DirectoryReadError): void {
    if (!helper.dead) {
      helper.dead = true;
      this.unreaped += 1;
      helper.process.kill("SIGKILL");
    }
    this.retire(helper, error);
  }

  private retire(helper: Helper, error: DirectoryReadError): void {
    clearTimeout(helper.timer);
    const request = helper.current;
    helper.current = undefined;
    request?.reject(error);
    helper.dead = true;
    if (!this.closed) this.pump();
  }
}

let shared: ReaddirIsolation | undefined;

/** Installed once by the server at start-up; without it (tests, CLI) listings use the plain call. */
export const installReaddirIsolation = (launch: HelperLaunch | undefined): void => {
  shared?.close();
  shared = launch ? new ReaddirIsolation(launch) : undefined;
};

export const isolatedReaddir = async (dir: string): Promise<ReadonlyArray<DirectoryEntry>> =>
  shared ? shared.readdir(dir) : NodeFSP.readdir(dir, { withFileTypes: true });

export const isolatedReaddirNames = async (dir: string): Promise<ReadonlyArray<string>> =>
  shared ? (await shared.readdir(dir)).map((entry) => entry.name) : NodeFSP.readdir(dir);

export const isolatedReaddirRecursive = async (dir: string): Promise<ReadonlyArray<string>> =>
  shared ? shared.readdirRecursive(dir) : NodeFSP.readdir(dir, { recursive: true });
