import { describe, expect, it, vi } from "vite-plus/test";

import {
  createCloudAuthController,
  SIGNED_OUT,
  type CloudAuthControllerDeps,
} from "./cloudAuthController";

function setup(overrides: Partial<CloudAuthControllerDeps> = {}) {
  const attach = vi.fn();
  const loadRuntime = vi.fn(() => ({ attach }));
  const onNoCloudConfig = vi.fn();
  const controller = createCloudAuthController({
    publishableKey: "pk_live_x",
    shouldLoadAtLaunch: () => false,
    loadRuntime,
    onNoCloudConfig,
    ...overrides,
  });
  return { controller, attach, loadRuntime, onNoCloudConfig };
}

describe("createCloudAuthController", () => {
  it("does not load Clerk on a cold launch with a live key and no persisted session", () => {
    const { controller, loadRuntime, attach } = setup();
    expect(loadRuntime).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toBe(SIGNED_OUT);
    expect(controller.getSnapshot().auth).toMatchObject({ isLoaded: true, isSignedIn: false });
  });

  it("loads Clerk and attaches the account service when a session must restore", () => {
    const { controller, loadRuntime, attach } = setup({ shouldLoadAtLaunch: () => true });
    expect(loadRuntime).toHaveBeenCalledTimes(1);
    expect(attach).toHaveBeenCalledWith("pk_live_x");
    // Auth is unknown until the bridge inside ClerkProvider reports.
    expect(controller.getSnapshot().auth.isLoaded).toBe(false);
  });

  it("loads Clerk on explicit activation, once", () => {
    const { controller, loadRuntime, attach } = setup();
    controller.activate();
    controller.activate();
    expect(loadRuntime).toHaveBeenCalledTimes(1);
    expect(attach).toHaveBeenCalledTimes(1);
  });

  it("publishes bridge state to subscribers", () => {
    const { controller } = setup({ shouldLoadAtLaunch: () => true });
    const listener = vi.fn();
    controller.subscribe(listener);
    controller.publish({
      auth: { isLoaded: true, isSignedIn: true, userId: "u1", getToken: async () => "t" },
      email: "a@b.c",
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ clerkLoaded: true, email: "a@b.c" });
  });

  it("keeps the keyless path inert and clears stale accounts, even on activation", () => {
    const { controller, loadRuntime, onNoCloudConfig } = setup({
      publishableKey: null,
      shouldLoadAtLaunch: () => true,
    });
    controller.activate();
    expect(onNoCloudConfig).toHaveBeenCalledTimes(1);
    expect(loadRuntime).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toBe(SIGNED_OUT);
  });
});
