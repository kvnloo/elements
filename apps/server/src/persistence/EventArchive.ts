// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- synchronous fsync-before-commit file append
/**
 * Archive of rows the event-log pruner is about to delete from `orchestration_events`, appended
 * (one zstd frame per call, gzip if zstd is missing) inside the delete transaction. At-least-once:
 * dedupe on `sequence`. Env: T3_EVENT_ARCHIVE=0 disables, T3_EVENT_ARCHIVE_DIR overrides the
 * directory, T3_EVENT_LOG_RETENTION_DAYS sets retention.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

export const ARCHIVE_SUBDIRECTORY = NodePath.join("archive", "orchestration_events");

export function isEventArchiveEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.T3_EVENT_ARCHIVE?.trim().toLowerCase();
  return !(raw === "0" || raw === "false" || raw === "off" || raw === "no");
}

/** Days of event history the pruner keeps. Unset or invalid keeps the shipped default of 1. */
export function eventLogRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.T3_EVENT_LOG_RETENTION_DAYS);
  return env.T3_EVENT_LOG_RETENTION_DAYS?.trim() && Number.isFinite(parsed) && parsed > 0
    ? parsed
    : 1;
}

/**
 * Archive directory for a database file, or undefined when there is nowhere to write (in-memory
 * database and no override).
 */
export function resolveArchiveDirectory(
  databaseFile: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const override = env.T3_EVENT_ARCHIVE_DIR?.trim();
  if (override) return NodePath.resolve(override);
  if (!databaseFile) return undefined;
  return NodePath.join(NodePath.dirname(databaseFile), ARCHIVE_SUBDIRECTORY);
}

function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") {
    return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  }
  if (value instanceof Uint8Array) {
    return { $blob_base64: Buffer.from(value).toString("base64") };
  }
  return value;
}

export function encodeRows(rows: ReadonlyArray<Record<string, unknown>>): Buffer {
  return Buffer.from(rows.map((row) => `${JSON.stringify(row, jsonReplacer)}\n`).join(""), "utf8");
}

type Compressor = { readonly extension: string; readonly compress: (input: Buffer) => Buffer };

const zstd = (NodeZlib as { zstdCompressSync?: (input: Buffer) => Buffer }).zstdCompressSync;
export const defaultCompressor: Compressor =
  typeof zstd === "function"
    ? { extension: "jsonl.zst", compress: (input) => zstd(input) }
    : { extension: "jsonl.gz", compress: (input) => NodeZlib.gzipSync(input) };

/**
 * Appends one compressed frame holding `rows` and fsyncs the file (and the directory when the file
 * is new) before returning. Throws on any failure; the caller must then not delete the rows.
 * Returns the file written.
 */
export function appendEventArchive(
  directory: string,
  rows: ReadonlyArray<Record<string, unknown>>,
  options: { readonly now?: Date; readonly compressor?: Compressor } = {},
): string {
  const compressor = options.compressor ?? defaultCompressor;
  const day = (options.now ?? new Date()).toISOString().slice(0, 10);
  const file = NodePath.join(directory, `${day}.${compressor.extension}`);
  const frame = compressor.compress(encodeRows(rows));
  NodeFS.mkdirSync(directory, { recursive: true });
  const existed = NodeFS.existsSync(file);
  const fd = NodeFS.openSync(file, "a");
  try {
    let offset = 0;
    while (offset < frame.length) offset += NodeFS.writeSync(fd, frame, offset);
    NodeFS.fsyncSync(fd);
  } finally {
    NodeFS.closeSync(fd);
  }
  if (!existed) {
    const dirFd = NodeFS.openSync(directory, "r");
    try {
      NodeFS.fsyncSync(dirFd);
    } finally {
      NodeFS.closeSync(dirFd);
    }
  }
  return file;
}
