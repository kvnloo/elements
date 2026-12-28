/* oxlint-disable t3code/no-untranslated-copy -- Elements' own screens are English only. */
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { Platform, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { pendingBlockersAtom } from "../../state/threads";
import { useWorkspaceConnectionState } from "../../state/workspace";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { BlockerCard } from "./BlockerCard";
import { blockerDeck, pruneBlockerKeys } from "./blocker-deck";

const adding = (keys: ReadonlySet<string>, key: string) => new Set([...keys, key]);
const NONE: ReadonlySet<string> = new Set();

/** Everything that waits on the user, one card at a time. */
export function BlockersScreen() {
  const blockers = useAtomValue(pendingBlockersAtom);
  const connection = useWorkspaceConnectionState();
  const floatingTabs = useAndroidFloatingTabs();
  const clearance = useWorkspaceTabControls()?.bottomClearance ?? 16;
  // Answered here, but not yet gone from the server's list.
  const [handled, setHandled] = useState(NONE);
  const [skipped, setSkipped] = useState(NONE);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const activeHandled = pruneBlockerKeys(handled, blockers);
  if (activeHandled !== handled) setHandled(activeHandled);
  const activeSkipped = pruneBlockerKeys(skipped, blockers);
  if (activeSkipped !== skipped) setSkipped(activeSkipped);
  const { current, waiting, skippedCount } = blockerDeck(
    blockers,
    activeHandled,
    activeSkipped,
    shownKey,
  );
  if ((current?.key ?? null) !== shownKey) setShownKey(current?.key ?? null);

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title="Blockers"
        subtitle={waiting > 0 ? `${waiting} waiting on you` : undefined}
        hideBottomBorder
      />
      <ScreenContent avoidsKeyboard>
        <View
          className="flex-1 px-4 pt-4"
          // The bar below takes its own room; only a floating one covers the page.
          style={{ paddingBottom: Platform.OS === "android" && !floatingTabs ? 16 : clearance }}
        >
          {current ? (
            <BlockerCard
              key={current.key}
              blocker={current}
              onHandled={(key) => setHandled((keys) => adding(keys, key))}
              onSkip={(key) => setSkipped((keys) => adding(keys, key))}
            />
          ) : (
            <View className="flex-1 justify-center">
              {skippedCount > 0 ? (
                <EmptyState
                  variant="plain"
                  title="The rest is skipped"
                  detail={
                    skippedCount === 1
                      ? "1 blocker still waits on you."
                      : `${skippedCount} blockers still wait on you.`
                  }
                  actionLabel="Show skipped"
                  onAction={() => setSkipped(NONE)}
                />
              ) : connection.hasReadyEnvironment ? (
                <EmptyState
                  variant="plain"
                  title="Nothing needs you"
                  detail="When an agent asks you something, it shows up here."
                />
              ) : (
                <EmptyState
                  variant="plain"
                  title="Not connected"
                  detail="Your computer can't be reached, so new blockers can't show up here yet."
                />
              )}
            </View>
          )}
        </View>
      </ScreenContent>
    </View>
  );
}
