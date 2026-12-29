// oxlint-disable effecttsgo/node-builtin-import, t3code/no-mock-soup-in-tests -- test creates real Hermes SQLite fixtures and stubs non-Hermes orchestrator deps.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerSettingsError } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
  OrchestrationV2ServerCommand,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ThreadHermesRun } from "@t3tools/contracts/hermesRuns";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { ServerConfig } from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as TurnItemPositionStore from "../orchestration-v2/TurnItemPositionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { HERMES_STATE_DDL, insertHermesMessage, insertHermesSession } from "./hermesRunFixtures.ts";
import * as HermesRunService from "./HermesRunService.ts";

const PROJECT_ID = ProjectId.make("project-fork");
const project: OrchestrationProjectShell = {
  id: PROJECT_ID,
  title: "t3code-hermes",
  workspaceRoot: "/w/t3code-hermes",
  repositoryIdentity: {
    canonicalKey: "github.com/nateweav/t3code-hermes",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/NateWeav/t3code-hermes.git",
    },
    displayName: "NateWeav/t3code-hermes",
    provider: SourceControlProviderKind.make("github"),
    owner: "NateWeav",
    name: "t3code-hermes",
  },
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
};

const liveRun = (sessionId: string): ThreadHermesRun => ({
  profile: "upstream-sync",
  sourceKey: "webhook:upstream-sync",
  sourceLabel: "webhook/upstream-sync",
  sessionId,
  latestSessionId: sessionId,
  live: true,
});

const liveThread = (sessionId: string) =>
  ({
    id: ThreadId.make(`hermes-run:upstream-sync:${sessionId}`),
    projectId: PROJECT_ID,
    providerInstanceId: ProviderInstanceId.make("hermes"),
    deletedAt: null,
    hermesRun: liveRun(sessionId),
  }) as unknown as OrchestrationV2AppThread;

/** A Hermes home with the resolver's profile: its route, filter script, and state store. */
function makeHermesHome() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-hermes-home-"));
  const home = NodePath.join(root, "profiles", "upstream-sync");
  NodeFS.mkdirSync(NodePath.join(home, "scripts"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(home, "config.yaml"),
    `platforms:
  webhook:
    extra:
      routes:
        upstream-sync:
          events: [issues]
          prompt: "Resolve the upstream conflict"
          script: t3code-upstream-conflict.py
`,
  );
  NodeFS.writeFileSync(
    NodePath.join(home, "scripts", "t3code-upstream-conflict.py"),
    'REPOSITORY = "NateWeav/t3code-hermes"\n',
  );
  const db = new NodeSqlite.DatabaseSync(NodePath.join(home, "state.db"));
  db.exec(HERMES_STATE_DDL);
  db.close();
  const withDb = (write: (db: NodeSqlite.DatabaseSync) => void) => {
    const handle = new NodeSqlite.DatabaseSync(NodePath.join(home, "state.db"));
    try {
      write(handle);
    } finally {
      handle.close();
    }
  };
  return { root, home, withDb };
}

function makeLayer(
  root: string,
  options: {
    readonly hermesEnabled?: boolean;
    readonly liveThreads?: ReadonlyArray<OrchestrationV2AppThread>;
    /** Items the threads already hold, as the projection would return them. */
    readonly existingItems?: ReadonlyArray<OrchestrationV2TurnItem>;
    /** Fails the first event sink write, as a transient failure would. */
    readonly failFirstWrite?: boolean;
    /** Fails a write holding an event id already stored, as the event store's unique key does. */
    readonly rejectDuplicateEvents?: boolean;
    /** Fails the first N settings reads with a transient ServerSettingsError. */
    readonly failSettingsReads?: number;
    /** Controls project lookup behavior: present (default), missing, or failFirst. */
    readonly projectShellMode?: "present" | "missing" | "failFirst";
  } = {},
) {
  let failWrite = options.failFirstWrite ?? false;
  let remainingSettingsFailures = options.failSettingsReads ?? 0;
  let failNextProjectRead = options.projectShellMode === "failFirst";
  const dispatched: OrchestrationV2ServerCommand[] = [];
  const written: OrchestrationV2DomainEvent[] = [];
  const items = new Map((options.existingItems ?? []).map((item) => [item.id, item]));
  const threads = new Map<ThreadId, OrchestrationV2AppThread>(
    (options.liveThreads ?? []).map((thread) => [thread.id, thread]),
  );
  let ordinal = 0;
  const dependencies = Layer.mergeAll(
    Layer.mock(Orchestrator.OrchestratorV2)({
      dispatch: (command) =>
        Effect.sync(() => {
          dispatched.push(command);
          if (command.type === "thread.create") {
            threads.set(command.threadId, {
              id: command.threadId,
              projectId: command.projectId,
              providerInstanceId: command.modelSelection.instanceId,
              deletedAt: null,
            } as unknown as OrchestrationV2AppThread);
          }
          if (command.type === "thread.hermes-run.set") {
            const thread = threads.get(command.threadId);
            if (thread) threads.set(command.threadId, { ...thread, hermesRun: command.hermesRun });
          }
          return { sequence: dispatched.length, storedEvents: [] };
        }),
    }),
    Layer.mock(ProjectionStore.ProjectionStoreV2)({
      getThreadShell: (threadId) =>
        Effect.sync(
          () =>
            (threads.get(threadId) as unknown as OrchestrationV2ThreadShell | undefined) ?? null,
        ),
      getThread: (threadId) => {
        const thread = threads.get(threadId);
        return thread
          ? Effect.succeed(thread)
          : Effect.fail(new ProjectionStore.ProjectionStoreThreadNotFoundError({ threadId }));
      },
      getLiveHermesRunThreads: () =>
        Effect.sync(() => [...threads.values()].filter((thread) => thread.hermesRun?.live)),
      getThreadRecords: (threadId) =>
        Effect.sync(
          () =>
            ({
              thread: threads.get(threadId),
              turnItems: [...items.values()].filter((item) => item.threadId === threadId),
            }) as never,
        ),
    }),
    Layer.mock(EventSink.EventSinkV2)({
      write: ({ events }) =>
        Effect.suspend(() => {
          if (failWrite) {
            failWrite = false;
            return Effect.die(new Error("transient"));
          }
          if (options.rejectDuplicateEvents) {
            const ids = [...written, ...events].map((event) => event.id);
            if (new Set(ids).size !== ids.length) return Effect.die(new Error("UNIQUE event_id"));
          }
          for (const event of events) {
            written.push(event);
            if (event.type === "turn-item.updated") items.set(event.payload.id, event.payload);
          }
          return Effect.succeed([]);
        }),
    }),
    Layer.mock(TurnItemPositionStore.TurnItemPositionStoreV2)({
      normalize: (item) => Effect.sync(() => ({ ...item, ordinal: (ordinal += 1) })),
    }),
    Layer.mock(ProjectService.ProjectService)({
      listShells: () => Effect.succeed(options.projectShellMode === "missing" ? [] : [project]),
      getShell: (projectId) =>
        Effect.suspend(() => {
          if (failNextProjectRead) {
            failNextProjectRead = false;
            return Effect.fail(
              new ProjectService.ProjectOperationError({
                operation: "read-project",
                projectId,
                cause: new Error("transient project store failure"),
              }),
            );
          }
          if (options.projectShellMode === "missing") return Effect.succeedNone;
          return Effect.succeed(projectId === PROJECT_ID ? Option.some(project) : Option.none());
        }),
    }),
    remainingSettingsFailures > 0
      ? Layer.effect(
          ServerSettings.ServerSettingsService,
          Effect.gen(function* () {
            const inner = yield* ServerSettings.ServerSettingsService;
            return ServerSettings.ServerSettingsService.of({
              ...inner,
              getSettings: Effect.suspend(() => {
                if (remainingSettingsFailures > 0) {
                  remainingSettingsFailures -= 1;
                  return Effect.fail(
                    new ServerSettingsError({
                      settingsPath: "/tmp/settings.json",
                      operation: "read-file",
                      cause: new Error("transient settings read failure"),
                    }),
                  );
                }
                return inner.getSettings;
              }),
            });
          }),
        ).pipe(
          Layer.provide(
            ServerSettings.layerTest({
              providerInstances: {
                [ProviderInstanceId.make("hermes")]: {
                  driver: ProviderDriverKind.make("hermes"),
                  enabled: options.hermesEnabled ?? true,
                  environment: [{ name: "HERMES_HOME", value: root, sensitive: false }],
                },
              },
            }),
          ),
        )
      : ServerSettings.layerTest({
          providerInstances: {
            [ProviderInstanceId.make("hermes")]: {
              driver: ProviderDriverKind.make("hermes"),
              enabled: options.hermesEnabled ?? true,
              environment: [{ name: "HERMES_HOME", value: root, sensitive: false }],
            },
          },
        }),
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-hermes-runs-" }),
  );
  return {
    dispatched,
    written,
    itemEvents: () =>
      written.flatMap((event) => (event.type === "turn-item.updated" ? [event.payload] : [])),
    layer: HermesRunService.layer.pipe(
      Layer.provide(dependencies),
      Layer.provide(NodeServices.layer),
    ),
  };
}

const nowSeconds = Effect.map(Clock.currentTimeMillis, (millis) => millis / 1000);

describe("HermesRunService", () => {
  it.live("discovers a profile's webhook route and suggests the repository it names", () => {
    const hermes = makeHermesHome();
    const { layer } = makeLayer(hermes.root);
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      const listed = yield* service.listSources;
      expect(listed.hermesEnabled).toBe(true);
      expect(listed.sources).toMatchObject([
        {
          profile: "upstream-sync",
          sourceKey: "webhook:upstream-sync",
          kind: "webhook",
          label: "upstream-sync",
          detail: "issues",
          configured: true,
          projectId: null,
          suggestedProjectId: PROJECT_ID,
        },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.live("mirrors a switched-on source's run from start to finish, once", () => {
    const hermes = makeHermesHome();
    const { layer, dispatched, written, itemEvents } = makeLayer(hermes.root);
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      const switchedOn = yield* service.setSource({
        profile: "upstream-sync",
        sourceKey: "webhook:upstream-sync",
        projectId: PROJECT_ID,
      });
      expect(switchedOn.sources[0]?.projectId).toBe(PROJECT_ID);

      const startedAt = (yield* nowSeconds) + 1;
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-1",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          toolCallCount: 1,
          model: "gpt-5.6-sol",
          billingProvider: "openai-codex",
        });
        insertHermesMessage(db, {
          sessionId: "run-1",
          role: "user",
          content: "Resolve the upstream conflict",
          timestamp: startedAt,
        });
        insertHermesMessage(db, {
          sessionId: "run-1",
          role: "assistant",
          toolCalls: [{ id: "call-1", name: "terminal", args: { command: "gh pr create --fill" } }],
          timestamp: startedAt + 1,
        });
        insertHermesMessage(db, {
          sessionId: "run-1",
          role: "tool",
          toolCallId: "call-1",
          content: JSON.stringify({
            output: "https://github.com/NateWeav/t3code-hermes/pull/72",
            exit_code: 0,
          }),
          timestamp: startedAt + 2,
        });
      });

      yield* service.sync;
      expect(dispatched.map((command) => command.type)).toEqual([
        "thread.create",
        "thread.hermes-run.set",
        "thread.pull-request.link",
      ]);
      expect(dispatched[0]).toMatchObject({
        modelSelection: { model: "openai-codex:gpt-5.6-sol" },
        createdBy: "system",
      });
      expect(dispatched[1]).toMatchObject({
        hermesRun: { profile: "upstream-sync", sourceLabel: "webhook/upstream-sync", live: true },
      });
      expect(dispatched[2]).toMatchObject({ repository: "nateweav/t3code-hermes", number: 72 });
      expect(written.map((event) => event.type)).toEqual([
        "message.updated",
        "turn-item.updated",
        "turn-item.updated",
        "turn-item.updated",
      ]);
      expect(itemEvents().map((item) => [item.type, item.status, item.runId])).toEqual([
        ["user_message", "completed", null],
        ["command_execution", "running", null],
        ["command_execution", "completed", null],
      ]);

      hermes.withDb((db) => {
        insertHermesMessage(db, {
          sessionId: "run-1",
          role: "assistant",
          content: "Blocked: ChatComposer.tsx needs your call. PR left open.",
          timestamp: startedAt + 3,
        });
        db.prepare(
          "UPDATE sessions SET ended_at = ?, end_reason = 'webhook_complete' WHERE id = 'run-1'",
        ).run(startedAt + 4);
      });
      dispatched.length = 0;
      written.length = 0;
      yield* service.sync;
      expect(itemEvents().map((item) => item.type)).toEqual(["assistant_message"]);
      expect(dispatched).toMatchObject([
        { type: "thread.hermes-run.set", hermesRun: { live: false } },
      ]);

      dispatched.length = 0;
      written.length = 0;
      yield* service.sync;
      expect(dispatched).toEqual([]);
      expect(written).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.live("never creates a thread for a run that had nothing to report", () => {
    const hermes = makeHermesHome();
    const { layer, dispatched, written } = makeLayer(hermes.root);
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      yield* service.setSource({
        profile: "upstream-sync",
        sourceKey: "webhook:upstream-sync",
        projectId: PROJECT_ID,
      });
      const startedAt = (yield* nowSeconds) + 1;
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-quiet",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          endedAt: startedAt + 2,
          endReason: "webhook_complete",
          toolCallCount: 1,
        });
        insertHermesMessage(db, {
          sessionId: "run-quiet",
          role: "assistant",
          toolCalls: [{ id: "call-q", name: "terminal", args: { command: "git fetch" } }],
          timestamp: startedAt,
        });
        insertHermesMessage(db, {
          sessionId: "run-quiet",
          role: "assistant",
          content: "[SILENT]",
          timestamp: startedAt + 1,
        });
      });
      yield* service.sync;
      expect(dispatched).toEqual([]);
      expect(written).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.live("finishes a run that was live across a restart without rewriting its transcript", () => {
    const hermes = makeHermesHome();
    const thread = liveThread("run-restart");
    // The source is no longer switched on: the run must still finish.
    const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
      liveThreads: [thread],
      // The first message was mirrored before the restart.
      existingItems: [
        {
          id: `${thread.id}:m1`,
          threadId: thread.id,
          status: "completed",
        } as unknown as OrchestrationV2TurnItem,
      ],
    });
    return Effect.gen(function* () {
      const startedAt = (yield* nowSeconds) - 60;
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-restart",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          endedAt: startedAt + 30,
          endReason: "webhook_complete",
          toolCallCount: 1,
        });
        insertHermesMessage(db, {
          sessionId: "run-restart",
          role: "assistant",
          content: "Looking at the conflict.",
          timestamp: startedAt + 10,
        });
        insertHermesMessage(db, {
          sessionId: "run-restart",
          role: "assistant",
          content: "Needs your call on the composer.",
          timestamp: startedAt + 20,
        });
      });
      const service = yield* HermesRunService.HermesRunService;
      yield* service.sync;
      expect(itemEvents().map((item) => item.id)).toEqual([`${thread.id}:m2`]);
      expect(dispatched).toMatchObject([
        { type: "thread.hermes-run.set", threadId: thread.id, hermesRun: { live: false } },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.live("writes a batch that repeats a tool call once, instead of failing it whole", () => {
    const hermes = makeHermesHome();
    const { layer, written } = makeLayer(hermes.root, { rejectDuplicateEvents: true });
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      yield* service.setSource({
        profile: "upstream-sync",
        sourceKey: "webhook:upstream-sync",
        projectId: PROJECT_ID,
      });
      const startedAt = (yield* nowSeconds) + 1;
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-repeat",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          toolCallCount: 1,
        });
        // An older Hermes copies a call and its result forward without a message_uid.
        for (const offset of [0, 10]) {
          insertHermesMessage(db, {
            sessionId: "run-repeat",
            role: "assistant",
            toolCalls: [{ id: "call-r", name: "terminal", args: { command: "git fetch" } }],
            timestamp: startedAt + offset,
          });
          insertHermesMessage(db, {
            sessionId: "run-repeat",
            role: "tool",
            toolCallId: "call-r",
            content: JSON.stringify({ output: "ok", exit_code: 0 }),
            timestamp: startedAt + offset + 1,
          });
        }
      });
      yield* service.sync;
      expect(
        written.flatMap((event) =>
          event.type === "turn-item.updated" ? [`${event.payload.id}:${event.payload.status}`] : [],
        ),
      ).toEqual([
        "hermes-run:upstream-sync:run-repeat:tool:call-r:running",
        "hermes-run:upstream-sync:run-repeat:tool:call-r:completed",
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.live("shows a live run as idle between turns and busy again when it resumes", () => {
    const hermes = makeHermesHome();
    const { layer, dispatched } = makeLayer(hermes.root);
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      yield* service.setSource({
        profile: "upstream-sync",
        sourceKey: "webhook:upstream-sync",
        projectId: PROJECT_ID,
      });
      const startedAt = (yield* nowSeconds) + 1;
      const setActivity = (at: number, description: string) =>
        hermes.withDb((db) =>
          db
            .prepare(
              "UPDATE sessions SET last_activity_at = ?, last_activity_description = ? WHERE id = 'run-ci'",
            )
            .run(at, description),
        );
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-ci",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          toolCallCount: 1,
        });
        insertHermesMessage(db, {
          sessionId: "run-ci",
          role: "assistant",
          toolCalls: [{ id: "call-ci", name: "terminal", args: { command: "gh pr checks 1" } }],
          timestamp: startedAt,
        });
      });
      setActivity(startedAt, "terminal command running");
      yield* service.sync;
      const idleStates = () =>
        dispatched.flatMap((command) =>
          command.type === "thread.hermes-run.set" ? [command.hermesRun.idle ?? false] : [],
        );
      expect(idleStates()).toEqual([false]);

      setActivity(startedAt + 5, "");
      yield* service.sync;
      yield* service.sync;
      expect(idleStates()).toEqual([false, true]);

      setActivity(startedAt + 60, "receiving stream response");
      yield* service.sync;
      expect(idleStates()).toEqual([false, true, false]);
      expect(new Set(dispatched.map((command) => command.commandId)).size).toBe(dispatched.length);
    }).pipe(Effect.provide(layer));
  });

  it.live("refuses to switch on a route Hermes does not have", () => {
    const hermes = makeHermesHome();
    const { layer } = makeLayer(hermes.root);
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      const error = yield* Effect.flip(
        service.setSource({
          profile: "upstream-sync",
          sourceKey: "webhook:no-such-route",
          projectId: PROJECT_ID,
        }),
      );
      expect(error.reason).toBe("unknownSource");
    }).pipe(Effect.provide(layer));
  });

  it.live("refuses to switch a source on while Hermes is off", () => {
    const hermes = makeHermesHome();
    const { layer } = makeLayer(hermes.root, { hermesEnabled: false });
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      const error = yield* Effect.flip(
        service.setSource({
          profile: "upstream-sync",
          sourceKey: "webhook:upstream-sync",
          projectId: PROJECT_ID,
        }),
      );
      expect(error.reason).toBe("providerDisabled");
    }).pipe(Effect.provide(layer));
  });

  it.live("retries a run after a transient failure instead of dropping it", () => {
    const hermes = makeHermesHome();
    const { layer, dispatched, itemEvents } = makeLayer(hermes.root, { failFirstWrite: true });
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      yield* service.setSource({
        profile: "upstream-sync",
        sourceKey: "webhook:upstream-sync",
        projectId: PROJECT_ID,
      });
      const startedAt = (yield* nowSeconds) + 1;
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-flaky",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          endedAt: startedAt + 5,
          endReason: "webhook_complete",
          toolCallCount: 1,
        });
        insertHermesMessage(db, {
          sessionId: "run-flaky",
          role: "assistant",
          toolCalls: [{ id: "call-f", name: "terminal", args: { command: "git fetch" } }],
          timestamp: startedAt + 1,
        });
        insertHermesMessage(db, {
          sessionId: "run-flaky",
          role: "assistant",
          content: "Done.",
          timestamp: startedAt + 2,
        });
      });
      yield* service.sync;
      expect(dispatched.map((command) => command.type)).toEqual([
        "thread.create",
        "thread.hermes-run.set",
      ]);
      expect(itemEvents()).toEqual([]);
      yield* service.sync;
      expect(itemEvents().map((item) => item.type)).toEqual([
        "command_execution",
        "assistant_message",
      ]);
      expect(dispatched.at(-1)).toMatchObject({
        type: "thread.hermes-run.set",
        hermesRun: { live: false },
      });
    }).pipe(Effect.provide(layer));
  });

  it.live("ends a live run once Hermes is turned off, so replies unlock", () => {
    const hermes = makeHermesHome();
    const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
      hermesEnabled: false,
      liveThreads: [liveThread("run-off")],
    });
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      yield* service.sync;
      expect(itemEvents()).toMatchObject([
        { type: "system_notice", message: "Hermes was turned off before this run finished." },
      ]);
      expect(dispatched).toMatchObject([
        { type: "thread.hermes-run.set", hermesRun: { live: false } },
      ]);
      // Once per off period: later passes read nothing and dispatch nothing.
      dispatched.length = 0;
      yield* service.sync;
      expect(dispatched).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.live("ends a run whose profile store disappears mid-run", () => {
    const hermes = makeHermesHome();
    const { layer, dispatched, itemEvents } = makeLayer(hermes.root);
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      yield* service.setSource({
        profile: "upstream-sync",
        sourceKey: "webhook:upstream-sync",
        projectId: PROJECT_ID,
      });
      const startedAt = (yield* nowSeconds) + 1;
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-gone",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          toolCallCount: 1,
        });
        insertHermesMessage(db, {
          sessionId: "run-gone",
          role: "assistant",
          toolCalls: [{ id: "call-g", name: "terminal", args: { command: "git fetch" } }],
          timestamp: startedAt,
        });
      });
      yield* service.sync;
      expect(dispatched.some((command) => command.type === "thread.create")).toBe(true);
      NodeFS.rmSync(NodePath.join(hermes.home, "state.db"));
      dispatched.length = 0;
      yield* service.sync;
      expect(itemEvents().at(-1)).toMatchObject({
        type: "system_notice",
        message: "Its Hermes profile no longer exists.",
      });
      expect(dispatched).toMatchObject([
        { type: "thread.hermes-run.set", hermesRun: { live: false } },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.live("preserves live mirrors across a transient settings read failure", () => {
    const hermes = makeHermesHome();
    const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
      liveThreads: [liveThread("run-settings-flake")],
      failSettingsReads: 1,
    });
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      const startedAt = (yield* nowSeconds) - 10;
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-settings-flake",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          endedAt: startedAt + 5,
          endReason: "webhook_complete",
          toolCallCount: 0,
        });
        insertHermesMessage(db, {
          sessionId: "run-settings-flake",
          role: "assistant",
          content: "Finished cleanly.",
          timestamp: startedAt + 2,
        });
      });

      yield* service.sync;
      expect(dispatched).toEqual([]);
      expect(itemEvents()).toEqual([]);

      yield* service.sync;
      expect(itemEvents()).toMatchObject([
        { type: "assistant_message", text: "Finished cleanly." },
      ]);
      expect(dispatched.at(-1)).toMatchObject({
        type: "thread.hermes-run.set",
        hermesRun: { live: false },
      });
    }).pipe(Effect.provide(layer));
  });

  it.live(
    "retries after a transient project lookup failure instead of dropping the live run",
    () => {
      const hermes = makeHermesHome();
      const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
        liveThreads: [liveThread("run-proj-flake")],
        projectShellMode: "failFirst",
      });
      return Effect.gen(function* () {
        const service = yield* HermesRunService.HermesRunService;
        const startedAt = (yield* nowSeconds) - 10;
        hermes.withDb((db) => {
          insertHermesSession(db, {
            id: "run-proj-flake",
            source: "webhook",
            route: "upstream-sync",
            startedAt,
            endedAt: startedAt + 4,
            endReason: "webhook_complete",
            toolCallCount: 0,
          });
          insertHermesMessage(db, {
            sessionId: "run-proj-flake",
            role: "assistant",
            content: "Recovered after project store hiccup.",
            timestamp: startedAt + 2,
          });
        });

        yield* service.sync;
        expect(dispatched).toEqual([]);
        expect(itemEvents()).toEqual([]);

        yield* service.sync;
        expect(itemEvents()).toMatchObject([
          { type: "assistant_message", text: "Recovered after project store hiccup." },
        ]);
        expect(dispatched.at(-1)).toMatchObject({
          type: "thread.hermes-run.set",
          hermesRun: { live: false },
        });
      }).pipe(Effect.provide(layer));
    },
  );

  it.live("closes a live mirror when its project is genuinely missing so replies unlock", () => {
    const hermes = makeHermesHome();
    const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
      liveThreads: [liveThread("run-proj-missing")],
      projectShellMode: "missing",
    });
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      const startedAt = (yield* nowSeconds) - 10;
      hermes.withDb((db) => {
        insertHermesSession(db, {
          id: "run-proj-missing",
          source: "webhook",
          route: "upstream-sync",
          startedAt,
          toolCallCount: 0,
        });
      });

      yield* service.sync;
      expect(itemEvents()).toMatchObject([
        { type: "system_notice", message: "Its project no longer exists." },
      ]);
      expect(dispatched).toMatchObject([
        { type: "thread.hermes-run.set", hermesRun: { live: false } },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.live(
    "isolates an unreadable profile (symlink loop / dangling symlink) while healthy profiles advance",
    () => {
      const hermes = makeHermesHome();
      const brokenProfileDir = NodePath.join(hermes.root, "profiles", "broken-loop");
      const danglingProfileDir = NodePath.join(hermes.root, "profiles", "dangling-link");
      NodeFS.symlinkSync(brokenProfileDir, brokenProfileDir);
      NodeFS.symlinkSync(NodePath.join(hermes.root, "does-not-exist-target"), danglingProfileDir);
      const brokenThread = {
        id: ThreadId.make("hermes-run:broken-loop:run-broken"),
        projectId: PROJECT_ID,
        providerInstanceId: ProviderInstanceId.make("hermes"),
        deletedAt: null,
        hermesRun: {
          profile: "broken-loop",
          sourceKey: "webhook:broken-loop",
          sourceLabel: "webhook/broken-loop",
          sessionId: "run-broken",
          latestSessionId: "run-broken",
          live: true,
        },
      } as unknown as OrchestrationV2AppThread;
      const danglingThread = {
        id: ThreadId.make("hermes-run:dangling-link:run-dangling"),
        projectId: PROJECT_ID,
        providerInstanceId: ProviderInstanceId.make("hermes"),
        deletedAt: null,
        hermesRun: {
          profile: "dangling-link",
          sourceKey: "webhook:dangling-link",
          sourceLabel: "webhook/dangling-link",
          sessionId: "run-dangling",
          latestSessionId: "run-dangling",
          live: true,
        },
      } as unknown as OrchestrationV2AppThread;
      const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
        liveThreads: [brokenThread, danglingThread, liveThread("run-healthy")],
      });
      return Effect.gen(function* () {
        const service = yield* HermesRunService.HermesRunService;
        const startedAt = (yield* nowSeconds) - 10;
        hermes.withDb((db) => {
          insertHermesSession(db, {
            id: "run-healthy",
            source: "webhook",
            route: "upstream-sync",
            startedAt,
            endedAt: startedAt + 4,
            endReason: "webhook_complete",
            toolCallCount: 0,
          });
          insertHermesMessage(db, {
            sessionId: "run-healthy",
            role: "assistant",
            content: "Healthy profile finished while sibling profile failed.",
            timestamp: startedAt + 2,
          });
        });

        yield* service.sync;
        // Healthy profile mirrored and settled; unreadable profiles were preserved (NOT falsely closed).
        expect(itemEvents()).toMatchObject([
          {
            type: "assistant_message",
            text: "Healthy profile finished while sibling profile failed.",
          },
        ]);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0]).toMatchObject({
          type: "thread.hermes-run.set",
          threadId: ThreadId.make("hermes-run:upstream-sync:run-healthy"),
          hermesRun: { live: false },
        });
      }).pipe(Effect.provide(layer));
    },
  );

  it.live(
    "preserves non-default live mirrors when profiles dir is a dangling symlink while healthy default settles",
    () => {
      const hermes = makeHermesHome();
      NodeFS.writeFileSync(
        NodePath.join(hermes.root, "config.yaml"),
        `platforms:
  webhook:
    extra:
      routes:
        default-sync:
          events: [issues]
          prompt: "Default route"
`,
      );
      const defaultDbPath = NodePath.join(hermes.root, "state.db");
      const initDb = new NodeSqlite.DatabaseSync(defaultDbPath);
      initDb.exec(HERMES_STATE_DDL);
      initDb.close();
      const profilesDir = NodePath.join(hermes.root, "profiles");
      NodeFS.rmSync(profilesDir, { recursive: true, force: true });
      NodeFS.symlinkSync(NodePath.join(hermes.root, "unmounted-profiles-target"), profilesDir);
      const nonDefaultThread = {
        id: ThreadId.make("hermes-run:worker-a:run-worker-a"),
        projectId: PROJECT_ID,
        providerInstanceId: ProviderInstanceId.make("hermes"),
        deletedAt: null,
        hermesRun: {
          profile: "worker-a",
          sourceKey: "webhook:worker-a",
          sourceLabel: "webhook/worker-a",
          sessionId: "run-worker-a",
          latestSessionId: "run-worker-a",
          live: true,
        },
      } as unknown as OrchestrationV2AppThread;
      const defaultThread = {
        id: ThreadId.make("hermes-run:default:run-default-ok"),
        projectId: PROJECT_ID,
        providerInstanceId: ProviderInstanceId.make("hermes"),
        deletedAt: null,
        hermesRun: {
          profile: "default",
          sourceKey: "webhook:default-sync",
          sourceLabel: "webhook/default-sync",
          sessionId: "run-default-ok",
          latestSessionId: "run-default-ok",
          live: true,
        },
      } as unknown as OrchestrationV2AppThread;
      const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
        liveThreads: [nonDefaultThread, defaultThread],
      });
      return Effect.gen(function* () {
        const service = yield* HermesRunService.HermesRunService;
        const startedAt = (yield* nowSeconds) - 10;
        const handle = new NodeSqlite.DatabaseSync(defaultDbPath);
        try {
          insertHermesSession(handle, {
            id: "run-default-ok",
            source: "webhook",
            route: "default-sync",
            startedAt,
            endedAt: startedAt + 3,
            endReason: "webhook_complete",
            toolCallCount: 0,
          });
          insertHermesMessage(handle, {
            sessionId: "run-default-ok",
            role: "assistant",
            content: "Default finished while profiles symlink dangled.",
            timestamp: startedAt + 1,
          });
        } finally {
          handle.close();
        }

        yield* service.sync;
        expect(itemEvents()).toMatchObject([
          { type: "assistant_message", text: "Default finished while profiles symlink dangled." },
        ]);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0]).toMatchObject({
          type: "thread.hermes-run.set",
          threadId: defaultThread.id,
          hermesRun: { live: false },
        });
      }).pipe(Effect.provide(layer));
    },
  );

  it.live(
    "preserves live mirrors across a dangling state.db symlink and settles once repaired",
    () => {
      const hermes = makeHermesHome();
      const dbPath = NodePath.join(hermes.home, "state.db");
      const savedDbPath = NodePath.join(hermes.home, "state.db.saved");
      NodeFS.renameSync(dbPath, savedDbPath);
      NodeFS.symlinkSync(NodePath.join(hermes.root, "missing-state.db"), dbPath);
      const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
        liveThreads: [liveThread("run-dangling-db")],
      });
      return Effect.gen(function* () {
        const service = yield* HermesRunService.HermesRunService;
        yield* service.sync;
        // Dangling state.db must NOT close the live mirror.
        expect(dispatched).toHaveLength(0);

        // Repair the symlink back to the real database and verify the run settles cleanly.
        NodeFS.unlinkSync(dbPath);
        NodeFS.renameSync(savedDbPath, dbPath);
        const startedAt = (yield* nowSeconds) - 10;
        hermes.withDb((db) => {
          insertHermesSession(db, {
            id: "run-dangling-db",
            source: "webhook",
            route: "upstream-sync",
            startedAt,
            endedAt: startedAt + 4,
            endReason: "webhook_complete",
            toolCallCount: 0,
          });
          insertHermesMessage(db, {
            sessionId: "run-dangling-db",
            role: "assistant",
            content: "Recovered after state.db symlink returned.",
            timestamp: startedAt + 2,
          });
        });

        yield* service.sync;
        expect(itemEvents()).toMatchObject([
          { type: "assistant_message", text: "Recovered after state.db symlink returned." },
        ]);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0]).toMatchObject({
          type: "thread.hermes-run.set",
          threadId: ThreadId.make("hermes-run:upstream-sync:run-dangling-db"),
          hermesRun: { live: false },
        });
      }).pipe(Effect.provide(layer));
    },
  );

  it.live("preserves all live mirrors when HERMES_HOME root is a dangling symlink", () => {
    const tmpRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-hermes-dangling-root-"));
    const danglingHome = NodePath.join(tmpRoot, "hermes-link");
    NodeFS.symlinkSync(NodePath.join(tmpRoot, "unmounted-home"), danglingHome);
    const nonDefaultThread = {
      id: ThreadId.make("hermes-run:worker-b:run-worker-b"),
      projectId: PROJECT_ID,
      providerInstanceId: ProviderInstanceId.make("hermes"),
      deletedAt: null,
      hermesRun: {
        profile: "worker-b",
        sourceKey: "webhook:worker-b",
        sourceLabel: "webhook/worker-b",
        sessionId: "run-worker-b",
        latestSessionId: "run-worker-b",
        live: true,
      },
    } as unknown as OrchestrationV2AppThread;
    const { layer, dispatched } = makeLayer(danglingHome, {
      liveThreads: [liveThread("run-root-default"), nonDefaultThread],
    });
    return Effect.gen(function* () {
      const service = yield* HermesRunService.HermesRunService;
      yield* service.sync;
      expect(dispatched).toHaveLength(0);
    }).pipe(
      Effect.provide(layer),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(tmpRoot, { recursive: true, force: true }))),
    );
  });

  it.live(
    "preserves live mirrors after restart when an individual profile is replaced by a regular file or symlink-to-file, and settles once repaired",
    () => {
      const hermes = makeHermesHome();
      const aliceDir = NodePath.join(hermes.root, "profiles", "alice");
      const savedAliceDir = NodePath.join(hermes.root, "alice-saved");
      const bobDir = NodePath.join(hermes.root, "profiles", "bob");
      const bobSymlinkTarget = NodePath.join(hermes.root, "not-a-dir.txt");
      NodeFS.mkdirSync(savedAliceDir, { recursive: true });
      NodeFS.mkdirSync(NodePath.join(hermes.root, "profiles"), { recursive: true });
      NodeFS.writeFileSync(aliceDir, "regular file replacing alice profile", "utf8");
      NodeFS.writeFileSync(bobSymlinkTarget, "regular file target", "utf8");
      NodeFS.symlinkSync(bobSymlinkTarget, bobDir);

      const aliceThread = {
        id: ThreadId.make("hermes-run:alice:run-alice-file"),
        projectId: PROJECT_ID,
        providerInstanceId: ProviderInstanceId.make("hermes"),
        deletedAt: null,
        hermesRun: {
          profile: "alice",
          sourceKey: "webhook:alice",
          sourceLabel: "webhook/alice",
          sessionId: "run-alice-file",
          latestSessionId: "run-alice-file",
          live: true,
        },
      } as unknown as OrchestrationV2AppThread;
      const bobThread = {
        id: ThreadId.make("hermes-run:bob:run-bob-symlink-file"),
        projectId: PROJECT_ID,
        providerInstanceId: ProviderInstanceId.make("hermes"),
        deletedAt: null,
        hermesRun: {
          profile: "bob",
          sourceKey: "webhook:bob",
          sourceLabel: "webhook/bob",
          sessionId: "run-bob-symlink-file",
          latestSessionId: "run-bob-symlink-file",
          live: true,
        },
      } as unknown as OrchestrationV2AppThread;
      const defaultThread = liveThread("run-default-healthy");

      const { layer, dispatched, itemEvents } = makeLayer(hermes.root, {
        liveThreads: [aliceThread, bobThread, defaultThread],
      });
      return Effect.gen(function* () {
        const startedAt = (yield* nowSeconds) - 10;
        hermes.withDb((db) => {
          insertHermesSession(db, {
            id: "run-default-healthy",
            source: "webhook",
            route: "upstream-sync",
            startedAt,
            endedAt: startedAt + 3,
            endReason: "webhook_complete",
            toolCallCount: 0,
          });
          insertHermesMessage(db, {
            sessionId: "run-default-healthy",
            role: "assistant",
            content: "Default settled while alice and bob were non-directories.",
            timestamp: startedAt + 1,
          });
        });

        const service = yield* HermesRunService.HermesRunService;
        yield* service.sync;

        // Default settles, while alice (regular file) and bob (symlink to regular file) stay open.
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0]).toMatchObject({
          type: "thread.hermes-run.set",
          threadId: defaultThread.id,
          hermesRun: { live: false },
        });

        // Repair alice back to a real profile directory with its state.db.
        NodeFS.unlinkSync(aliceDir);
        NodeFS.renameSync(savedAliceDir, aliceDir);
        const aliceDb = new NodeSqlite.DatabaseSync(NodePath.join(aliceDir, "state.db"));
        try {
          aliceDb.exec(HERMES_STATE_DDL);
          insertHermesSession(aliceDb, {
            id: "run-alice-file",
            source: "webhook",
            route: "alice",
            startedAt,
            endedAt: startedAt + 4,
            endReason: "webhook_complete",
            toolCallCount: 0,
          });
          insertHermesMessage(aliceDb, {
            sessionId: "run-alice-file",
            role: "assistant",
            content: "Alice recovered after repair.",
            timestamp: startedAt + 2,
          });
        } finally {
          aliceDb.close();
        }

        yield* service.sync;
        expect(itemEvents()).toContainEqual(
          expect.objectContaining({
            type: "assistant_message",
            text: "Alice recovered after repair.",
          }),
        );
        expect(dispatched).toHaveLength(2);
        expect(dispatched[1]).toMatchObject({
          type: "thread.hermes-run.set",
          threadId: aliceThread.id,
          hermesRun: { live: false },
        });
      }).pipe(
        Effect.provide(layer),
        Effect.ensuring(
          Effect.sync(() => NodeFS.rmSync(hermes.root, { recursive: true, force: true })),
        ),
      );
    },
  );
});
