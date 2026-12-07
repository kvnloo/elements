import {
  poolHttpQuotaProviders,
  poolHttpQuotaWindows,
  type HttpQuotaPoolSegment,
  type HttpQuotaSourceItem,
  type HttpQuotaWindowPool,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

type HttpQuotaViewMode = "combined" | "providers";

const STATUS_LABELS = {
  ready: msg("Ready"),
  throttled: msg("Throttled"),
  degraded: msg("Degraded"),
  cooling: msg("Cooling"),
  blocked: msg("Blocked"),
  auth_error: msg("Auth error"),
} as const;

type KnownStatus = keyof typeof STATUS_LABELS;

function statusColor(status: string | undefined, fallback: string): string {
  switch (status?.toLowerCase()) {
    case "degraded":
    case "throttled":
      return "#f59e0b";
    case "cooling":
    case "blocked":
    case "auth_error":
      return "#ef4444";
    default:
      return fallback;
  }
}

function isKnownStatus(status: string | undefined): status is KnownStatus {
  return status !== undefined && status in STATUS_LABELS;
}

function HttpQuotaWindowCard({
  pool,
  mode,
  now,
  wide,
}: {
  readonly pool: HttpQuotaWindowPool;
  readonly mode: HttpQuotaViewMode;
  readonly now: number;
  readonly wide: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedSegment: HttpQuotaPoolSegment | null =
    pool.segments.find((segment) => segment.id === selectedId) ?? null;

  const subtitle =
    pool.subtitle ??
    (pool.readyCount !== null && pool.totalCount !== null
      ? gt`${{ ready: pool.readyCount }}/${{ total: pool.totalCount }} ready`
      : null);

  const summary = (
    <View className="gap-1">
      <View className="flex-row items-center gap-2">
        {pool.accentColor ? (
          <View className="size-2.5 rounded-full" style={{ backgroundColor: pool.accentColor }} />
        ) : null}
        <Text numberOfLines={1} className="shrink text-sm font-t3-medium text-foreground">
          {pool.label}
        </Text>
      </View>
      <Text className="text-sm leading-(--text-3xl--line-height) text-foreground-muted">
        <T>
          <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
            <Var>{pool.remainingPercent}</Var>%
          </Text>{" "}
          left
        </T>
      </Text>
      {subtitle ? (
        <Text className="text-xs tabular-nums text-foreground-muted">{subtitle}</Text>
      ) : null}
      {pool.nextRefill ? (
        <Text className="text-xs tabular-nums text-foreground-muted">
          <T>
            ↻ +<Var>{pool.nextRefill.restoresPercent}</Var>% in{" "}
            <Var>{formatDuration(pool.nextRefill.at - now, m)}</Var>
          </T>
        </Text>
      ) : null}
    </View>
  );

  const bar = (
    <View className="flex-row gap-1">
      {pool.segments.map((segment, index) => {
        const fillColor = statusColor(segment.status, segment.accentColor);
        const isSelected = selectedSegment?.id === segment.id;
        const isUnavailable = segment.remainingPercent <= 0;
        return (
          <Pressable
            key={segment.id}
            accessibilityRole="button"
            accessibilityLabel={gt`${{ name: segment.label }}: ${{ remaining: segment.remainingPercent }}% left`}
            onPress={() =>
              setSelectedId((previous) => (previous === segment.id ? null : segment.id))
            }
            style={{ flex: segment.weight }}
            className={`relative min-w-0 overflow-hidden rounded-lg bg-subtle-strong ${
              wide ? "h-9" : "h-7"
            } ${isSelected ? "border border-foreground/60" : ""} ${
              isUnavailable && !isSelected ? "border border-dashed border-destructive/50" : ""
            }`}
          >
            {segment.remainingPercent > 0 ? (
              <View
                pointerEvents="none"
                className="absolute inset-y-0 left-0"
                style={{
                  width: `${segment.remainingPercent}%`,
                  backgroundColor: fillColor,
                  opacity: 0.35,
                }}
              />
            ) : null}
            {mode === "combined" ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 items-center justify-center px-1"
              >
                <Text
                  numberOfLines={1}
                  className="text-xs font-t3-medium tabular-nums text-foreground"
                >
                  {wide && pool.segments.length <= 5 ? segment.label : index + 1}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );

  const selectedDetail = selectedSegment ? (
    <View className="gap-1.5 rounded-xl bg-subtle/60 p-3">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <View
            className="size-2 rounded-full"
            style={{
              backgroundColor: statusColor(selectedSegment.status, selectedSegment.accentColor),
            }}
          />
          <Text numberOfLines={1} className="min-w-0 flex-1 text-sm font-t3-medium text-foreground">
            {selectedSegment.label}
          </Text>
        </View>
        <Text className="text-sm font-t3-medium tabular-nums text-foreground">
          {gt`${{ remaining: selectedSegment.remainingPercent }}% left`}
        </Text>
      </View>
      {selectedSegment.status ? (
        <Text className="text-xs text-foreground-muted">
          {isKnownStatus(selectedSegment.status)
            ? m(STATUS_LABELS[selectedSegment.status])
            : selectedSegment.status}
        </Text>
      ) : null}
      {selectedSegment.subtitle ? (
        <Text className="text-xs tabular-nums text-foreground-muted">
          {selectedSegment.subtitle}
        </Text>
      ) : null}
      {selectedSegment.detail ? (
        <Text className="text-xs text-foreground-muted">{selectedSegment.detail}</Text>
      ) : null}
      {selectedSegment.partitions && selectedSegment.partitions.length > 0 ? (
        <View className="mt-1 gap-1 border-t border-border-subtle pt-1.5">
          {selectedSegment.partitions.slice(0, 8).map((partition) => {
            const rem = Math.round(100 - Math.max(0, Math.min(100, partition.usedPercent)));
            return (
              <View key={partition.id} className="flex-row items-center gap-2">
                <View
                  className="size-1.5 rounded-full"
                  style={{
                    backgroundColor: statusColor(partition.status, selectedSegment.accentColor),
                  }}
                />
                <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground">
                  {partition.label}
                </Text>
                <Text className="text-xs tabular-nums text-foreground-muted">{rem}%</Text>
              </View>
            );
          })}
          {selectedSegment.partitions.length > 8 ? (
            <Text className="text-xs text-foreground-muted">
              {gt`+${{ count: selectedSegment.partitions.length - 8 }} more`}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  ) : null;

  const legend =
    mode === "combined" ? (
      <View>
        {pool.segments.map((segment, index) => (
          <Pressable
            key={segment.id}
            accessibilityRole="button"
            accessibilityLabel={gt`Segment ${{ index: index + 1 }}, ${{ name: segment.label }}, ${{ remaining: segment.remainingPercent }}% left`}
            onPress={() =>
              setSelectedId((previous) => (previous === segment.id ? null : segment.id))
            }
            className="min-h-[44px] flex-row items-center gap-2 active:opacity-60"
          >
            <View className="relative size-5 items-center justify-center overflow-hidden rounded-md bg-subtle-strong">
              <View
                pointerEvents="none"
                className="absolute inset-0"
                style={{ backgroundColor: segment.accentColor, opacity: 0.35 }}
              />
              <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                {index + 1}
              </Text>
            </View>
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
            >
              {segment.label}
            </Text>
            {segment.subtitle ? (
              <Text numberOfLines={1} className="text-xs tabular-nums text-foreground-muted">
                {segment.subtitle}
              </Text>
            ) : null}
            <Text className="text-sm font-t3-medium tabular-nums text-foreground">
              {segment.remainingPercent}%
            </Text>
          </Pressable>
        ))}
      </View>
    ) : null;

  if (wide) {
    return (
      <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
        <View className="flex-row items-center gap-6">
          <View className="w-44 gap-1">{summary}</View>
          <View className="min-w-0 flex-1 gap-2">
            {bar}
            {legend}
          </View>
        </View>
        {selectedDetail}
      </View>
    );
  }

  return (
    <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
      {summary}
      {bar}
      {selectedDetail}
      {legend}
    </View>
  );
}

export function HttpQuotaSourceSection({
  source,
  now,
  wide = false,
}: {
  readonly source: HttpQuotaSourceItem;
  readonly now: number;
  readonly wide?: boolean;
}) {
  const gt = useGT();
  const [mode, setMode] = useState<HttpQuotaViewMode>("combined");
  const accounts = source.quotaAccounts ?? [];
  const combinedPools = poolHttpQuotaWindows(accounts, now);
  const canToggleByProvider =
    combinedPools.some((pool) => pool.hasPartitions) || accounts.length > 1;
  const activeMode: HttpQuotaViewMode = canToggleByProvider ? mode : "combined";
  const displayedPools =
    activeMode === "providers" ? poolHttpQuotaProviders(accounts, now) : combinedPools;

  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between gap-2 px-1">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <SymbolView name="server.rack" size={16} tintColorClassName="accent-foreground" />
          <Text numberOfLines={1} className="shrink text-base font-t3-medium text-foreground">
            {source.label}
          </Text>
        </View>
        {canToggleByProvider ? (
          <View className="flex-row rounded-full bg-subtle-strong p-0.5">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: activeMode === "combined" }}
              accessibilityLabel={gt`All providers`}
              onPress={() => setMode("combined")}
              className={`min-h-[32px] justify-center rounded-full px-3 ${
                activeMode === "combined" ? "bg-grouped-card" : ""
              }`}
            >
              <Text
                className={`text-xs font-t3-medium ${
                  activeMode === "combined" ? "text-foreground" : "text-foreground-muted"
                }`}
              >
                <T>All providers</T>
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: activeMode === "providers" }}
              accessibilityLabel={gt`By provider`}
              onPress={() => setMode("providers")}
              className={`min-h-[32px] justify-center rounded-full px-3 ${
                activeMode === "providers" ? "bg-grouped-card" : ""
              }`}
            >
              <Text
                className={`text-xs font-t3-medium ${
                  activeMode === "providers" ? "text-foreground" : "text-foreground-muted"
                }`}
              >
                <T>By provider</T>
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      {displayedPools.map((pool) => (
        <HttpQuotaWindowCard key={pool.key} pool={pool} mode={activeMode} now={now} wide={wide} />
      ))}
    </View>
  );
}
