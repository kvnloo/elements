import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { RepoPlaybook } from "./RepoPlaybook";
import { WavelengthInbox } from "./WavelengthSettings";

const environmentId = EnvironmentId.make("demo");
const refresh = vi.fn();
const open = vi.fn(async (_url: string) => {});
const feed = {
  owed: [
    { who: "bob-builds", repo: "acme/widget", threadUrl: "https://github.com/acme/widget/pull/9" },
  ],
  pulse: [
    {
      handle: "bob-builds",
      label: "warming",
      score: 7.5,
      activeRepos: ["acme/widget"],
      summary: "2 commits",
    },
  ],
  radar: [
    {
      repo: "acme/newtool",
      stars: 42,
      score: 61.5,
      description: "New tool",
      discoveredAt: "2026-01-01",
    },
  ],
};
const book = {
  repo: "acme/widget",
  defaultBranch: "next",
  maxOpenPrs: 2,
  rules: ["Run the tests."],
  bans: ["generated code"],
  reviewers: ["bob-builds"],
  updatedAt: "2026-01-01",
};
vi.mock("~/browser/useOpenLink", () => ({ useOpenLink: () => open }));
vi.mock("~/hooks/useSettings", () => ({
  useClientSettings: () => true,
  useClientSettingsHydrated: () => true,
}));
vi.mock("../settings/settingsLayout", () => ({}));
vi.mock("../settings/SettingsScopeContext", () => ({}));
vi.mock("~/state/social", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    socialEnvironment: {
      draftDm: { permissionAtom: () => allowed },
      feed: () => feed,
      playbook: ({ input }: { input: { repo: string } }) =>
        input.repo === book.repo ? book : null,
      collaboratorProfile: () => ({
        login: "bob-builds",
        profile: null,
        socialAccounts: [],
        wavelengthConnected: true,
      }),
    },
  };
});
vi.mock("../chat/guestShareAvailability", async () => {
  const { Atom } = await import("effect/reactivity");
  const disabled = Atom.make(false);
  return { canShareWithGuestAtom: () => disabled };
});
vi.mock("../chat/guestShareDialogState", () => ({ openGuestShareDialog: vi.fn() }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("~/state/query", () => ({
  useEnvironmentQuery: (data: unknown) => ({ data, error: null, refresh, isPending: false }),
}));

it("opens a reply, inspects a builder, navigates to Radar and refreshes", async () => {
  await using _screen = await render(<WavelengthInbox environmentId={environmentId} />);
  await page.getByRole("link", { name: "acme/widget #9" }).click();
  expect(open).toHaveBeenCalledWith("https://github.com/acme/widget/pull/9");
  await page.getByRole("button", { name: /Pulse/u }).click();
  await page.getByRole("button", { name: "Open bob-builds's collaborator card" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: /Radar/u }).click();
  await expect
    .element(page.getByRole("link", { name: "acme/newtool" }))
    .toHaveAttribute("href", "https://github.com/acme/newtool");
  await page.getByRole("button", { name: "Refresh feeds" }).click();
  expect(refresh).toHaveBeenCalledOnce();
});

it("shows only known playbooks and expands repository guidance on demand", async () => {
  await using _screen = await render(
    <>
      <RepoPlaybook environmentId={environmentId} repo="acme/unknown" />
      <RepoPlaybook environmentId={environmentId} repo="acme/widget" />
    </>,
  );
  await expect.element(page.getByText("Run the tests.")).not.toBeVisible();
  await page.getByText(/Repo playbook/u).click();
  await expect.element(page.getByText("Avoid generated code")).toBeVisible();
  await expect.element(page.getByText("Reviewers · @bob-builds")).toBeVisible();
});
