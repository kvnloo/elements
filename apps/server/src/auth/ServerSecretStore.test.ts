import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as PlatformError from "effect/PlatformError";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";

const layerServerConfig = () =>
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-secret-store-test-" });

const layerServerSecretStore = () => Layer.provide(ServerSecretStore.layer, layerServerConfig());

const layerPermissionDeniedFileSystem = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;

    return {
      ...fileSystem,
      readFile: (path) =>
        Effect.fail(
          PlatformError.systemError({
            _tag: "PermissionDenied",
            module: "FileSystem",
            method: "readFile",
            pathOrDescriptor: path,
            description: "Permission denied while reading secret file.",
          }),
        ),
    } satisfies FileSystem.FileSystem;
  }),
).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const layerPermissionDeniedSecretStore = () =>
  ServerSecretStore.layer.pipe(
    Layer.provide(layerServerConfig()),
    Layer.provideMerge(layerPermissionDeniedFileSystem),
  );

const layerRenameFailureFileSystem = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;

    return {
      ...fileSystem,
      rename: (from, to) =>
        Effect.fail(
          PlatformError.systemError({
            _tag: "PermissionDenied",
            module: "FileSystem",
            method: "rename",
            pathOrDescriptor: `${String(from)} -> ${String(to)}`,
            description: "Permission denied while persisting secret file.",
          }),
        ),
    } satisfies FileSystem.FileSystem;
  }),
).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const layerRenameFailureSecretStore = () =>
  ServerSecretStore.layer.pipe(
    Layer.provide(layerServerConfig()),
    Layer.provideMerge(layerRenameFailureFileSystem),
  );

const layerConcurrentReadMissFileSystem = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const readCountRef = yield* Ref.make(0);
    const readBarrier = yield* Deferred.make<void>();

    return {
      ...fileSystem,
      readFile: (path) =>
        /[\\/]session-signing-key\.bin$/.test(String(path))
          ? Ref.updateAndGet(readCountRef, (count) => count + 1).pipe(
              Effect.flatMap((count) => {
                if (count > 2) {
                  return fileSystem.readFile(path);
                }
                return Effect.gen(function* () {
                  if (count === 2) {
                    yield* Deferred.succeed(readBarrier, void 0);
                  }
                  yield* Deferred.await(readBarrier);
                  return yield* PlatformError.systemError({
                    _tag: "NotFound",
                    module: "FileSystem",
                    method: "readFile",
                    pathOrDescriptor: String(path),
                    description: "Secret file does not exist yet.",
                  });
                });
              }),
            )
          : fileSystem.readFile(path),
    } satisfies FileSystem.FileSystem;
  }),
).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const layerConcurrentCreateSecretStore = () =>
  ServerSecretStore.layer.pipe(
    Layer.provide(layerServerConfig()),
    Layer.provideMerge(layerConcurrentReadMissFileSystem),
  );

// Both callers read the empty secret before either repairs it, and the second removal of the
// secret file waits until the first caller has returned its key.
const layerConcurrentEmptyRepairFileSystem = (firstReturned: Deferred.Deferred<void>) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const readCountRef = yield* Ref.make(0);
      const removeCountRef = yield* Ref.make(0);
      const readBarrier = yield* Deferred.make<void>();
      const isSecretPath = (path: string) => /[\\/]session-signing-key\.bin$/.test(path);

      return {
        ...fileSystem,
        readFile: (path) =>
          isSecretPath(path)
            ? Ref.updateAndGet(readCountRef, (count) => count + 1).pipe(
                Effect.flatMap((count) =>
                  count > 2
                    ? fileSystem.readFile(path)
                    : Effect.gen(function* () {
                        if (count === 2) {
                          yield* Deferred.succeed(readBarrier, void 0);
                        }
                        yield* Deferred.await(readBarrier);
                        return yield* fileSystem.readFile(path);
                      }),
                ),
              )
            : fileSystem.readFile(path),
        remove: (path, options) =>
          isSecretPath(path)
            ? Ref.updateAndGet(removeCountRef, (count) => count + 1).pipe(
                Effect.flatMap((count) =>
                  count > 1 ? Deferred.await(firstReturned) : Effect.void,
                ),
                Effect.flatMap(() => fileSystem.remove(path, options)),
              )
            : fileSystem.remove(path, options),
      } satisfies FileSystem.FileSystem;
    }),
  ).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const layerConcurrentEmptyRepairSecretStore = (firstReturned: Deferred.Deferred<void>) =>
  ServerSecretStore.layer.pipe(
    Layer.provide(layerServerConfig()),
    Layer.provideMerge(layerConcurrentEmptyRepairFileSystem(firstReturned)),
  );

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("ServerSecretStore.layer", (it) => {
  it.effect("reuses an existing secret instead of regenerating it", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;

      const first = yield* secretStore.getOrCreateRandom("session-signing-key", 32);
      const second = yield* secretStore.getOrCreateRandom("session-signing-key", 32);

      assert.deepEqual(Array.from(second), Array.from(first));
    }).pipe(Effect.provide(layerServerSecretStore())),
  );

  it.effect("refuses a name that would leave the secrets directory", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      const value = new TextEncoder().encode("planted");
      for (const name of ["marker-x/../session-signing-key", "marker-x\\..\\session-signing-key"]) {
        for (const write of [secretStore.create, secretStore.set]) {
          assert.equal((yield* write(name, value).pipe(Effect.flip))._tag, "SecretStoreNameError");
        }
        assert.equal((yield* secretStore.get(name).pipe(Effect.flip))._tag, "SecretStoreNameError");
        assert.equal(
          (yield* secretStore.remove(name).pipe(Effect.flip))._tag,
          "SecretStoreNameError",
        );
      }
      assert.isTrue(Option.isNone(yield* secretStore.get("session-signing-key")));
    }).pipe(Effect.provide(layerServerSecretStore())),
  );

  it.effect("replaces an empty persisted secret with a fresh random one", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      yield* secretStore.set("session-signing-key", new Uint8Array());

      const secret = yield* secretStore.getOrCreateRandom("session-signing-key", 32);
      const persisted = yield* secretStore.get("session-signing-key");

      assert.equal(secret.byteLength, 32);
      assert.deepEqual(Array.from(Option.getOrThrow(persisted)), Array.from(secret));
    }).pipe(Effect.provide(layerServerSecretStore())),
  );

  it.effect("keeps the repaired secret when concurrent callers find it empty", () =>
    Effect.gen(function* () {
      const firstReturned = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        yield* secretStore.set("session-signing-key", new Uint8Array());
        const getOrCreate = secretStore
          .getOrCreateRandom("session-signing-key", 32)
          .pipe(Effect.tap(() => Deferred.succeed(firstReturned, void 0)));

        const [first, second] = yield* Effect.all([getOrCreate, getOrCreate], {
          concurrency: "unbounded",
        });
        const persisted = Option.getOrThrow(yield* secretStore.get("session-signing-key"));

        assert.deepEqual(Array.from(first), Array.from(persisted));
        assert.deepEqual(Array.from(second), Array.from(persisted));
      }).pipe(Effect.provide(layerConcurrentEmptyRepairSecretStore(firstReturned)));
    }),
  );

  it.effect("returns the persisted secret when concurrent creators race", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;

      const [first, second] = yield* Effect.all(
        [
          secretStore.getOrCreateRandom("session-signing-key", 32),
          secretStore.getOrCreateRandom("session-signing-key", 32),
        ],
        { concurrency: "unbounded" },
      );
      const persisted = yield* secretStore.get("session-signing-key");
      const persistedBytes = Option.getOrThrow(persisted);

      assert.deepEqual(Array.from(first), Array.from(persistedBytes));
      assert.deepEqual(Array.from(second), Array.from(persistedBytes));
    }).pipe(Effect.provide(layerConcurrentCreateSecretStore())),
  );

  it.effect("propagates read failures other than missing-file errors", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;

      const error = yield* Effect.flip(secretStore.getOrCreateRandom("session-signing-key", 32));

      assert.instanceOf(error, ServerSecretStore.SecretStoreReadError);
      assert.include(error.message, "Failed to read secret session-signing-key.");
      assert.instanceOf(error.cause, PlatformError.PlatformError);
      assert.equal((error.cause as PlatformError.PlatformError).reason._tag, "PermissionDenied");
    }).pipe(Effect.provide(layerPermissionDeniedSecretStore())),
  );

  it.effect("propagates write failures instead of treating them as success", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;

      const error = yield* Effect.flip(
        secretStore.set("session-signing-key", Uint8Array.from([1, 2, 3])),
      );

      assert.instanceOf(error, ServerSecretStore.SecretStorePersistError);
      assert.include(error.message, "Failed to persist secret session-signing-key.");
      assert.instanceOf(error.cause, PlatformError.PlatformError);
      assert.equal((error.cause as PlatformError.PlatformError).reason._tag, "PermissionDenied");
    }).pipe(Effect.provide(layerRenameFailureSecretStore())),
  );

  it.effect("encrypts persisted secrets with AES-256-GCM and a 0600 per-baseDir master key", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      assert.isTrue(secretStore.isEncryptedAtRest);

      const plaintext = "sk-ant-super-secret-token-value";
      yield* secretStore.set("api-key", new TextEncoder().encode(plaintext));

      const secretFile = path.join(secretStore.directory!, "api-key.bin");
      const masterKeyFile = path.join(
        secretStore.directory!,
        ServerSecretStore.MASTER_KEY_FILENAME,
      );
      const rawDiskBytes = Uint8Array.from(yield* fs.readFile(secretFile));
      assert.isTrue(ServerSecretStore.isEncryptedSecretPayload(rawDiskBytes));
      assert.notInclude(new TextDecoder().decode(rawDiskBytes), plaintext);

      if ((yield* HostProcess.Platform) !== "win32") {
        assert.equal((yield* fs.stat(masterKeyFile)).mode & 0o777, 0o600);
        assert.equal((yield* fs.stat(secretFile)).mode & 0o777, 0o600);
      }

      const roundTrip = Option.getOrThrow(yield* secretStore.get("api-key"));
      assert.equal(new TextDecoder().decode(roundTrip), plaintext);

      // Rewriting the same plaintext uses a fresh random 12-byte IV.
      yield* secretStore.set("api-key", new TextEncoder().encode(plaintext));
      const rewrittenDiskBytes = Uint8Array.from(yield* fs.readFile(secretFile));
      assert.isTrue(ServerSecretStore.isEncryptedSecretPayload(rewrittenDiskBytes));
      assert.notDeepEqual(Array.from(rewrittenDiskBytes), Array.from(rawDiskBytes));
    }).pipe(Effect.provide(layerServerSecretStore())),
  );

  it.effect("rejects tampered ciphertext via AES-256-GCM auth tag verification", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      yield* secretStore.set("auth-token", new TextEncoder().encode("top-secret-payload"));
      const secretFile = path.join(secretStore.directory!, "auth-token.bin");
      const tampered = Uint8Array.from(yield* fs.readFile(secretFile));
      tampered[tampered.byteLength - 1] = (tampered[tampered.byteLength - 1] ?? 0) ^ 0xff;
      yield* fs.writeFile(secretFile, tampered);

      const error = yield* Effect.flip(secretStore.get("auth-token"));
      assert.instanceOf(error, ServerSecretStore.SecretStoreDecodeError);
    }).pipe(Effect.provide(layerServerSecretStore())),
  );

  it.effect("transparently reads legacy plaintext .bin files and re-encrypts on next write", () =>
    Effect.gen(function* () {
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const secretFile = path.join(secretStore.directory!, "legacy-token.bin");
      yield* fs.writeFile(secretFile, new TextEncoder().encode("legacy-plaintext-value"));

      const read = Option.getOrThrow(yield* secretStore.get("legacy-token"));
      assert.equal(new TextDecoder().decode(read), "legacy-plaintext-value");

      yield* secretStore.set("legacy-token", new TextEncoder().encode("migrated-secret-value"));
      const afterWrite = Uint8Array.from(yield* fs.readFile(secretFile));
      assert.isTrue(ServerSecretStore.isEncryptedSecretPayload(afterWrite));
      assert.notInclude(new TextDecoder().decode(afterWrite), "migrated-secret-value");
      assert.equal(
        new TextDecoder().decode(Option.getOrThrow(yield* secretStore.get("legacy-token"))),
        "migrated-secret-value",
      );
    }).pipe(Effect.provide(layerServerSecretStore())),
  );

  it.effect("supports T3CODE_SECRET_STORE_KEY env override without writing .master.key", () =>
    Effect.gen(function* () {
      const previous = process.env[ServerSecretStore.SECRET_STORE_KEY_ENV];
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "t3-secret-env-key-" }),
      );
      process.env[ServerSecretStore.SECRET_STORE_KEY_ENV] = "ab".repeat(32);
      try {
        yield* Effect.gen(function* () {
          const store = yield* ServerSecretStore.ServerSecretStore;
          yield* store.set("env-secret", new TextEncoder().encode("vault-value"));
          assert.isFalse(
            yield* fs.exists(path.join(store.directory!, ServerSecretStore.MASTER_KEY_FILENAME)),
          );
          assert.equal(
            new TextDecoder().decode(Option.getOrThrow(yield* store.get("env-secret"))),
            "vault-value",
          );
        }).pipe(
          Effect.provide(
            Layer.provide(ServerSecretStore.layer, ServerConfig.layerTest(process.cwd(), baseDir)),
          ),
        );

        // Switching to a different env key fails decryption instead of leaking bytes.
        process.env[ServerSecretStore.SECRET_STORE_KEY_ENV] = "cd".repeat(32);
        const wrongKeyError = yield* Effect.gen(function* () {
          const store = yield* ServerSecretStore.ServerSecretStore;
          return yield* Effect.flip(store.get("env-secret"));
        }).pipe(
          Effect.provide(
            Layer.provide(ServerSecretStore.layer, ServerConfig.layerTest(process.cwd(), baseDir)),
          ),
        );
        assert.instanceOf(wrongKeyError, ServerSecretStore.SecretStoreDecodeError);
      } finally {
        if (previous === undefined) {
          delete process.env[ServerSecretStore.SECRET_STORE_KEY_ENV];
        } else {
          process.env[ServerSecretStore.SECRET_STORE_KEY_ENV] = previous;
        }
      }
    }),
  );
});
