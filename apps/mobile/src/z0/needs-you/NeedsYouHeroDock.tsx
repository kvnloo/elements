import { useAtomValue } from "@effect/atom-react";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { buildHeroDock } from "@t3tools/z0-cards/needs-you";
import { T, useGT, Var } from "gt-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { registerCard } from "../phantomat/cardRegistry";
import { phantomat } from "../phantomat/phantomatStore";
import { needsYouEntriesAtom } from "./needsYouAtom";
import { needsYouItemId, selectInlineLines, toNeedsYouItems } from "./needsYouItems";

/** The thread asking for you. Opens it; the approval itself is answered in the thread or in bulk. */
export function NeedsYouHeroDock({
  onOpenThread,
  entries: fixtureEntries,
  onAccept,
}: {
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
  /** Fixture seam (`z0/phantomat-demo`): replaces the live approvals and the accept call. */
  readonly entries?: ReadonlyArray<ChildThreadApproval>;
  readonly onAccept?: (entry: ChildThreadApproval) => void;
}) {
  const liveEntries = useAtomValue(needsYouEntriesAtom);
  const entries = fixtureEntries ?? liveEntries;
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const items = toNeedsYouItems(entries);
  const dock = buildHeroDock(items);
  const cardRef = useRef<ComponentRef<typeof View>>(null);
  const hero = dock.hero;
  const heroId = hero?.id;
  const heroEntryForCard = entries.find((entry) => needsYouItemId(entry) === heroId);
  const heroRequestId = heroEntryForCard?.approval.requestId;
  const heroThreadId = heroEntryForCard ? String(heroEntryForCard.thread.threadId) : undefined;
  const heroTitle = hero?.title;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the hero card with the phantomat registry; rects are measured at drop/ink time
  useEffect(() => {
    if (!heroId || !heroRequestId || !heroThreadId || heroTitle === undefined) return undefined;
    return registerCard({
      meta: {
        id: heroId,
        threadId: heroThreadId,
        kind: "approval",
        title: heroTitle,
        requestId: heroRequestId,
      },
      measure: () =>
        new Promise((resolve) => {
          const node = cardRef.current;
          if (!node) return resolve(null);
          node.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
        }),
    });
  }, [cardRef, heroId, heroRequestId, heroThreadId, heroTitle]);
  const inlineLines = phantomat.useStore((s) => selectInlineLines(s.inline, heroId));
  const docked = phantomat.useStore((s) => s.dock.kind === "docked" && s.dock.cardId === heroId);
  if (dock.pending === 0) return null;

  const byId = new Map(entries.map((entry) => [needsYouItemId(entry), entry]));
  const heroEntry = dock.hero ? byId.get(dock.hero.id) : undefined;
  const approveAll = async () => {
    setBusy(true);
    await Promise.all(
      dock.bulkApprovable.flatMap((item) => {
        const entry = byId.get(item.id);
        if (!entry) return [];
        if (onAccept) {
          onAccept(entry);
          return [];
        }
        return [
          respond({
            environmentId: entry.thread.environmentId,
            input: {
              threadId: entry.thread.threadId,
              requestId: entry.approval.requestId,
              decision: "accept",
            },
          }),
        ];
      }),
    );
    setBusy(false);
  };

  return (
    <View ref={cardRef} collapsable={false}>
      <Animated.View
        entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
        exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}
        accessibilityLiveRegion="polite"
        className="mx-3.5 my-2 gap-2 rounded-[20px] border border-border bg-card-alt p-4"
      >
        <AppText className="font-t3-medium text-xs text-foreground-secondary">{dock.label}</AppText>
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
        {docked ? (
          <AppText className="text-xs text-foreground-secondary">{gt`z0live is on this card`}</AppText>
        ) : null}
        {inlineLines.length > 0 ? (
          <AppText numberOfLines={6} className="text-sm text-foreground">
            {inlineLines.slice(-3).join("\n")}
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
    </View>
  );
}
