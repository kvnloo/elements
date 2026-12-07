import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import {
  poolHttpQuotaProviders,
  poolHttpQuotaWindows,
  type HttpQuotaPoolSegment,
  type HttpQuotaSourceItem,
  type HttpQuotaWindowPool,
} from "@t3tools/shared/usageLimits";
import { formatDuration, formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { LayersIcon } from "lucide-react";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { createContext, type ReactNode, use, useRef, useState } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Button } from "../../components/ui/button";
import {
  Popover,
  PopoverCreateHandle,
  PopoverPopup,
  PopoverTrigger,
} from "../../components/ui/popover";

type HttpQuotaViewMode = "combined" | "providers";

interface HttpSegmentPopoverPayload {
  readonly pool: HttpQuotaWindowPool;
  readonly segment: HttpQuotaPoolSegment;
  readonly mode: HttpQuotaViewMode;
}

const HttpSegmentPopoverContext = createContext<ReturnType<
  typeof PopoverCreateHandle<HttpSegmentPopoverPayload>
> | null>(null);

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

function DetailRow({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 text-foreground tabular-nums">{children}</span>
    </div>
  );
}

function HttpSegmentPopoverContent({
  payload,
  now,
}: {
  readonly payload: HttpSegmentPopoverPayload;
  readonly now: number;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const { pool, segment, mode } = payload;
  const resetsIn = segment.resetsAt
    ? formatResetsIn(
        {
          id: segment.id,
          kind: pool.kind,
          label: segment.label,
          usedPercent: segment.usedPercent,
          resetsAt: segment.resetsAt,
        },
        now,
        m,
      )
    : null;
  const sharePercent =
    pool.totalWeight > 0 ? Math.round((segment.weight / pool.totalWeight) * 100) : 100;
  const statusText = isKnownStatus(segment.status)
    ? m(STATUS_LABELS[segment.status])
    : segment.status;

  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
        <span
          aria-hidden
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: statusColor(segment.status, segment.accentColor) }}
        />
        <span className="truncate">{segment.label}</span>
      </div>
      <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <DetailRow label={gt({ context: "remaining usage" })`Left`}>
          {segment.remainingPercent}%
        </DetailRow>
        {statusText ? (
          <DetailRow label={gt({ context: "model or provider availability status" })`Status`}>
            {statusText}
          </DetailRow>
        ) : null}
        {segment.subtitle ? (
          <DetailRow label={gt({ context: "pool model readiness summary" })`Models`}>
            {segment.subtitle}
          </DetailRow>
        ) : null}
        {mode === "combined" && pool.segments.length > 1 ? (
          <DetailRow label={gt({ context: "share of pooled bar width" })`Share`}>
            {gt`${{ sharePercent }}% (${{ weight: segment.weight }}/${{ total: pool.totalWeight }})`}
          </DetailRow>
        ) : null}
        {segment.detail ? (
          <DetailRow label={gt({ context: "endpoint latency or rate detail" })`Details`}>
            {segment.detail}
          </DetailRow>
        ) : null}
        {segment.resetsAt ? (
          <DetailRow label={gt({ context: "when the usage window resets" })`Resets`}>
            {formatUpcomingTimestamp(segment.resetsAt, timestampFormat, now, undefined, m)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </DetailRow>
        ) : null}
      </div>
      {segment.partitions && segment.partitions.length > 0 ? (
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto border-t border-border/60 pt-2">
          {segment.partitions.map((partition) => {
            const partRemaining = Math.round(
              100 - Math.max(0, Math.min(100, partition.usedPercent)),
            );
            const dotColor = statusColor(partition.status, segment.accentColor);
            return (
              <div key={partition.id} className="flex items-center gap-2 text-2xs">
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: dotColor }}
                />
                <span className="min-w-0 flex-1 truncate text-foreground">{partition.label}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {partRemaining}%
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function HttpQuotaBar({
  pool,
  mode,
  now,
}: {
  readonly pool: HttpQuotaWindowPool;
  readonly mode: HttpQuotaViewMode;
  readonly now: number;
}) {
  const popover = use(HttpSegmentPopoverContext) ?? undefined;
  const gt = useGT();
  const m = useMessages();
  const showInlineLabels = mode === "combined" || pool.segments.length <= 4;
  const showLegendRows = mode === "combined";
  const gridTemplateColumns = pool.segments.map((segment) => `${segment.weight}fr`).join(" ");
  const troubledPartitions =
    mode === "providers" ? pool.segments.filter((segment) => segment.usedPercent > 0) : [];

  return (
    <div className="@container/pool min-w-0">
      <div className="grid gap-x-1 gap-y-1" style={{ gridTemplateColumns }}>
        {pool.segments.map((segment, index) => {
          const position = index + 1;
          const share = pool.totalWeight > 0 ? segment.weight / pool.totalWeight : 1;
          const fillColor = statusColor(segment.status, segment.accentColor);
          const isUnavailable = segment.remainingPercent <= 0;
          const resetsIn = segment.resetsAt
            ? formatResetsIn(
                {
                  id: segment.id,
                  kind: pool.kind,
                  label: segment.label,
                  usedPercent: segment.usedPercent,
                  resetsAt: segment.resetsAt,
                },
                now,
                m,
                "refill",
              )
            : null;
          const ariaLabel = [
            gt`${{ name: segment.label }}: ${{ remaining: segment.remainingPercent }}% left`,
            segment.subtitle ?? segment.detail ?? null,
            resetsIn,
          ]
            .filter(Boolean)
            .join(", ");
          const payload: HttpSegmentPopoverPayload = { pool, segment, mode };
          const fitsFullInline = showInlineLabels && (share >= 0.14 || pool.segments.length <= 4);

          return (
            <PopoverTrigger
              key={segment.id}
              handle={popover}
              payload={payload}
              openOnHover
              render={
                <button
                  type="button"
                  style={{ gridColumn: position, gridRow: 1 }}
                  aria-label={ariaLabel}
                  className={cn(
                    "relative h-5 min-w-0 cursor-pointer rounded-md bg-muted text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[popup-open]:ring-1 data-[popup-open]:ring-inset data-[popup-open]:ring-border @2xl/pool:h-8",
                    isUnavailable && "border border-dashed border-destructive/50 bg-destructive/5",
                  )}
                />
              }
            >
              <div aria-hidden className="absolute inset-0 overflow-hidden rounded-md">
                {segment.remainingPercent > 0 ? (
                  <div
                    aria-hidden
                    className="absolute inset-y-0 left-0 rounded-md opacity-35"
                    style={{
                      width: `${segment.remainingPercent}%`,
                      backgroundColor: fillColor,
                    }}
                  />
                ) : null}
              </div>
              {showLegendRows ? (
                <span
                  aria-hidden
                  className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-md text-3xs leading-none font-semibold text-foreground/80 tabular-nums @2xl/pool:hidden"
                >
                  {position}
                </span>
              ) : null}
              {fitsFullInline ? (
                <div className="relative hidden h-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md px-2 text-xs @2xl/pool:flex">
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {segment.label}
                  </span>
                  {pool.segments.length > 1 ? (
                    <span className="shrink-0 font-semibold text-foreground tabular-nums">
                      {segment.remainingPercent}%
                    </span>
                  ) : null}
                  {mode === "combined" && segment.partitions && share >= 0.2 ? (
                    <span className="ms-auto shrink-0 rounded-sm bg-background/80 px-1.5 py-0.5 text-2xs whitespace-nowrap text-muted-foreground tabular-nums">
                      {segment.partitions.length}
                    </span>
                  ) : null}
                </div>
              ) : showInlineLabels ? (
                <div className="relative hidden h-full min-w-0 items-center justify-center overflow-hidden rounded-md px-1 text-2xs font-semibold text-foreground/85 tabular-nums @2xl/pool:flex">
                  {segment.remainingPercent}%
                </div>
              ) : null}
            </PopoverTrigger>
          );
        })}

        {showLegendRows
          ? pool.segments.map((segment, index) => {
              const position = index + 1;
              const payload: HttpSegmentPopoverPayload = { pool, segment, mode };
              const resetsIn = segment.resetsAt
                ? formatResetsIn(
                    {
                      id: segment.id,
                      kind: pool.kind,
                      label: segment.label,
                      usedPercent: segment.usedPercent,
                      resetsAt: segment.resetsAt,
                    },
                    now,
                    m,
                    "refill",
                  )
                : null;
              return (
                <PopoverTrigger
                  key={`${segment.id}:legend`}
                  handle={popover}
                  payload={payload}
                  style={{ gridColumn: "1 / -1", gridRow: position + 1 }}
                  render={<Button variant="ghost" size="compact" />}
                  className="min-w-0 @2xl/pool:hidden"
                >
                  <span className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-3xs leading-none font-semibold text-foreground/80 tabular-nums">
                    <span
                      aria-hidden
                      className="absolute inset-0 rounded-sm opacity-35"
                      style={{ backgroundColor: segment.accentColor }}
                    />
                    <span className="sr-only">{`${gt`Segment`} `}</span>
                    <span className="relative">{position}</span>
                  </span>
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {segment.label}
                  </span>
                  <span className="shrink-0 font-semibold text-foreground tabular-nums">
                    {segment.remainingPercent}%
                  </span>
                  <span className="ms-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
                    {segment.subtitle ?? resetsIn ?? ""}
                  </span>
                </PopoverTrigger>
              );
            })
          : null}
      </div>

      {troubledPartitions.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {troubledPartitions.slice(0, 6).map((segment) => {
            const payload: HttpSegmentPopoverPayload = { pool, segment, mode };
            const dotColor = statusColor(segment.status, segment.accentColor);
            return (
              <PopoverTrigger
                key={`${segment.id}:pill`}
                handle={popover}
                payload={payload}
                openOnHover
                render={
                  <button
                    type="button"
                    className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 px-2 py-0.5 text-2xs text-muted-foreground hover:text-foreground"
                  />
                }
              >
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: dotColor }}
                />
                <span className="truncate">{segment.label}</span>
                <span className="shrink-0 tabular-nums">{segment.remainingPercent}%</span>
              </PopoverTrigger>
            );
          })}
          {troubledPartitions.length > 6 ? (
            <span className="inline-flex items-center px-1 text-2xs text-muted-foreground tabular-nums">
              {gt`+${{ count: troubledPartitions.length - 6 }} more`}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function HttpQuotaWindowCard({
  pool,
  mode,
  now,
}: {
  readonly pool: HttpQuotaWindowPool;
  readonly mode: HttpQuotaViewMode;
  readonly now: number;
}) {
  const m = useMessages();
  const gt = useGT();
  const subtitle =
    pool.subtitle ??
    (pool.readyCount !== null && pool.totalCount !== null
      ? gt`${{ ready: pool.readyCount }}/${{ total: pool.totalCount }} ready`
      : null);

  return (
    <div className="grid items-center gap-x-6 gap-y-3 rounded-lg border border-border/60 p-4 md:grid-cols-[11rem_minmax(0,1fr)]">
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          {pool.accentColor ? (
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: pool.accentColor }}
            />
          ) : null}
          <span className="truncate">{pool.label}</span>
        </span>
        <span className="flex items-baseline gap-2">
          <span className="text-3xl font-semibold text-foreground tabular-nums">
            {pool.remainingPercent}%
          </span>
          <span className="text-sm text-muted-foreground">
            <T context="remaining usage percentage">left</T>
          </span>
        </span>
        {subtitle ? (
          <span className="text-xs text-muted-foreground tabular-nums">{subtitle}</span>
        ) : null}
        {pool.nextRefill ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            <T context="usage limit refill">
              <span className="font-medium text-foreground">
                ↻ +<Var>{pool.nextRefill.restoresPercent}</Var>%
              </span>{" "}
              in <Var>{formatDuration(pool.nextRefill.at - now, m)}</Var>
            </T>
          </span>
        ) : null}
      </div>
      <HttpQuotaBar pool={pool} mode={mode} now={now} />
    </div>
  );
}

export function HttpQuotaSourceSection({
  source,
  now,
}: {
  readonly source: HttpQuotaSourceItem;
  readonly now: number;
}) {
  const gt = useGT();
  const [mode, setMode] = useState<HttpQuotaViewMode>("combined");
  const [segmentPopover] = useState(() => PopoverCreateHandle<HttpSegmentPopoverPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);

  const accounts = source.quotaAccounts ?? [];
  const combinedPools = poolHttpQuotaWindows(accounts, now);
  const canToggleByProvider =
    combinedPools.some((pool) => pool.hasPartitions) || accounts.length > 1;
  const activeMode: HttpQuotaViewMode = canToggleByProvider ? mode : "combined";
  const displayedPools =
    activeMode === "providers" ? poolHttpQuotaProviders(accounts, now) : combinedPools;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <LayersIcon className="size-4 text-foreground/80" aria-hidden="true" />
          <span>{source.label}</span>
        </h2>
        {canToggleByProvider ? (
          <div
            role="group"
            aria-label={gt`Quota card view`}
            className="inline-flex items-center rounded-md border border-border/60 bg-muted/40 p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={activeMode === "combined"}
              onClick={() => setMode("combined")}
              className={cn(
                "cursor-pointer rounded-sm px-2 py-0.5 font-medium transition-colors",
                activeMode === "combined"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <T>All providers</T>
            </button>
            <button
              type="button"
              aria-pressed={activeMode === "providers"}
              onClick={() => setMode("providers")}
              className={cn(
                "cursor-pointer rounded-sm px-2 py-0.5 font-medium transition-colors",
                activeMode === "providers"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <T>By provider</T>
            </button>
          </div>
        ) : null}
      </div>

      <HttpSegmentPopoverContext value={segmentPopover}>
        {displayedPools.map((pool) => (
          <HttpQuotaWindowCard key={pool.key} pool={pool} mode={activeMode} now={now} />
        ))}
      </HttpSegmentPopoverContext>

      <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
        {({ payload }) =>
          payload ? (
            <PopoverPopup side="top" align="center" sideOffset={8}>
              <HttpSegmentPopoverContent payload={payload} now={now} />
            </PopoverPopup>
          ) : null
        }
      </Popover>
    </section>
  );
}
