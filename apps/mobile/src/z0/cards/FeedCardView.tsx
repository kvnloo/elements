import type { FeedCard, Tone } from "@t3tools/z0-cards/envelope";
import { routeCard } from "@t3tools/z0-cards/envelope";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { Image, Linking, View } from "react-native";
import Animated, { FadeIn, FadeOut, ZoomIn } from "react-native-reanimated";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { chartCaption } from "./chartCaption";
import { RECEIPT_DOT, SECONDARY_PILL_OUTLINE, TONE_DOT } from "./feedCardTones";

const TONE_TEXT: Readonly<Record<Tone, string>> = {
  neutral: "text-foreground",
  good: "text-foreground",
  warn: "text-warning-foreground",
  bad: "text-danger-foreground",
};

const formatCardKind = (kind: string) => {
  const spaced = kind.replace(/-/g, " ").trim();
  return spaced.length === 0 ? spaced : `${spaced[0]!.toUpperCase()}${spaced.slice(1)}`;
};

const Label = ({ children }: { readonly children: string }) => (
  <AppText className="font-t3-medium text-xs text-foreground-secondary">{children}</AppText>
);

function Metric({ card }: { readonly card: Extract<FeedCard, { kind: "metric" }> }) {
  const { value, unit, delta, tone } = card.body;
  return (
    <View className="flex-row items-baseline gap-2">
      <AppText className={cn("font-t3-bold text-3xl", TONE_TEXT[tone])}>{value}</AppText>
      {unit ? <AppText className="text-sm text-foreground-secondary">{unit}</AppText> : null}
      {delta ? <AppText className={cn("text-sm", TONE_TEXT[tone])}>{delta}</AppText> : null}
    </View>
  );
}

function List({ card }: { readonly card: Extract<FeedCard, { kind: "list" }> }) {
  return (
    <View className="gap-2">
      {card.body.rows.map((row) => (
        <View key={row.id} className="flex-row items-start gap-2">
          <View className={cn("mt-1.5 size-2 rounded-full", TONE_DOT[row.tone])} />
          <View className="flex-1">
            <AppText className="text-sm text-foreground">{row.label}</AppText>
            {row.detail ? (
              <AppText className="text-xs text-foreground-secondary">{row.detail}</AppText>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

function Chart({ card }: { readonly card: Extract<FeedCard, { kind: "chart" }> }) {
  const { points, style, unit } = card.body;
  const min = Math.min(...points);
  const span = Math.max(...points) - min || 1;
  const resolve = useMessages();
  const caption = chartCaption(unit, resolve);
  return (
    <View className="gap-1">
      <View className="h-16 flex-row items-end gap-0.5" accessibilityRole="image">
        {Array.from(points.entries(), ([position, point]) => {
          const ratio = 0.08 + (0.92 * (point - min)) / span;
          return (
            <View key={position} className="flex-1 justify-end" style={{ height: "100%" }}>
              <View
                className={
                  style === "bar"
                    ? "rounded-t-sm bg-primary"
                    : "size-1 self-center rounded-full bg-primary"
                }
                style={
                  style === "bar"
                    ? { height: `${ratio * 100}%` }
                    : { marginBottom: `${ratio * 90}%` }
                }
              />
            </View>
          );
        })}
      </View>
      {caption ? <AppText className="text-xs text-foreground-secondary">{caption}</AppText> : null}
    </View>
  );
}

function Approval({
  card,
  onApprove,
  onDecline,
}: {
  readonly card: Extract<FeedCard, { kind: "approval" }>;
  readonly onApprove?: (requestId: string) => void;
  readonly onDecline?: (requestId: string) => void;
}) {
  const gt = useGT();
  const { question, detail, requestId, risk } = card.body;
  return (
    <View className="gap-2">
      <AppText className="text-base text-foreground">{question}</AppText>
      {detail ? <AppText className="text-xs text-foreground-secondary">{detail}</AppText> : null}
      <View className="flex-row gap-2">
        <Button
          label={risk === "high" ? gt`Review & allow` : gt`Allow`}
          tone="primary"
          size="compact"
          onPress={() => onApprove?.(requestId)}
          disabled={!onApprove}
        />
        <View className={SECONDARY_PILL_OUTLINE}>
          <Button
            label={gt`Decline`}
            tone="secondary"
            size="compact"
            onPress={() => onDecline?.(requestId)}
            disabled={!onDecline}
          />
        </View>
      </View>
    </View>
  );
}

function AppCard({ card }: { readonly card: Extract<FeedCard, { kind: "app" }> }) {
  const gt = useGT();
  const { appId, state, summary, href } = card.body;
  return (
    <View className="gap-1">
      <AppText className="text-sm text-foreground">
        {appId} · {state}
      </AppText>
      {summary ? <AppText className="text-xs text-foreground-secondary">{summary}</AppText> : null}
      {href ? (
        <Button label={gt`Open`} size="compact" onPress={() => void Linking.openURL(href)} />
      ) : null}
    </View>
  );
}

function NeedsYou({
  card,
  onOpen,
}: {
  readonly card: Extract<FeedCard, { kind: "needs-you" }>;
  readonly onOpen?: (threadId: string) => void;
}) {
  const gt = useGT();
  const { reason, action, threadId } = card.body;
  return (
    <View className="gap-2">
      <AppText className="text-base text-foreground">{reason}</AppText>
      {threadId && onOpen ? (
        <Button
          label={
            action === "approve"
              ? gt`Approve`
              : action === "answer"
                ? gt`Answer`
                : action === "review"
                  ? gt`Review`
                  : gt`Open`
          }
          size="compact"
          onPress={() => onOpen(threadId)}
        />
      ) : null}
    </View>
  );
}

function Receipt({ card }: { readonly card: Extract<FeedCard, { kind: "receipt" }> }) {
  const gt = useGT();
  const { verb, summary, refs, verified } = card.body;
  return (
    <View className="gap-1">
      <AppText className="text-sm text-foreground">
        <AppText className="font-t3-bold">{verb}</AppText> {summary}
      </AppText>
      {refs.length > 0 ? (
        <AppText className="text-xs text-foreground-secondary">{refs.join(" · ")}</AppText>
      ) : null}
      <AppText className={cn("text-2xs", verified ? "text-foreground" : "text-warning-foreground")}>
        {verified ? gt`Verified` : gt`Unverified`}
      </AppText>
    </View>
  );
}

function MediaDiff({ card }: { readonly card: Extract<FeedCard, { kind: "media-diff" }> }) {
  const { mode, uri, path, additions, deletions } = card.body;
  if (mode === "image" && uri) {
    return (
      <Image
        source={{ uri }}
        accessibilityLabel={card.title}
        className="h-40 w-full rounded-xl"
        resizeMode="cover"
      />
    );
  }
  return (
    <View className="gap-1">
      {path ? <AppText className="text-sm text-foreground">{path}</AppText> : null}
      <AppText className="text-sm text-foreground-secondary">
        <T>
          +<Var>{additions ?? 0}</Var> −<Var>{deletions ?? 0}</Var>
        </T>
      </AppText>
    </View>
  );
}

export interface FeedCardActions {
  readonly onApprove?: (requestId: string) => void;
  readonly onDecline?: (requestId: string) => void;
  readonly onOpenThread?: (threadId: string) => void;
}

function Body({ card, actions }: { readonly card: FeedCard; readonly actions: FeedCardActions }) {
  switch (card.kind) {
    case "metric":
      return <Metric card={card} />;
    case "list":
      return <List card={card} />;
    case "chart":
      return <Chart card={card} />;
    case "approval":
      return <Approval card={card} onApprove={actions.onApprove} onDecline={actions.onDecline} />;
    case "app":
      return <AppCard card={card} />;
    case "needs-you":
      return <NeedsYou card={card} onOpen={actions.onOpenThread} />;
    case "receipt":
      return <Receipt card={card} />;
    case "media-diff":
      return <MediaDiff card={card} />;
  }
}

/** A card condenses in from a soft zoom, so a new one reads as arriving, not popping. */
export function FeedCardView({
  card,
  actions = {},
}: {
  readonly card: FeedCard;
  readonly actions?: FeedCardActions;
}) {
  return (
    <Animated.View
      entering={ZoomIn.duration(220).withInitialValues({ transform: [{ scale: 0.94 }] })}
      exiting={FadeOut.duration(160)}
      className="gap-2 rounded-[20px] border border-border bg-card-alt p-4"
    >
      <Label>
        {card.app ? `${card.app} · ${formatCardKind(card.kind)}` : formatCardKind(card.kind)}
      </Label>
      <AppText className="font-t3-bold text-base text-foreground">{card.title}</AppText>
      <Body card={card} actions={actions} />
    </Animated.View>
  );
}

/** Receipts stay at the edge: one quiet line, never a full card. */
export function ReceiptEdge({ card }: { readonly card: Extract<FeedCard, { kind: "receipt" }> }) {
  const { verb, summary, verified } = card.body;
  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      className="flex-row items-center gap-2 px-4 py-1"
    >
      <View
        className={cn(
          "size-1.5 rounded-full",
          verified ? RECEIPT_DOT.verified : RECEIPT_DOT.unverified,
        )}
      />
      <AppText numberOfLines={1} className="flex-1 text-xs text-foreground-secondary">
        {verb} {summary}
      </AppText>
    </Animated.View>
  );
}

/** Boundary: raw JSON in, the right view out. Unknown and rejected cards render nothing here. */
export function RoutedFeedCard({
  raw,
  actions,
}: {
  readonly raw: unknown;
  readonly actions?: FeedCardActions;
}) {
  const routed = routeCard(raw);
  if (routed.route !== "native") return null;
  return routed.card.kind === "receipt" ? (
    <ReceiptEdge card={routed.card} />
  ) : (
    <FeedCardView card={routed.card} {...(actions && { actions })} />
  );
}
