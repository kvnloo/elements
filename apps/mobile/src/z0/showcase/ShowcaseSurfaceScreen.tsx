/* oxlint-disable t3code/no-untranslated-copy -- dev/E2E-only surface gated by EXPO_PUBLIC_SHOWCASE; English-only. */
import { useRoute } from "@react-navigation/native";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { confirm, prompt } from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { Sheet } from "../../components/ui/Sheet";
import { Toast } from "../../components/ui/Toast";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { flattenThemeColor } from "../../lib/mobileTheme";
import { solidButtonColors } from "../../lib/themeInk";
import { Z0GlassPopover } from "../glass/Z0GlassPopover";
import { resolveShowcaseFamily, type ShowcaseFamily } from "./showcaseFamilies";
import { showcaseRouteName } from "./showcaseReach";
import { ShowcaseRouteRedirect } from "./ShowcaseRouteRedirect";
import { SHOWCASE_STATE_RENDERERS } from "./ShowcaseStates";

const POPOVER_ITEMS = [
  { id: "one", title: "Rename thread" },
  { id: "two", title: "Pin to top", checked: true },
  { id: "three", title: "Archive", disabled: true },
  { id: "four", title: "Delete thread", destructive: true },
] as const;

const MENU_ACTIONS = [
  { id: "copy", title: "Copy link" },
  { id: "share", title: "Share" },
  { id: "delete", title: "Delete", attributes: { destructive: true } },
] as const;

/**
 * Every family renders the real shared primitive with mock props on a plain themed screen, so a
 * capture shows exactly what the primitive paints in the active theme and font scale.
 */
export function ShowcaseSurfaceScreen() {
  const route = useRoute();
  const raw = (route.params as { readonly id?: unknown } | undefined)?.id;
  const id = typeof raw === "string" ? raw : undefined;
  const family = resolveShowcaseFamily(id);
  const routeName = showcaseRouteName(id);
  const stateRenderer = id ? SHOWCASE_STATE_RENDERERS[id] : undefined;
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const screen = flattenThemeColor(theme["--color-screen"], dark ? "#000000" : "#ffffff");

  return (
    <ScrollView
      testID={`showcase-${family}`}
      style={{ flex: 1, backgroundColor: screen }}
      contentContainerStyle={{ gap: 16, padding: 20, paddingTop: 72 }}
    >
      <Text textRole="title" className="font-t3-bold text-foreground">
        {`Showcase: ${family}`}
      </Text>
      {id ? (
        <Text textRole="label" className="text-foreground-muted">
          {id}
        </Text>
      ) : null}
      {routeName ? (
        <ShowcaseRouteRedirect name={routeName} />
      ) : stateRenderer ? (
        stateRenderer()
      ) : (
        <Family family={family} />
      )}
    </ScrollView>
  );
}

function ShowcaseButton(props: { readonly label: string; readonly onPress: () => void }) {
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const colors = solidButtonColors(theme, themeAppearance === "dark", true);
  return (
    <Pressable
      accessibilityRole="button"
      testID={`showcase-action-${props.label}`}
      onPress={props.onPress}
      style={{
        minHeight: 48,
        borderRadius: 14,
        justifyContent: "center",
        paddingHorizontal: 16,
        backgroundColor: colors.background,
      }}
    >
      <Text className="text-base font-t3-semibold" style={{ color: colors.foreground }}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function Family(props: { readonly family: ShowcaseFamily }): ReactNode {
  switch (props.family) {
    case "alert":
      return <AlertFamily />;
    case "toast":
      return <ToastFamily />;
    case "popover":
      return <PopoverFamily />;
    case "menu":
      return <MenuFamily />;
    case "sheet":
      return <SheetFamily />;
    case "state":
      return <StateFamily />;
    case "catalog":
      return <CatalogFamily />;
  }
}

function showConfirm() {
  confirm({
    title: "Delete thread?",
    message: "This removes the thread and its history from this device.",
    confirmText: "Delete",
    destructive: true,
    onConfirm: () => undefined,
  });
}

function AlertFamily() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the real confirm dialog once so a capture sees it without a tap
  useEffect(showConfirm, []);
  return (
    <>
      <ShowcaseButton label="Confirm" onPress={showConfirm} />
      <ShowcaseButton
        label="Prompt"
        onPress={() =>
          prompt({
            title: "Rename thread",
            message: "Pick a short name.",
            initialValue: "Untitled",
            confirmText: "Save",
            onConfirm: () => undefined,
          })
        }
      />
    </>
  );
}

function ToastFamily() {
  return (
    <>
      <Toast message="Thread archived" description="Undo within 5 seconds" tone="default" />
      <Toast message="Copied to clipboard" tone="success" />
      <Toast
        message="Host is under memory pressure"
        description="Builds may be slow"
        tone="warning"
        action={{ label: "Details", onPress: () => undefined }}
      />
      <Toast message="Could not reach the host" description="Check the connection" tone="danger" />
    </>
  );
}

function PopoverFamily() {
  return (
    <Z0GlassPopover
      title="Thread actions"
      items={POPOVER_ITEMS}
      onSelect={() => undefined}
      testID="showcase-popover-trigger"
      autoOpen
    >
      <Text className="text-base text-foreground">Thread actions</Text>
    </Z0GlassPopover>
  );
}

function MenuFamily() {
  return (
    <Menu title="Actions" actions={[...MENU_ACTIONS]} onPressAction={() => undefined}>
      <ShowcaseButton label="Open menu" onPress={() => undefined} />
    </Menu>
  );
}

function SheetFamily() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <ShowcaseButton label="Open sheet" onPress={() => setOpen(true)} />
      {open ? (
        <Sheet title="Sheet title" onClose={() => setOpen(false)}>
          <View style={{ gap: 12, padding: 16 }}>
            <Text textRole="headline" className="font-t3-bold text-foreground">
              Sheet body
            </Text>
            <Text className="text-foreground-muted">
              Body copy that must stay readable against the sheet surface at every font scale.
            </Text>
            <ShowcaseButton label="Primary action" onPress={() => setOpen(false)} />
          </View>
        </Sheet>
      ) : null}
    </>
  );
}

function StateFamily() {
  return (
    <>
      <EmptyState title="No threads yet" detail="Start a task and it will show up here." />
      <EmptyState
        variant="plain"
        title="Nothing to review"
        detail="Changes appear here once the agent edits files."
        actionLabel="Start a task"
        onAction={() => undefined}
      />
    </>
  );
}

function CatalogFamily() {
  return (
    <Text className="text-foreground-muted">
      {`Pass ?id=<family|surfaceId>. Families: alert, toast, popover, menu, sheet, state.`}
    </Text>
  );
}
