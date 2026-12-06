import { useAtomValue } from "@effect/atom-react";
import { buildHeroDock } from "@t3tools/z0-cards/needs-you";
import { T, useGT, Var } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import Animated, { LinearTransition } from "react-native-reanimated";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { needsYouEntriesAtom } from "./needsYouAtom";
import { needsYouItemId, toNeedsYouItems } from "./needsYouItems";

/** The thread asking for you. Opens it; the approval itself is answered in the thread or in bulk. */
export function NeedsYouHeroDock({
  onOpenThread,
}: {
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
}) {
  const entries = useAtomValue(needsYouEntriesAtom);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const items = toNeedsYouItems(entries);
  const dock = buildHeroDock(items);
  if (dock.pending === 0) return null;

  const byId = new Map(entries.map((entry) => [needsYouItemId(entry), entry]));
  const heroEntry = dock.hero ? byId.get(dock.hero.id) : undefined;
  const approveAll = async () => {
    setBusy(true);
    await Promise.all(
      dock.bulkApprovable.flatMap((item) => {
        const entry = byId.get(item.id);
        return entry
          ? [
              respond({
                environmentId: entry.thread.environmentId,
                input: {
                  threadId: entry.thread.threadId,
                  requestId: entry.approval.requestId,
                  decision: "accept",
                },
              }),
            ]
          : [];
      }),
    );
    setBusy(false);
  };

  return (
    <Animated.View
      layout={LinearTransition}
      accessibilityLiveRegion="polite"
      className="mx-3.5 my-2 gap-2 rounded-[20px] border border-border bg-card-alt p-4"
    >
      <AppText className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
        {dock.label}
      </AppText>
      {dock.hero && heroEntry ? (
        <View className="gap-1">
          <AppText className="font-t3-bold text-lg text-foreground">{dock.hero.title}</AppText>
          <AppText numberOfLines={2} className="text-sm text-foreground-secondary">
            {dock.hero.reason}
          </AppText>
        </View>
      ) : null}
      {dock.next ? (
        <AppText numberOfLines={1} className="text-xs text-foreground-secondary">
          <T>
            Next: <Var>{dock.next.title}</Var>
          </T>
        </AppText>
      ) : null}
      <View className="flex-row gap-2">
        {heroEntry ? (
          <Button
            label={gt`Open`}
            tone="primary"
            size="compact"
            onPress={() =>
              onOpenThread(
                String(heroEntry.thread.environmentId),
                String(heroEntry.thread.threadId),
              )
            }
          />
        ) : null}
        {dock.bulkApprovable.length > 1 ? (
          <Button
            label={gt`Approve ${{ count: dock.bulkApprovable.length }} safe`}
            size="compact"
            loading={busy}
            onPress={() => void approveAll()}
          />
        ) : null}
      </View>
    </Animated.View>
  );
}
