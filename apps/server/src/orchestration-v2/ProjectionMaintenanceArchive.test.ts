// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/process-env-in-effect -- reads archive files and sets env
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionMaintenance from "./ProjectionMaintenance.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

type Row = Record<string, unknown>;

const ENV_KEYS = ["T3_EVENT_ARCHIVE", "T3_EVENT_ARCHIVE_DIR", "T3_EVENT_LOG_RETENTION_DAYS"];

const withEnv = <A, E, R>(env: Record<string, string>, body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const saved = ENV_KEYS.map((key) => [key, process.env[key]] as const);
      for (const key of ENV_KEYS) delete process.env[key];
      Object.assign(process.env, env);
      return saved;
    }),
    () => body,
    (saved) =>
      Effect.sync(() => {
        for (const [key, value] of saved) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }),
  );

const readArchive = (directory: string): Array<Row> => {
  if (!NodeFS.existsSync(directory)) return [];
  const rows: Array<Row> = [];
  for (const name of NodeFS.readdirSync(directory).sort()) {
    const bytes = NodeFS.readFileSync(NodePath.join(directory, name));
    const text = (
      name.endsWith(".zst") ? NodeZlib.zstdDecompressSync(bytes) : NodeZlib.gunzipSync(bytes)
    ).toString("utf8");
    for (const line of text.split("\n")) if (line) rows.push(JSON.parse(line) as Row);
  }
  return rows;
};

// Ten superseded item updates sit between thread.created and the head row.
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const insert = (eventId: string, version: number, type: string, payload: string) => sql`
    INSERT INTO orchestration_events (
      event_id, aggregate_kind, stream_id, stream_version, event_type,
      occurred_at, actor_kind, payload_json, metadata_json, application_event_version
    ) VALUES (
      ${eventId}, 'thread', 'thread:archive', ${version}, ${type},
      '2026-11-01T00:00:00.000Z', 'server', ${payload}, '{"k":"é✓"}', 2
    )
  `;
  yield* insert("event:created", 1, "thread.created", '{"title":"t"}');
  for (let index = 0; index < 10; index++) {
    yield* insert(`event:item:${index}`, index + 2, "turn-item.updated", `{"id":"i","n":${index}}`);
  }
  yield* insert("event:head", 12, "turn-item.updated", '{"id":"i","n":10}');
  const head = (yield* sql<{ readonly head: number }>`
    SELECT MAX(sequence) AS head FROM orchestration_events
  `)[0]?.head;
  yield* sql`
    INSERT INTO orchestration_v2_projection_metadata (
      projection_name, schema_version, last_sequence, updated_at
    ) VALUES (
      'thread-projections', ${ProjectionStore.ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION},
      ${head}, '2026-11-01T00:00:00.000Z'
    ) ON CONFLICT(projection_name) DO UPDATE SET last_sequence = excluded.last_sequence
  `;
});

const allEvents = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<Row>`SELECT * FROM orchestration_events ORDER BY sequence`,
);

const prune = (hours: number) =>
  Effect.gen(function* () {
    const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
    yield* maintenance.pruneEventStore();
    yield* TestClock.adjust(`${hours} hours`);
    return yield* maintenance.pruneEventStore();
  });

const makeDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "event-archive-" });
  const database = SqlitePersistence.layerFromPath(path.join(directory, "statev2.sqlite"));
  return { directory, layer: ProjectionMaintenance.layer.pipe(Layer.provideMerge(database)) };
});

it.effect("archives exactly the rows it deletes, next to the database by default", () =>
  Effect.gen(function* () {
    const { directory, layer } = yield* makeDatabase;
    yield* withEnv(
      {},
      Effect.gen(function* () {
        yield* seed;
        const before = yield* allEvents;
        const summary = yield* prune(24);
        const after = yield* allEvents;
        const remaining = new Set(after.map((row) => row.sequence));
        const deleted = before.filter((row) => !remaining.has(row.sequence));
        assert.equal(deleted.length, 10);
        assert.equal(summary.deletedEventCount, 10);

        const archive = NodePath.join(directory, "archive", "orchestration_events");
        const files = NodeFS.readdirSync(archive);
        assert.match(files[0] ?? "", /^\d{4}-\d{2}-\d{2}\.jsonl\.(zst|gz)$/);
        // Every column, verbatim, one object per deleted row.
        assert.deepEqual(readArchive(archive), deleted);
      }).pipe(Effect.provide(layer)),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps every row when the archive cannot be written", () =>
  Effect.gen(function* () {
    const { directory, layer } = yield* makeDatabase;
    // A regular file where the archive directory should be makes every write fail.
    const blocker = NodePath.join(directory, "blocker");
    NodeFS.writeFileSync(blocker, "x");
    yield* withEnv(
      { T3_EVENT_ARCHIVE_DIR: NodePath.join(blocker, "archive") },
      Effect.gen(function* () {
        yield* seed;
        const before = yield* allEvents;
        const summary = yield* prune(24);
        assert.equal(summary.deletedEventCount, 0);
        assert.deepEqual(yield* allEvents, before);
      }).pipe(Effect.provide(layer)),
    );

    // Once the archive works again, the next pass deletes and archives the same rows.
    const working = NodePath.join(directory, "working");
    yield* withEnv(
      { T3_EVENT_ARCHIVE_DIR: working },
      Effect.gen(function* () {
        const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
        const before = yield* allEvents;
        yield* TestClock.adjust("24 hours");
        assert.equal((yield* maintenance.pruneEventStore()).deletedEventCount, 10);
        const remaining = new Set((yield* allEvents).map((row) => row.sequence));
        assert.deepEqual(
          readArchive(working),
          before.filter((row) => !remaining.has(row.sequence)),
        );
      }).pipe(Effect.provide(layer)),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("deletes without writing an archive when T3_EVENT_ARCHIVE=0", () =>
  Effect.gen(function* () {
    const { directory, layer } = yield* makeDatabase;
    yield* withEnv(
      { T3_EVENT_ARCHIVE: "0" },
      Effect.gen(function* () {
        yield* seed;
        assert.equal((yield* prune(24)).deletedEventCount, 10);
        assert.isFalse(NodeFS.existsSync(NodePath.join(directory, "archive")));
      }).pipe(Effect.provide(layer)),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("honors T3_EVENT_ARCHIVE_DIR and T3_EVENT_LOG_RETENTION_DAYS", () =>
  Effect.gen(function* () {
    const { directory, layer } = yield* makeDatabase;
    const custom = NodePath.join(directory, "custom-archive");
    yield* withEnv(
      { T3_EVENT_ARCHIVE_DIR: custom, T3_EVENT_LOG_RETENTION_DAYS: "3" },
      Effect.gen(function* () {
        yield* seed;
        const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
        yield* maintenance.pruneEventStore();
        yield* TestClock.adjust("71 hours");
        assert.equal((yield* maintenance.pruneEventStore()).deletedEventCount, 0);
        assert.isFalse(NodeFS.existsSync(custom));
        yield* TestClock.adjust("1 hour");
        assert.equal((yield* maintenance.pruneEventStore()).deletedEventCount, 10);
        assert.lengthOf(readArchive(custom), 10);
      }).pipe(Effect.provide(layer)),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
