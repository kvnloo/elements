import { p256 } from "@noble/curves/p256";
import { sha256 } from "@noble/hashes/sha256";
import { describe, expect, it } from "vite-plus/test";

import {
  BIOMETRIC_STRONG,
  createBiometricGate,
  parseApprovalEnrollLink,
  type ApprovalRequest,
  type BiometricDevice,
} from "./biometric-gate";

const origin = "https://0.taila30dc.ts.net:8791";
const enrollLink = `z0approve://enroll?url=${encodeURIComponent(origin)}&code=c0de_abcdefghijklmnop&label=S25`;

/** Fake device: an in-memory vault whose auth-gated reads call `fingerprint()` like BiometricPrompt. */
function device(fingerprint: () => boolean = () => true, level = BIOMETRIC_STRONG) {
  const items = new Map<string, { value: string; gated: boolean }>();
  const prompts: string[] = [];
  const dev: BiometricDevice = {
    capability: async () => ({ hasHardware: true, isEnrolled: true, level }),
    vault: {
      get: async (key, gate) => {
        const item = items.get(key);
        if (!item) return null;
        if (item.gated) {
          if (!gate) throw new Error("gated item read without biometric");
          prompts.push(gate.prompt);
          if (!fingerprint()) throw new Error("User canceled the authentication");
        }
        return item.value;
      },
      set: async (key, value, gated) => void items.set(key, { value, gated }),
      remove: async (key) => void items.delete(key),
    },
  };
  return { dev, items, prompts };
}

function broker() {
  const calls: Array<{ path: string; body?: Record<string, unknown>; auth?: string }> = [];
  let publicKey: Uint8Array | null = null;
  let keyCounter = 0;
  let failNextEnroll = false;
  const fetcher = async (url: string, init?: RequestInit) => {
    const path = url.slice(origin.length);
    const body = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : undefined;
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    calls.push({ path, body, auth });
    if (path === "/v1/approvals/enroll") {
      if (failNextEnroll) {
        failNextEnroll = false;
        return Response.json({ error: "expired_enroll_code" }, { status: 410 });
      }
      keyCounter += 1;
      publicKey = Uint8Array.from(atob(String(body?.public_key)), (c) => c.charCodeAt(0));
      return Response.json({
        key_id: `k_${keyCounter}`,
        token: `tok_phone_${keyCounter}`,
        assurance: "keystore-wrapped",
      });
    }
    if (path.endsWith("/decide")) {
      if (body?.decision === "deny")
        return Response.json({ status: "denied", reason: body.reason });
      const sig = Uint8Array.from(atob(String(body?.signature)), (c) => c.charCodeAt(0));
      const ok = p256.verify(
        sig,
        sha256(new TextEncoder().encode(approval.challenge)),
        publicKey!.slice(-65),
      );
      return ok
        ? Response.json({ status: "approved" })
        : Response.json({ error: "bad" }, { status: 403 });
    }
    if (path === "/v1/approvals/pending") return Response.json({ approvals: [approval] });
    return Response.json({ error: "nope" }, { status: 404 });
  };
  return {
    calls,
    fetcher,
    spki: () => publicKey,
    failNextEnroll: () => {
      failNextEnroll = true;
    },
  };
}

const approval: ApprovalRequest = {
  id: "apr_0123456789abcdef",
  kind: "merge",
  title: "Merge PR 26",
  detail: "kvnloo/elements#26",
  challenge: "z0live-approval/v1\napr_0123456789abcdef\nnonce\napprove\nab\n1796600060",
  expires_at: 1796600060,
};
const now = () => 1796600000_000;

describe("parseApprovalEnrollLink", () => {
  it("accepts the desktop's one-time enrol link for a tailnet https origin only", () => {
    expect(parseApprovalEnrollLink(enrollLink)).toEqual({
      origin,
      code: "c0de_abcdefghijklmnop",
      label: "S25",
    });
    expect(parseApprovalEnrollLink(enrollLink.replace("ts.net", "evil.com"))).toBeNull();
    expect(
      parseApprovalEnrollLink(enrollLink.replace("code=c0de_abcdefghijklmnop", "code=short")),
    ).toBeNull();
    expect(parseApprovalEnrollLink("z0live://pair?url=x&token=y")).toBeNull();
  });
});

describe("biometric gate", () => {
  it("enrols a P-256 key that only a fingerprint can release, and stores no secret in plain storage", async () => {
    const { dev, items } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    const out = await gate.enroll(enrollLink);
    expect(out).toEqual({ keyId: "k_1", assurance: "keystore-wrapped" });
    const spki = b.spki()!;
    expect(spki.length).toBe(91);
    expect(b.calls[0]?.body).toMatchObject({
      code: "c0de_abcdefghijklmnop",
      assurance: "keystore-wrapped",
      platform: "android",
    });
    const gatedKeys = [...items.values()].filter((v) => v.gated);
    expect(gatedKeys).toHaveLength(1);
    const plain = [...items.values()]
      .filter((v) => !v.gated)
      .map((v) => v.value)
      .join();
    expect(plain).not.toContain(gatedKeys[0]!.value);
    expect(await gate.isEnrolled()).toBe(true);
  });

  it("refuses to enrol without a strong (class 3) biometric", async () => {
    const { dev } = device(() => true, 2);
    await expect(
      createBiometricGate(dev, broker().fetcher, now).enroll(enrollLink),
    ).rejects.toThrow(/fingerprint/i);
  });

  it("one fingerprint signs the exact challenge and approves", async () => {
    const { dev, prompts } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    await gate.enroll(enrollLink);
    expect(await gate.approve(approval)).toEqual({ status: "approved" });
    expect(prompts).toEqual(["Approve: Merge PR 26"]);
    const decide = b.calls.at(-1)!;
    expect(decide.path).toBe(`/v1/approvals/${approval.id}/decide`);
    expect(decide.auth).toBe("Bearer tok_phone_1");
    expect(decide.body).toMatchObject({ decision: "approve", key_id: "k_1" });
  });

  it("fails closed: a cancelled or failed fingerprint denies", async () => {
    const { dev } = device(() => false);
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    await gate.enroll(enrollLink);
    expect(await gate.approve(approval)).toEqual({
      status: "denied",
      reason: "biometric_cancelled",
    });
    expect(b.calls.at(-1)?.body).toEqual({ decision: "deny", reason: "biometric_cancelled" });
  });

  it("never prompts for an expired request", async () => {
    const { dev, prompts } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, () => approval.expires_at * 1000);
    await gate.enroll(enrollLink);
    expect(await gate.approve(approval)).toEqual({ status: "expired" });
    expect(prompts).toEqual([]);
  });

  it("lists pending approvals with the phone token", async () => {
    const { dev } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    expect(await gate.pending()).toEqual([]);
    await gate.enroll(enrollLink);
    expect((await gate.pending()).map((a) => a.id)).toEqual([approval.id]);
  });

  it("clears both record and gated private key on unenroll", async () => {
    const { dev, items } = device();
    const gate = createBiometricGate(dev, broker().fetcher, now);
    await gate.enroll(enrollLink);
    expect(await gate.isEnrolled()).toBe(true);
    await gate.unenroll();
    expect(await gate.isEnrolled()).toBe(false);
    expect(items.size).toBe(0);
  });

  it("preserves the working enrollment key when re-enrollment fails", async () => {
    const { dev, items } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    await gate.enroll(enrollLink);
    expect(await gate.approve(approval)).toEqual({ status: "approved" });

    b.failNextEnroll();
    await expect(gate.enroll(enrollLink)).rejects.toThrow(/expired_enroll_code/i);

    expect(await gate.isEnrolled()).toBe(true);
    expect([...items.values()].filter((v) => v.gated)).toHaveLength(1);
    expect(await gate.approve(approval)).toEqual({ status: "approved" });
    expect(b.calls.at(-1)?.body).toMatchObject({ decision: "approve", key_id: "k_1" });
  });

  it("replaces the key and removes the previous alias when re-enrollment succeeds", async () => {
    const { dev, items } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    await gate.enroll(enrollLink);
    const second = await gate.enroll(enrollLink);
    expect(second).toEqual({ keyId: "k_2", assurance: "keystore-wrapped" });
    expect([...items.values()].filter((v) => v.gated)).toHaveLength(1);
    expect(await gate.approve(approval)).toEqual({ status: "approved" });
    expect(b.calls.at(-1)?.body).toMatchObject({ decision: "approve", key_id: "k_2" });
  });
});
