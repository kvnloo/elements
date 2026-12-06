export type Z0CallRouteParams = {
  readonly threadId?: string;
  readonly environmentId?: string;
  readonly draft?: boolean;
};

export interface Z0T3Target {
  readonly thread_id: string;
  readonly environment_id?: string;
}

const THREAD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/;
const ENV_ID_RE = /^[A-Za-z0-9_.:/@-]{1,128}$/;

function readStringParam(value: unknown): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== "string") return undefined;
  const trimmed = first.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Extract validated `{ threadId, environmentId? }` from route params, or undefined for drafts/invalid params. */
export function readThreadTargetParams(params: unknown): Z0CallRouteParams | undefined {
  if (typeof params !== "object" || params === null || Array.isArray(params)) return undefined;
  const record = params as Record<string, unknown>;
  if (record.draft === true || record.draft === "true") return undefined;
  const threadId = readStringParam(record.threadId);
  if (!threadId || threadId.startsWith("draft:") || !THREAD_ID_RE.test(threadId)) return undefined;
  const rawEnv = readStringParam(record.environmentId);
  const environmentId = rawEnv && ENV_ID_RE.test(rawEnv) ? rawEnv : undefined;
  return environmentId ? { threadId, environmentId } : { threadId };
}

/** Build the mint-time `t3_target` context payload for `POST /v1/realtime/session`. */
export function buildT3CallContext(
  params: unknown,
): { readonly t3_target: Z0T3Target } | undefined {
  const target = readThreadTargetParams(params);
  if (!target?.threadId) return undefined;
  return {
    t3_target: {
      thread_id: target.threadId,
      ...(target.environmentId ? { environment_id: target.environmentId } : {}),
    },
  };
}
