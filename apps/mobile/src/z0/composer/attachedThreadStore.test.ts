import { afterEach, describe, expect, it } from "vite-plus/test";

import { clearAttachedThread, getAttachedThread, setAttachedThread } from "./attachedThreadStore";

describe("attachedThreadStore", () => {
  afterEach(() => {
    clearAttachedThread();
  });

  it("stores, replaces, and clears the attached thread target", () => {
    expect(getAttachedThread()).toBeNull();

    setAttachedThread({
      environmentId: "env-1",
      threadId: "thread-1",
      title: "Fix mobile theme",
    });
    expect(getAttachedThread()).toEqual({
      environmentId: "env-1",
      threadId: "thread-1",
      title: "Fix mobile theme",
    });

    clearAttachedThread();
    expect(getAttachedThread()).toBeNull();
  });
});
