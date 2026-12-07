// @effect-diagnostics-next-line nodeBuiltinImport:off -- AES-256-GCM authenticated encryption at rest.
import * as NodeCrypto from "node:crypto";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { routineSpan } from "@t3tools/shared/observability";

const secretStoreErrorContext = {
  resource: Schema.String,
  cause: Schema.Defect(),
};

export class SecretStoreSecureError extends Schema.TaggedError<SecretStoreSecureError>()(
  "SecretStoreSecureError",
  {
    ...secretStoreErrorContext,
  },
) {
  override get message(): string {
    return `Failed to secure ${this.resource}.`;
  }
}

export class SecretStoreNameError extends Schema.TaggedError<SecretStoreNameError>()(
  "SecretStoreNameError",
  {
    resource: Schema.String,
  },
) {
  override get message(): string {
    return `Refused ${this.resource}: a secret name cannot contain a path separator.`;
  }
}

export class SecretStoreReadError extends Schema.TaggedError<SecretStoreReadError>()(
  "SecretStoreReadError",
  {
    ...secretStoreErrorContext,
  },
) {
  override get message(): string {
    return `Failed to read ${this.resource}.`;
  }
}

export class SecretStoreTemporaryPathError extends Schema.TaggedError<SecretStoreTemporaryPathError>()(
  "SecretStoreTemporaryPathError",
  {
    ...secretStoreErrorContext,
  },
) {
  override get message(): string {
    return `Failed to create temporary path for ${this.resource}.`;
  }
}

export class SecretStorePersistError extends Schema.TaggedError<SecretStorePersistError>()(
  "SecretStorePersistError",
  {
    ...secretStoreErrorContext,
  },
) {
  override get message(): string {
    return `Failed to persist ${this.resource}.`;
  }
}

export class SecretStoreRandomGenerationError extends Schema.TaggedError<SecretStoreRandomGenerationError>()(
  "SecretStoreRandomGenerationError",
  {
    ...secretStoreErrorContext,
  },
) {
  override get message(): string {
    return `Failed to generate random bytes for ${this.resource}.`;
  }
}

export class SecretStoreConcurrentReadError extends Schema.TaggedError<SecretStoreConcurrentReadError>()(
  "SecretStoreConcurrentReadError",
  {
    resource: Schema.String,
  },
) {
  override get message(): string {
    return `Failed to read ${this.resource} after concurrent creation.`;
  }
}

export class SecretStoreRemoveError extends Schema.TaggedError<SecretStoreRemoveError>()(
  "SecretStoreRemoveError",
  {
    ...secretStoreErrorContext,
  },
) {
  override get message(): string {
    return `Failed to remove ${this.resource}.`;
  }
}

export class SecretStoreDecodeError extends Schema.TaggedError<SecretStoreDecodeError>()(
  "SecretStoreDecodeError",
  {
    ...secretStoreErrorContext,
  },
) {
  override get message(): string {
    return `Failed to decode ${this.resource}.`;
  }
}

export class SecretStoreEncodeError extends Schema.TaggedError<SecretStoreEncodeError>()(
  "SecretStoreEncodeError",
  {
    ...secretStoreErrorContext,
  },
) {
  override get message(): string {
    return `Failed to encode ${this.resource}.`;
  }
}

export const SecretStoreError = Schema.Union([
  SecretStoreSecureError,
  SecretStoreNameError,
  SecretStoreReadError,
  SecretStoreTemporaryPathError,
  SecretStorePersistError,
  SecretStoreRandomGenerationError,
  SecretStoreConcurrentReadError,
  SecretStoreRemoveError,
  SecretStoreDecodeError,
  SecretStoreEncodeError,
]);
export type SecretStoreError = typeof SecretStoreError.Type;
export const isSecretStoreError = Schema.is(SecretStoreError);

const isPlatformError = (value: unknown): value is PlatformError.PlatformError =>
  Predicate.isTagged(value, "PlatformError");

export const isSecretAlreadyExistsError = (error: SecretStoreError): boolean =>
  "cause" in error && isPlatformError(error.cause) && error.cause.reason._tag === "AlreadyExists";

/** 8-byte file header marking AES-256-GCM encrypted `.bin` secret payloads (`T3ENC1\0\0`). */
export const ENCRYPTED_SECRET_MAGIC = Uint8Array.from([
  0x54, 0x33, 0x45, 0x4e, 0x43, 0x31, 0x00, 0x00,
]);
const ENCRYPTED_IV_BYTES = 12;
const ENCRYPTED_TAG_BYTES = 16;
const ENCRYPTED_HEADER_BYTES =
  ENCRYPTED_SECRET_MAGIC.byteLength + ENCRYPTED_IV_BYTES + ENCRYPTED_TAG_BYTES;
const MASTER_KEY_BYTES = 32;
export const MASTER_KEY_FILENAME = ".master.key";
export const SECRET_STORE_KEY_ENV = "T3CODE_SECRET_STORE_KEY";

const hasEncryptedSecretMagic = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength < ENCRYPTED_SECRET_MAGIC.byteLength) return false;
  for (let i = 0; i < ENCRYPTED_SECRET_MAGIC.byteLength; i += 1) {
    if (bytes[i] !== ENCRYPTED_SECRET_MAGIC[i]) return false;
  }
  return true;
};

/** Returns true when `bytes` starts with `T3ENC1\0\0` and has room for IV and auth tag. */
export const isEncryptedSecretPayload = (bytes: Uint8Array): boolean =>
  hasEncryptedSecretMagic(bytes) && bytes.byteLength >= ENCRYPTED_HEADER_BYTES;

/** Parses a 32-byte key from hex, base64, or SHA-256 of an env passphrase. */
export function deriveMasterKeyFromEnv(rawValue: string): Uint8Array {
  const trimmed = rawValue.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return Uint8Array.from(Buffer.from(trimmed, "hex"));
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed, "base64");
    if (decoded.byteLength === MASTER_KEY_BYTES) {
      return Uint8Array.from(decoded);
    }
  }
  return Uint8Array.from(NodeCrypto.createHash("sha256").update(trimmed, "utf8").digest());
}

/** Encrypts `plaintext` with AES-256-GCM under a 32-byte `key` and 12-byte `iv`. */
export function encryptSecretBytes(
  plaintext: Uint8Array,
  key: Uint8Array,
  iv?: Uint8Array,
): Uint8Array {
  if (key.byteLength !== MASTER_KEY_BYTES) {
    throw new Error(`Expected a ${MASTER_KEY_BYTES}-byte secret store master key.`);
  }
  const nonce = iv ?? Uint8Array.from(NodeCrypto.randomBytes(ENCRYPTED_IV_BYTES));
  if (nonce.byteLength !== ENCRYPTED_IV_BYTES) {
    throw new Error(`Expected a ${ENCRYPTED_IV_BYTES}-byte AES-GCM IV.`);
  }
  const cipher = NodeCrypto.createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope = new Uint8Array(ENCRYPTED_HEADER_BYTES + ciphertext.byteLength);
  envelope.set(ENCRYPTED_SECRET_MAGIC, 0);
  envelope.set(nonce, ENCRYPTED_SECRET_MAGIC.byteLength);
  envelope.set(authTag, ENCRYPTED_SECRET_MAGIC.byteLength + ENCRYPTED_IV_BYTES);
  envelope.set(ciphertext, ENCRYPTED_HEADER_BYTES);
  return envelope;
}

/** Decrypts and authenticates a `T3ENC1\0\0` AES-256-GCM envelope under `key`. */
export function decryptSecretBytes(payload: Uint8Array, key: Uint8Array): Uint8Array {
  if (key.byteLength !== MASTER_KEY_BYTES) {
    throw new Error(`Expected a ${MASTER_KEY_BYTES}-byte secret store master key.`);
  }
  if (!isEncryptedSecretPayload(payload)) {
    throw new Error("Invalid encrypted secret envelope.");
  }
  const ivStart = ENCRYPTED_SECRET_MAGIC.byteLength;
  const tagStart = ivStart + ENCRYPTED_IV_BYTES;
  const nonce = payload.subarray(ivStart, tagStart);
  const authTag = payload.subarray(tagStart, ENCRYPTED_HEADER_BYTES);
  const ciphertext = payload.subarray(ENCRYPTED_HEADER_BYTES);
  const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(authTag);
  return Uint8Array.from(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
}

export class ServerSecretStore extends Context.Service<
  ServerSecretStore,
  {
    readonly directory?: string;
    readonly isEncryptedAtRest?: boolean;
    readonly get: (name: string) => Effect.Effect<Option.Option<Uint8Array>, SecretStoreError>;
    readonly set: (name: string, value: Uint8Array) => Effect.Effect<void, SecretStoreError>;
    readonly create: (name: string, value: Uint8Array) => Effect.Effect<void, SecretStoreError>;
    readonly getOrCreateRandom: (
      name: string,
      bytes: number,
    ) => Effect.Effect<Uint8Array, SecretStoreError>;
    readonly remove: (name: string) => Effect.Effect<void, SecretStoreError>;
  }
>()("t3/auth/ServerSecretStore") {}

/** @public */
export const make = Effect.gen(function* () {
  const crypto = yield* SecureRandom.SecureRandom;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;

  yield* fileSystem.makeDirectory(serverConfig.secretsDir, { recursive: true });
  yield* fileSystem.chmod(serverConfig.secretsDir, 0o700).pipe(
    Effect.mapError(
      (cause) =>
        new SecretStoreSecureError({
          resource: `secrets directory ${serverConfig.secretsDir}`,
          cause,
        }),
    ),
  );

  // Some names carry text from outside the server; one with a separator would leave the directory.
  const resolveSecretPath = (name: string): Effect.Effect<string, SecretStoreNameError> =>
    /[/\\\0]/.test(name)
      ? Effect.fail(new SecretStoreNameError({ resource: `secret ${JSON.stringify(name)}` }))
      : Effect.succeed(path.join(serverConfig.secretsDir, `${name}.bin`));
  const emptySecretRepair = yield* Semaphore.make(1);
  const masterKeyLock = yield* Semaphore.make(1);
  const masterKeyPath = path.join(serverConfig.secretsDir, MASTER_KEY_FILENAME);
  const envKeyOption = yield* Config.String(SECRET_STORE_KEY_ENV).pipe(
    Config.option,
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const envKeyRaw = Option.getOrUndefined(envKeyOption)?.trim();
  let cachedMasterKey: Uint8Array | undefined = envKeyRaw
    ? deriveMasterKeyFromEnv(envKeyRaw)
    : undefined;

  const isMissingOrNonEmpty = (secret: Option.Option<Uint8Array>) =>
    Option.isNone(secret) || secret.value.byteLength > 0;

  const readMasterKeyFile = (
    resource: string,
  ): Effect.Effect<Option.Option<Uint8Array>, SecretStoreDecodeError | SecretStoreReadError> =>
    fileSystem.readFile(masterKeyPath).pipe(
      Effect.flatMap((bytes) =>
        bytes.byteLength === MASTER_KEY_BYTES
          ? Effect.succeedSome(Uint8Array.from(bytes))
          : Effect.fail(
              new SecretStoreDecodeError({
                resource,
                cause: new Error(
                  `Expected ${MASTER_KEY_BYTES} bytes in ${MASTER_KEY_FILENAME}, found ${bytes.byteLength}.`,
                ),
              }),
            ),
      ),
      Effect.catch(
        (
          cause,
        ): Effect.Effect<
          Option.Option<Uint8Array>,
          SecretStoreDecodeError | SecretStoreReadError
        > =>
          isPlatformError(cause) && cause.reason._tag === "NotFound"
            ? Effect.succeedNone
            : Predicate.isTagged(cause, "SecretStoreDecodeError")
              ? Effect.fail(cause)
              : Effect.fail(new SecretStoreReadError({ resource, cause })),
      ),
    );

  const loadMasterKey = (createIfMissing: boolean): Effect.Effect<Uint8Array, SecretStoreError> => {
    if (cachedMasterKey !== undefined) return Effect.succeed(cachedMasterKey);
    return masterKeyLock.withPermits(1)(
      Effect.gen(function* () {
        if (cachedMasterKey !== undefined) return cachedMasterKey;
        const resource = `secret store master key ${MASTER_KEY_FILENAME}`;
        const existing = yield* readMasterKeyFile(resource);
        if (Option.isSome(existing)) {
          cachedMasterKey = existing.value;
          return existing.value;
        }
        if (!createIfMissing) {
          return yield* new SecretStoreReadError({
            resource,
            cause: new Error(`Master key ${MASTER_KEY_FILENAME} is missing.`),
          });
        }
        const generated = yield* crypto
          .randomBytes(MASTER_KEY_BYTES)
          .pipe(
            Effect.mapError((cause) => new SecretStoreRandomGenerationError({ resource, cause })),
          );
        const keyBytes = Uint8Array.from(generated);
        const storedKey = yield* createAt(resource, masterKeyPath, keyBytes).pipe(
          Effect.as(keyBytes),
          Effect.catchIf(
            isSecretAlreadyExistsError,
            (): Effect.Effect<Uint8Array, SecretStoreError> =>
              readMasterKeyFile(resource).pipe(
                Effect.flatMap(
                  Option.match({
                    onSome: (bytes) => Effect.succeed(bytes),
                    onNone: () => Effect.fail(new SecretStoreConcurrentReadError({ resource })),
                  }),
                ),
              ),
          ),
        );
        cachedMasterKey = storedKey;
        return storedKey;
      }),
    );
  };

  const encryptForWrite = Effect.fn("ServerSecretStore.encryptForWrite")(function* (
    name: string,
    plaintext: Uint8Array,
  ) {
    const masterKey = yield* loadMasterKey(true);
    const iv = yield* crypto.randomBytes(ENCRYPTED_IV_BYTES).pipe(
      Effect.mapError(
        (cause) =>
          new SecretStoreRandomGenerationError({
            resource: `secret ${name}`,
            cause,
          }),
      ),
    );
    return yield* Effect.try({
      try: () => encryptSecretBytes(plaintext, masterKey, Uint8Array.from(iv)),
      catch: (cause) => new SecretStoreEncodeError({ resource: `secret ${name}`, cause }),
    });
  });

  const get: ServerSecretStore["Service"]["get"] = (name) =>
    resolveSecretPath(name).pipe(
      Effect.flatMap((secretPath) =>
        fileSystem.readFile(secretPath).pipe(
          Effect.flatMap((bytes) => {
            const raw = Uint8Array.from(bytes);
            if (!hasEncryptedSecretMagic(raw)) {
              return Effect.succeedSome(raw);
            }
            if (!isEncryptedSecretPayload(raw)) {
              return Effect.fail(
                new SecretStoreDecodeError({
                  resource: `secret ${name}`,
                  cause: new Error("Encrypted secret payload is truncated."),
                }),
              );
            }
            return loadMasterKey(false).pipe(
              Effect.flatMap((masterKey) =>
                Effect.try({
                  try: () => decryptSecretBytes(raw, masterKey),
                  catch: (cause) =>
                    new SecretStoreDecodeError({
                      resource: `secret ${name}`,
                      cause,
                    }),
                }),
              ),
              Effect.asSome,
            );
          }),
          Effect.catch((cause) =>
            isPlatformError(cause) && cause.reason._tag === "NotFound"
              ? Effect.succeedNone
              : isSecretStoreError(cause)
                ? Effect.fail(cause)
                : Effect.fail(
                    new SecretStoreReadError({
                      resource: `secret ${name}`,
                      cause,
                    }),
                  ),
          ),
        ),
      ),
      Effect.withSpan("ServerSecretStore.get", { attributes: routineSpan }),
    );

  const set: ServerSecretStore["Service"]["set"] = (name, value) =>
    resolveSecretPath(name).pipe(
      Effect.flatMap((secretPath) =>
        encryptForWrite(name, value).pipe(
          Effect.flatMap((encrypted) => setAt(name, secretPath, encrypted)),
        ),
      ),
      Effect.withSpan("ServerSecretStore.set"),
    );

  const setAt = (name: string, secretPath: string, value: Uint8Array) =>
    crypto.uuidV4().pipe(
      Effect.mapError(
        (cause) =>
          new SecretStoreTemporaryPathError({
            resource: `secret ${name}`,
            cause,
          }),
      ),
      Effect.flatMap((uuid) => {
        const tempPath = `${secretPath}.${uuid}.tmp`;
        return Effect.gen(function* () {
          yield* fileSystem.writeFile(tempPath, value);
          yield* fileSystem.chmod(tempPath, 0o600);
          yield* fileSystem.rename(tempPath, secretPath);
          yield* fileSystem.chmod(secretPath, 0o600);
        }).pipe(
          Effect.catch((cause) =>
            fileSystem.remove(tempPath).pipe(
              Effect.ignore,
              Effect.flatMap(() =>
                Effect.fail(
                  new SecretStorePersistError({
                    resource: `secret ${name}`,
                    cause,
                  }),
                ),
              ),
            ),
          ),
        );
      }),
    );

  // `link` publishes the fully written temp file under the final name, or fails with
  // AlreadyExists, so a concurrent reader never observes a partially written secret.
  const create: ServerSecretStore["Service"]["create"] = (name, value) =>
    resolveSecretPath(name).pipe(
      Effect.flatMap((secretPath) =>
        encryptForWrite(name, value).pipe(
          Effect.flatMap((encrypted) => createAt(name, secretPath, encrypted)),
        ),
      ),
    );

  const createAt = (name: string, secretPath: string, value: Uint8Array) =>
    crypto.uuidV4().pipe(
      Effect.mapError(
        (cause) =>
          new SecretStoreTemporaryPathError({
            resource: `secret ${name}`,
            cause,
          }),
      ),
      Effect.flatMap((uuid) => {
        const tempPath = `${secretPath}.${uuid}.tmp`;
        return Effect.gen(function* () {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const file = yield* fileSystem.open(tempPath, { flag: "wx", mode: 0o600 });
              yield* file.writeAll(value);
              yield* file.sync;
            }),
          );
          yield* fileSystem.chmod(tempPath, 0o600);
          yield* fileSystem.link(tempPath, secretPath);
        }).pipe(
          Effect.ensuring(fileSystem.remove(tempPath).pipe(Effect.ignore)),
          Effect.mapError(
            (cause) =>
              new SecretStorePersistError({
                resource: `secret ${name}`,
                cause,
              }),
          ),
        );
      }),
    );

  const getOrCreateRandom: ServerSecretStore["Service"]["getOrCreateRandom"] = (name, bytes) =>
    get(name).pipe(
      // Older builds could persist a 0-byte secret, which is never a usable key. Re-read under
      // the permit, and keep it until an interrupted removal settles, so a caller that saw the
      // empty file cannot remove a key another caller created.
      Effect.filterOrElse(isMissingOrNonEmpty, () =>
        emptySecretRepair.withPermits(1)(
          get(name).pipe(
            Effect.filterOrElse(isMissingOrNonEmpty, () =>
              remove(name).pipe(Effect.as(Option.none<Uint8Array>())),
            ),
            Effect.uninterruptible,
          ),
        ),
      ),
      Effect.flatMap(
        Option.match({
          onSome: Effect.succeed,
          onNone: () =>
            crypto.randomBytes(bytes).pipe(
              Effect.mapError(
                (cause) =>
                  new SecretStoreRandomGenerationError({
                    resource: `secret ${name}`,
                    cause,
                  }),
              ),
              Effect.flatMap((generated) =>
                create(name, generated).pipe(
                  Effect.as(Uint8Array.from(generated)),
                  Effect.catchIf(isSecretStoreError, (error) =>
                    isSecretAlreadyExistsError(error)
                      ? get(name).pipe(
                          Effect.flatMap(
                            Option.match({
                              onSome: Effect.succeed,
                              onNone: () =>
                                Effect.fail(
                                  new SecretStoreConcurrentReadError({
                                    resource: `secret ${name}`,
                                  }),
                                ),
                            }),
                          ),
                        )
                      : Effect.fail(error),
                  ),
                ),
              ),
            ),
        }),
      ),
      Effect.withSpan("ServerSecretStore.getOrCreateRandom"),
    );

  const remove: ServerSecretStore["Service"]["remove"] = (name) =>
    resolveSecretPath(name).pipe(
      Effect.flatMap((secretPath) =>
        fileSystem.remove(secretPath).pipe(
          Effect.catch((cause) =>
            cause.reason._tag === "NotFound"
              ? Effect.void
              : Effect.fail(
                  new SecretStoreRemoveError({
                    resource: `secret ${name}`,
                    cause,
                  }),
                ),
          ),
        ),
      ),
      Effect.withSpan("ServerSecretStore.remove"),
    );

  return ServerSecretStore.of({
    directory: serverConfig.secretsDir,
    isEncryptedAtRest: true,
    get,
    set,
    create,
    getOrCreateRandom,
    remove,
  });
});

export const layer = Layer.effect(ServerSecretStore, make);
