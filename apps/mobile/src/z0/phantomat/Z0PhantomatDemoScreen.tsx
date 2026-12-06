/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated proof surface; English-only. */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { RoutedFeedCard } from "../cards/FeedCardView";
import { splitZ0CardFences } from "../cards/z0CardFence";
import { NeedsYouHeroDock } from "../needs-you/NeedsYouHeroDock";
import { needsYouItemId } from "../needs-you/needsYouItems";
import {
  PHANTOMAT_DEMO_APPROVALS,
  PHANTOMAT_DEMO_ASSISTANT_MARKDOWN,
} from "./phantomatDemoFixtures";
import { Z0PhantomatHost } from "./Z0PhantomatHost";

const SEGMENTS = splitZ0CardFences(PHANTOMAT_DEMO_ASSISTANT_MARKDOWN);

/**
 * Dogfood surface (`z0/phantomat-demo`): the real zoom host, Needs-You hero dock, orb and ink layer
 * over synthetic approvals plus an assistant message with a `z0_card` fence. Needs no paired server,
 * so J6 can run on a virtual display. Accepting (gate stroke or Approve safe) resolves locally.
 */
export function Z0PhantomatDemoScreen() {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(PHANTOMAT_DEMO_APPROVALS);
  const accept = (entry: (typeof open)[number]) =>
    setOpen((prev) => prev.filter((e) => needsYouItemId(e) !== needsYouItemId(entry)));

  return (
    <View className="flex-1 bg-background">
      <Z0PhantomatHost entries={open} onAccept={accept}>
        <ScrollView
          contentContainerStyle={{
            paddingTop: insets.top + 12,
            paddingBottom: insets.bottom + 24,
            paddingHorizontal: 16,
            gap: 12,
          }}
        >
          <AppText className="font-t3-bold text-xl text-foreground">Phantomat demo</AppText>
          <AppText className="text-sm text-foreground-secondary">
            {`Pending approvals: ${open.length}`}
          </AppText>
          <NeedsYouHeroDock entries={open} onAccept={accept} onOpenThread={() => undefined} />
          {SEGMENTS.map((segment) =>
            segment.kind === "z0-card" ? (
              <RoutedFeedCard key={segment.sourceOffset} raw={segment.raw} />
            ) : (
              <AppText key={segment.sourceOffset} className="text-base text-foreground">
                {segment.markdown.trim()}
              </AppText>
            ),
          )}
        </ScrollView>
      </Z0PhantomatHost>
    </View>
  );
}
