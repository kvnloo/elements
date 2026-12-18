import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { CollaboratorContextProvider } from "./CollaboratorContext";
import { CollaboratorPopover } from "./CollaboratorPopover";

vi.mock("~/browser/useOpenLink", () => ({ useOpenLink: () => async () => {} }));
vi.mock("~/state/social", () => ({ socialEnvironment: { collaboratorProfile: () => null } }));
vi.mock("../chat/guestShareAvailability", async () => {
  const { Atom } = await import("effect/reactivity");
  const disabled = Atom.make(false);
  return { canShareWithGuestAtom: () => disabled };
});
vi.mock("../chat/guestShareDialogState", () => ({ openGuestShareDialog: vi.fn() }));
vi.mock("~/state/query", () => ({
  useEnvironmentQuery: () => ({
    data: {
      login: "octo",
      profile: null,
      wavelengthConnected: true,
      socialAccounts: [{ provider: "x", url: "https://x.com/octo", handle: "octo" }],
      owedThreads: [{ summary: "org/widgets", url: "https://github.com/org/widgets/issues/7" }],
    },
  }),
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({
    _tag: "Success",
    value: { draft: "Hi Octo", platform: "x", beeperUri: "beeper://chat?recipient=octo&draft=Hi" },
  }),
}));

it("opens an author, shows the outstanding reply and hands off the edited draft", async () => {
  const row = vi.fn();
  await using _screen = await render(
    <CollaboratorContextProvider
      value={{
        environmentId: EnvironmentId.make("test"),
        threadRef: null,
        subject: { repositoryFullName: "org/widgets" },
      }}
    >
      <div onClick={row}>
        <CollaboratorPopover actor={{ login: "octo", name: "Octo" }}>
          <span>Octo</span>
        </CollaboratorPopover>
      </div>
    </CollaboratorContextProvider>,
  );
  await page.getByRole("button", { name: "Open octo's collaborator card" }).click();
  expect(row).not.toHaveBeenCalled();
  await expect
    .element(page.getByRole("link", { name: "org/widgets #7" }))
    .toHaveAttribute("href", "https://github.com/org/widgets/issues/7");
  const draft = page.getByRole("textbox", { name: "Draft message" });
  await expect.element(draft).toHaveValue("Hi Octo");
  await draft.fill("Edited");
  await expect
    .element(page.getByText("Open in Beeper"))
    .toHaveAttribute("href", "beeper://chat?recipient=octo&draft=Edited");
  await userEvent.keyboard("{Escape}");
  await expect.element(draft).not.toBeInTheDocument();
});
