/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated proof surface; English-only. */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Z0_GALLERY_CARDS } from "./cardGalleryFixtures";
import { type FeedCardActions, RoutedFeedCard } from "./FeedCardView";
import { Z0GalleryOpenUiApps } from "./Z0GalleryOpenUiApps";
import { Z0GalleryProofPdf } from "./Z0GalleryProofPdf";

/** Dogfood surface (`z0/cards`): every native card kind on one scroll, so a device run can prove each renders. */
export function Z0CardGalleryScreen() {
  const insets = useSafeAreaInsets();
  // Local preview only: wiring real callbacks keeps the Approval pills enabled (and legible) so a
  // device run shows the live state; nothing is sent anywhere.
  const [decision, setDecision] = useState<string | null>(null);
  const actions: FeedCardActions = {
    onApprove: (requestId) => setDecision(`Allowed ${requestId} (preview)`),
    onDecline: (requestId) => setDecision(`Declined ${requestId} (preview)`),
  };
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{
        paddingTop: insets.top + 12,
        paddingBottom: insets.bottom + 24,
        paddingHorizontal: 16,
        gap: 12,
      }}
    >
      <AppText className="font-t3-bold text-xl text-foreground">Card gallery</AppText>
      <View className="gap-3">
        {Z0_GALLERY_CARDS.map((raw) => (
          <RoutedFeedCard key={raw.id} raw={raw} actions={actions} />
        ))}
        {decision ? (
          <AppText className="text-xs text-foreground-secondary">{decision}</AppText>
        ) : null}
      </View>
      <Z0GalleryOpenUiApps />
      <Z0GalleryProofPdf />
    </ScrollView>
  );
}
