import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolGroup,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type ResetCreditChoice,
} from "@t3tools/shared/usageLimits";
import { T, Var, useGT, useMessages, plural, part } from "gt-react";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { AlertTriangleIcon, ExternalLinkIcon, InfoIcon, TicketIcon } from "lucide-react";
import {
  createContext,
  Fragment,
  type ReactNode,
  type RefObject,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ensureLocalApi } from "../../localApi";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
  sortProviderInstanceEntries,
} from "../../providerInstances";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { PaceIcon, ResetCreditDialog, barColor, usePaceMark, useResetCredit } from "./UsageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatDuration,
  formatResetsIn,
  resetCreditChoices,
} from "@t3tools/shared/usageLimitsCopy";

export function accountInitials(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase() || "?";
}

function accountHue(email: string): number {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

export function AccountChip({ email }: { readonly email: string }) {
  const hue = accountHue(email);
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Account ${{ initials: accountInitials(email) }}`}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-3xs leading-none font-semibold"
      style={{ backgroundColor: `oklch(0.85 0.08 ${hue})`, color: `oklch(0.35 0.1 ${hue})` }}
    >
      {accountInitials(email)}
    </span>
  );
}

type LimitPresentations = Parameters<typeof collectLimitAccounts>[0];

/** The model picker's initials for the instance that names this account. */
function pickerInitials(account: LimitAccount, presentations: LimitPresentations) {
  if (!account.namedBy) return undefined;
  const { environmentId, instanceId } = account.namedBy;
  const entries = sortProviderInstanceEntries(
    deriveProviderInstanceEntries(presentations.get(environmentId)?.serverConfig?.providers ?? []),
  );
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  return entry && resolveProviderInstanceInitials(entry, entries);
}

function AccountAvatar({
  account,
  badgeText,
  className,
}: {
  readonly account: LimitAccount;
  readonly badgeText: string | undefined;
  readonly className?: string;
}) {
  if (account.redeem) {
    return (
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={
          account.displayName ??
          providerClients.get(account.driver)?.label ??
          String(account.driver)
        }
        accentColor={account.accentColor}
        showBadge={Boolean(account.displayName)}
        badgeText={badgeText}
        indicatorBackground="var(--popover)"
        className={cn("size-5", className)}
        iconClassName="size-4 text-foreground/80"
      />
    );
  }
  return account.email ? <AccountChip email={account.email} /> : null;
}

function AccountName({
  account,
  className,
}: {
  readonly account: LimitAccount;
  readonly className?: string;
}) {
  if (account.displayName) return <span className={className}>{account.displayName}</span>;
  if (account.email) {
    return (
      <span className={cn("inline-flex min-w-0 items-center", className)}>
        <AccountChip email={account.email} />
      </span>
    );
  }
  return (
    <span className={className}>
      {providerClients.get(account.driver)?.label ?? String(account.driver)}
    </span>
  );
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground tabular-nums">{children}</dd>
    </div>
  );
}

function SegmentPopover({
  account,
  badgeText,
  groupLabel,
  window,
  reset,
  now,
  redeem,
  onRedeem,
}: {
  readonly account: LimitAccount;
  readonly badgeText: string | undefined;
  readonly groupLabel?: string | undefined;
  readonly window: LimitPoolMember["window"];
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly now: number;
  readonly redeem: ReturnType<typeof useResetCredit> | null;
  readonly onRedeem: (choice: ResetCreditChoice) => void;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const gt = useGT();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const resetsIn = formatResetsIn(window, now, m, "in");
  const where =
    account.environments.length > 0
      ? account.environments.map((environment) => environment.label).join(", ")
      : account.sourceLabel;
  const choices =
    redeem && account.redeem && account.limits.resetCredits?.availableCount
      ? resetCreditChoices(account.limits.resetCredits, account.redeem.input, now, true, m)
      : [];
  return (
    <div className="flex w-72 max-w-[calc(100vw-3rem)] flex-col gap-2.5 text-xs">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AccountAvatar account={account} badgeText={badgeText} />
          <span dir="auto" className="truncate">
            {account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver}
          </span>
        </span>
        {groupLabel ? <span className="text-muted-foreground">{groupLabel}</span> : null}
        {account.email ? (
          <RedactedSensitiveText
            value={account.email}
            ariaLabel={gt`Toggle account email visibility`}
            revealTooltip={gt`Click to reveal email`}
            hideTooltip={gt`Click to hide email`}
            className="w-fit"
          />
        ) : null}
      </div>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        {account.plan ? (
          <Row label={gt({ context: "subscription plan" })`Plan`}>{account.plan}</Row>
        ) : null}
        {where ? (
          <Row
            label={
              account.environments.length > 0
                ? gt`Signed in`
                : gt({ context: "signed in through a source" })`Via`
            }
          >
            {where}
          </Row>
        ) : null}
      </dl>
      <dl className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
        <Row
          label={
            showUsed
              ? gt({ context: "consumed usage" })`Used`
              : gt({ context: "remaining usage" })`Left`
          }
        >
          {displayed}%
        </Row>
        {window.resetsAt ? (
          <Row label={gt({ context: "when the usage window resets" })`Resets`}>
            {formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)}
            {resetsIn ? ` · ${resetsIn}` : ""}
          </Row>
        ) : null}
        {timeLeft !== null ? (
          <Row label={gt`Even pace`}>
            {showUsed
              ? gt`${{ elapsed: usageLimitDisplayPercent(timeLeft, true) }}% used by now`
              : gt`${{ timeLeft }}% left by now`}
          </Row>
        ) : null}
        {reset && reset.restoresPercent > 0 ? (
          <Row label={gt({ context: "a reset credit restores part of the pool" })`Restores`}>
            {gt`+${{ percent: reset.restoresPercent }}% of pool`}
          </Row>
        ) : null}
      </dl>
      {choices.length > 0 && redeem ? (
        <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5 text-muted-foreground">
          {choices.map((choice) => (
            <span key={choice.key} className="flex items-center gap-3">
              <span className="tabular-nums">{choice.summary}</span>
              {choice.availableCount > 0 ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={redeem.busyKey !== null || !redeem.canManageProviders}
                  className="ms-auto"
                  onClick={() => onRedeem(choice)}
                >
                  {redeem.busyKey === choice.key ? gt`Using…` : choice.actionLabel}
                </Button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every segment on the page shares one popover, so hovering or clicking another
 * segment moves it instead of opening a second one. The payload is the segment
 * it currently describes.
 */
type SegmentPayload = Omit<
  Parameters<typeof SegmentPopover>[0],
  "now" | "onRedeem" | "badgeText"
> & {
  readonly fromGroupedLegend?: boolean | undefined;
  readonly groupedScopeKey?: string | undefined;
};
const SegmentPopoverContext = createContext<ReturnType<
  typeof PopoverCreateHandle<SegmentPayload>
> | null>(null);

function groupedActiveAccounts(groups: readonly LimitPoolGroup[]): readonly LimitAccount[] {
  return (groups[0]?.columns ?? [])
    .filter((_, index) => groups.some((group) => Boolean(group.columns[index]?.window)))
    .map((column) => column.account);
}

function groupedScopeKey(groups: readonly LimitPoolGroup[]): string {
  return groupedActiveAccounts(groups)
    .map((account) => `${account.key}:${account.redeem ? 1 : 0}`)
    .join("\0");
}

function ActiveSegmentPopover({
  handle,
  actions,
  payload,
  pools,
  presentations,
  now,
}: {
  readonly handle: ReturnType<typeof PopoverCreateHandle<SegmentPayload>>;
  readonly actions: RefObject<PopoverPrimitive.Root.Actions | null>;
  readonly payload: SegmentPayload;
  readonly pools: readonly LimitPool[];
  readonly presentations: LimitPresentations;
  readonly now: number;
}) {
  const available = pools.some((pool) =>
    displayLimitWindows(pool).some((window) => {
      const groups = window.groups?.length ? window.groups : undefined;
      if (Boolean(groups) !== (payload.groupLabel !== undefined)) return false;
      if (groups) {
        if (groupedScopeKey(groups) !== payload.groupedScopeKey) return false;
        if (payload.fromGroupedLegend && groups.every((group) => group.columns.length <= 1)) {
          return false;
        }
        return groups.some(
          (group) =>
            group.label === payload.groupLabel &&
            group.members.some(
              (member) =>
                member.account.key === payload.account.key &&
                member.window.id === payload.window.id &&
                member.window.kind === payload.window.kind &&
                Boolean(member.account.redeem) === Boolean(payload.redeem),
            ),
        );
      }
      return window.members.some(
        (member) =>
          member.account.key === payload.account.key &&
          member.window.id === payload.window.id &&
          member.window.kind === payload.window.kind &&
          Boolean(member.account.redeem) === Boolean(payload.redeem),
      );
    }),
  );
  // The trigger is gone, so the popup has nothing to anchor to: an exit transition would
  // slide it to the viewport origin. Unmount it outright, which also clears Base UI's
  // active-trigger bookkeeping so the segment can open again when it comes back.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the popover handle and unmounts the Base UI popup before paint when its trigger is gone
  useLayoutEffect(() => {
    if (available) return;
    handle.close();
    actions.current?.unmount();
  }, [available, handle, actions]);
  return (
    <PopoverPopup side="top" sideOffset={6}>
      <SegmentPopover
        account={payload.account}
        groupLabel={payload.groupLabel}
        window={payload.window}
        reset={payload.reset}
        redeem={payload.redeem}
        badgeText={pickerInitials(payload.account, presentations)}
        now={now}
        onRedeem={(choice) => {
          handle.close();
          payload.redeem?.confirm(choice);
        }}
      />
    </PopoverPopup>
  );
}

function useSegmentAriaLabel({
  account,
  groupLabel,
  remaining,
  displayed,
  showUsed,
  resetsIn,
  timeLeft,
  credits,
}: {
  readonly account: LimitAccount;
  readonly groupLabel?: string | undefined;
  readonly remaining: number;
  readonly displayed: number;
  readonly showUsed: boolean;
  readonly resetsIn: string | null;
  readonly timeLeft: number | null;
  readonly credits: number;
}) {
  const gt = useGT();
  const accountLabel =
    account.displayName ?? (account.email ? accountInitials(account.email) : account.driver);
  const name = groupLabel ? `${groupLabel} · ${accountLabel}` : accountLabel;
  return [
    showUsed
      ? gt`${{ name }}: ${{ used: displayed }}% used`
      : gt`${{ name }}: ${{ remaining }}% left`,
    resetsIn,
    timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
    credits
      ? gt`${plural(
          { count: credits },
          {
            one: part`${{ count: credits }} reset credit banked`,
            other: part`${{ count: credits }} reset credits banked`,
          },
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function SegmentBadge({ index, color }: { readonly index: number; readonly color: string }) {
  const gt = useGT();
  return (
    <span className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-3xs leading-none font-semibold text-foreground/80 tabular-nums">
      <span
        aria-hidden
        className="absolute inset-0 rounded-sm opacity-35"
        style={{ backgroundColor: color }}
      />
      <span className="sr-only">{`${gt`Segment`} `}</span>
      <span className="relative">{index}</span>
    </span>
  );
}

function ResetCreditsMeta({
  refillIn,
  credits,
  srOnlyCredits = false,
  ticketClassName,
}: {
  readonly refillIn: string | null;
  readonly credits: number;
  readonly srOnlyCredits?: boolean;
  readonly ticketClassName?: string;
}) {
  const gt = useGT();
  return (
    <>
      {refillIn ?? ""}
      {credits ? (
        <>
          {refillIn ? (
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
          ) : null}
          <span
            aria-hidden
            className={cn("inline-flex items-center gap-0.5 font-semibold", ticketClassName)}
          >
            <TicketIcon className="size-3" aria-hidden />
            {credits}
          </span>
          {srOnlyCredits ? (
            <span className="sr-only">
              {gt`${plural(
                { count: credits },
                {
                  one: part`${{ count: credits }} reset credit banked`,
                  other: part`${{ count: credits }} reset credits banked`,
                },
              )}`}
            </span>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function SplitRow<T extends { readonly id: string }>({
  items,
  dividerClassName,
  className,
  renderItem,
}: {
  readonly items: readonly T[];
  readonly dividerClassName?: string;
  readonly className?: string;
  readonly renderItem: (item: T) => ReactNode;
}) {
  return (
    <div className={cn("flex items-stretch gap-2", className)}>
      {items.map((item, index) => (
        <Fragment key={item.id}>
          {index > 0 ? <div aria-hidden className={cn("w-px shrink-0", dividerClassName)} /> : null}
          {renderItem(item)}
        </Fragment>
      ))}
    </div>
  );
}

type ResetCreditHandle = ReturnType<typeof useResetCredit>;

/**
 * The confirm is a sibling of the popover, not a child: dialogs stack under
 * popovers, and the popover closes as the confirm opens.
 */
function WithResetCredit({
  account,
  statusClassName,
  children,
}: {
  readonly account: LimitAccount;
  readonly statusClassName: string;
  readonly children: (redeem: ResetCreditHandle | null) => ReactNode;
}) {
  return account.redeem ? (
    <RedeemableScope account={account} redeemAt={account.redeem} statusClassName={statusClassName}>
      {children}
    </RedeemableScope>
  ) : (
    children(null)
  );
}

function WithAccountResetCredits({
  accounts,
  index = 0,
  handles = new Map<string, ResetCreditHandle>(),
  children,
}: {
  readonly accounts: readonly LimitAccount[];
  readonly index?: number;
  readonly handles?: ReadonlyMap<string, ResetCreditHandle>;
  readonly children: (handles: ReadonlyMap<string, ResetCreditHandle>) => ReactNode;
}): ReactNode {
  const account = accounts[index];
  if (!account) return children(handles);
  return (
    <WithResetCredit key={account.key} account={account} statusClassName="px-0.5">
      {(redeem) => (
        <WithAccountResetCredits
          accounts={accounts}
          index={index + 1}
          handles={redeem ? new Map([...handles, [account.key, redeem]]) : handles}
        >
          {children}
        </WithAccountResetCredits>
      )}
    </WithResetCredit>
  );
}

function RedeemableScope({
  account,
  redeemAt,
  statusClassName,
  children,
}: {
  readonly account: LimitAccount;
  readonly redeemAt: NonNullable<LimitAccount["redeem"]>;
  readonly statusClassName: string;
  readonly children: (redeem: ResetCreditHandle) => ReactNode;
}) {
  const redeem = useResetCredit(redeemAt.environmentId);
  const gt = useGT();
  return (
    <>
      {children(redeem)}
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={!redeem.canManageProviders}
      />
      {/* The popover closed before the confirm, so progress and the outcome need a home outside it. */}
      {redeem.busyKey !== null || redeem.status ? (
        <span role="status" className={cn("text-xs text-muted-foreground", statusClassName)}>
          <AccountName account={account} className="font-medium text-foreground" />{" "}
          {redeem.busyKey !== null ? gt`Using reset credit…` : redeem.status}
        </span>
      ) : null}
    </>
  );
}

function SegmentTriggers({
  account,
  groupLabel,
  groupedScopeKey,
  window,
  reset,
  redeem,
  refillPercent,
  color,
  now,
  index,
  showAccountName,
  groupedMode,
}: SegmentPayload & {
  readonly refillPercent: number;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
  readonly groupedMode?: "single" | "multi" | undefined;
}) {
  const hideNarrowIndex = groupedMode === "single";
  const alwaysUseIndex = groupedMode === "multi";
  const renderLegendRow = groupedMode === undefined;
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const payload: SegmentPayload = { account, groupLabel, groupedScopeKey, window, reset, redeem };
  const remaining = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const timeLeft = paceRemainingPercent(window, now);
  const pacePercent = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  const [segmentRef, paceMark] = usePaceMark(pacePercent);
  const fullHeightMarker = !showAccountName && !alwaysUseIndex && pacePercent !== null;
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m);
  const refillIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const segmentLabel = useSegmentAriaLabel({
    account,
    groupLabel,
    remaining,
    displayed,
    showUsed,
    resetsIn,
    timeLeft,
    credits,
  });
  const showRefillHatch = remaining < 100 && Boolean(reset) && refillPercent > 0;
  const hatchWidth = Math.min(100 - remaining, refillPercent);
  // A bare 45° gradient repeats every 5√2px, so some stripes rasterize thinner; a whole-pixel tile doesn't.
  const hatchPattern = {
    backgroundImage: `repeating-linear-gradient(135deg, transparent 0 1px, ${color} 1px 2px, transparent 2px 50%)`,
    backgroundSize: "7px 7px",
  };
  return (
    <>
      <PopoverTrigger
        handle={popover}
        payload={payload}
        openOnHover
        render={
          <button
            ref={segmentRef}
            type="button"
            style={{ gridColumn: index, gridRow: 1 }}
            aria-label={segmentLabel}
            className={cn(
              "relative h-5 min-w-0 cursor-pointer rounded-md bg-muted text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[popup-open]:ring-1 data-[popup-open]:ring-inset data-[popup-open]:ring-border",
              alwaysUseIndex ? "@2xl/pool:h-6" : "@2xl/pool:h-8",
            )}
          />
        }
      >
        <div aria-hidden className="absolute inset-0 overflow-hidden rounded-md">
          <div
            aria-hidden
            className="absolute inset-y-0 left-0 overflow-hidden rounded-md"
            style={{ width: `${displayed}%` }}
          >
            <div className="absolute inset-0 opacity-35" style={{ backgroundColor: color }} />
            {showUsed && showRefillHatch && displayed > 0 ? (
              <div
                aria-hidden
                className="absolute inset-y-0 right-0 opacity-20"
                style={{
                  width: `${(hatchWidth / displayed) * 100}%`,
                  ...hatchPattern,
                }}
              />
            ) : null}
          </div>
          {!showUsed && showRefillHatch ? (
            <div
              aria-hidden
              className="absolute inset-y-0 right-0 opacity-20"
              style={{
                width: `${hatchWidth}%`,
                ...hatchPattern,
              }}
            />
          ) : null}
          {paceMark ? (
            <span
              className="absolute inset-y-0 flex w-1.5 -translate-x-1/2 flex-col justify-between"
              style={paceMark.tick}
            >
              {/* Keep the middle clear when the bar carries an account name or a segment number. */}
              <span
                className={cn(
                  "flex h-1 justify-center rounded-b-xs bg-background pb-px @2xl/pool:h-1.5 @2xl/pool:py-px",
                  fullHeightMarker && "@2xl/pool:h-full @2xl/pool:rounded-none @2xl/pool:py-0.5",
                )}
              >
                <span className="w-0.5 rounded-full bg-foreground" />
              </span>
              <span
                className={cn(
                  "flex h-1 justify-center rounded-t-xs bg-background pt-px @2xl/pool:h-1.5 @2xl/pool:py-px",
                  fullHeightMarker && "@2xl/pool:hidden",
                )}
              >
                <span className="w-0.5 rounded-full bg-foreground" />
              </span>
            </span>
          ) : null}
        </div>
        {hideNarrowIndex ? null : (
          <span
            aria-hidden
            className={cn(
              "absolute inset-0 flex items-center justify-center overflow-hidden rounded-md text-3xs leading-none font-semibold text-foreground/80 tabular-nums",
              alwaysUseIndex ? "@2xl/pool:text-xs" : "@2xl/pool:hidden",
            )}
          >
            {index}
          </span>
        )}
        {alwaysUseIndex ? null : (
          <div className="relative hidden h-full min-w-0 items-center gap-1.5 overflow-hidden rounded-md px-2 text-xs @2xl/pool:flex">
            {showAccountName ? (
              <AccountName
                account={account}
                className="min-w-0 truncate font-medium text-foreground"
              />
            ) : null}
            {/* A single-account bar repeats the headline percentage. */}
            {showAccountName ? (
              <span className="shrink-0 font-semibold text-foreground tabular-nums">
                {usageLimitDisplayPercent(remaining, showUsed)}%
              </span>
            ) : null}
            {resetsIn || credits ? (
              <span
                className={cn(
                  "flex items-center gap-1.5 overflow-hidden rounded-sm bg-background/85 px-1.5 py-0.5 text-2xs whitespace-nowrap text-foreground tabular-nums",
                  // The marker uses physical left even in RTL. Keep the badge in the opposite half.
                  fullHeightMarker
                    ? ["min-w-0 max-w-[calc(50%-0.5rem)]", pacePercent > 50 ? "mr-auto" : "ml-auto"]
                    : "ms-auto shrink-0",
                )}
              >
                <ResetCreditsMeta refillIn={refillIn} credits={credits} />
              </span>
            ) : null}
          </div>
        )}
      </PopoverTrigger>
      {renderLegendRow ? (
        <LegendRow payload={payload} color={color} now={now} index={index} />
      ) : null}
    </>
  );
}

function LegendRow({
  payload,
  color,
  now,
  index,
}: {
  readonly payload: SegmentPayload;
  readonly color: string;
  readonly now: number;
  readonly index: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const { account, window } = payload;
  const remaining = remainingPercent(window);
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m, "refill");
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  return (
    <PopoverTrigger
      handle={popover}
      payload={payload}
      style={{ gridColumn: "1 / -1", gridRow: index + 1 }}
      render={<Button variant="ghost" size="compact" />}
      className="min-w-0 @2xl/pool:hidden"
    >
      <SegmentBadge index={index} color={color} />
      <AccountName account={account} className="min-w-0 truncate font-medium text-foreground" />
      <span className="shrink-0 font-semibold text-foreground tabular-nums">
        {usageLimitDisplayPercent(remaining, showUsed)}%
      </span>
      <span className="ms-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
        <ResetCreditsMeta
          refillIn={resetsIn}
          credits={credits}
          srOnlyCredits
          ticketClassName="text-foreground"
        />
      </span>
    </PopoverTrigger>
  );
}

function GroupedLegendCell({
  account,
  groupLabel,
  groupedScopeKey,
  member,
  reset,
  redeem,
  now,
}: {
  readonly account: LimitAccount;
  readonly groupLabel: string;
  readonly groupedScopeKey: string;
  readonly member: LimitPoolMember;
  readonly reset: LimitPoolWindow["resets"][number] | undefined;
  readonly redeem: ResetCreditHandle | null;
  readonly now: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const popover = use(SegmentPopoverContext) ?? undefined;
  const m = useMessages();
  const remaining = remainingPercent(member.window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const credits = account.limits.resetCredits?.availableCount ?? 0;
  const cellLabel = useSegmentAriaLabel({
    account,
    groupLabel,
    remaining,
    displayed,
    showUsed,
    resetsIn: formatResetsIn(member.window, now, m),
    timeLeft: paceRemainingPercent(member.window, now),
    credits,
  });
  return (
    <PopoverTrigger
      handle={popover}
      payload={{
        account,
        groupLabel,
        groupedScopeKey,
        fromGroupedLegend: true,
        window: member.window,
        reset,
        redeem,
      }}
      render={<Button variant="ghost" size="compact" aria-label={cellLabel} />}
      className="min-w-0 flex-1 justify-between"
    >
      <span className="shrink-0 font-semibold text-foreground tabular-nums">{displayed}%</span>
      <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
        <ResetCreditsMeta
          refillIn={formatResetsIn(member.window, now, m, "refill")}
          credits={credits}
          ticketClassName="text-foreground"
        />
      </span>
    </PopoverTrigger>
  );
}

function PoolBar({
  pool,
  color,
  now,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  const restores = new Map(pool.resets.map((reset) => [reset.member, reset]));
  const gt = useGT();
  const renderColumns = (
    columns: LimitPoolWindow["columns"],
    options?: {
      readonly group: LimitPoolGroup;
      readonly groupedMode: "single" | "multi";
      readonly scopeKey: string;
      readonly redeemByAccount: ReadonlyMap<string, ResetCreditHandle>;
    },
  ) => {
    const group = options?.group;
    const groupedMode = options?.groupedMode;
    return (
      <div
        className={group ? "grid min-w-0 flex-1 gap-x-1" : "grid gap-x-1 gap-y-1"}
        style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
      >
        {columns.map((member, position) => {
          const key = group ? `${group.id}:${member.account.key}` : member.account.key;
          if (member.window) {
            const renderTriggers = (redeem: ResetCreditHandle | null) => (
              <SegmentTriggers
                account={member.account}
                groupLabel={group?.label}
                groupedScopeKey={options?.scopeKey}
                window={member.window}
                reset={restores.get(member)}
                redeem={redeem}
                refillPercent={member.refillPercent}
                color={normalizeProviderAccentColor(member.account.accentColor) ?? color}
                now={now}
                index={position + 1}
                showAccountName={!group && columns.length > 1}
                groupedMode={groupedMode}
              />
            );
            if (options) {
              return (
                <Fragment key={key}>
                  {renderTriggers(options.redeemByAccount.get(member.account.key) ?? null)}
                </Fragment>
              );
            }
            return (
              <WithResetCredit key={key} account={member.account} statusClassName="col-span-full">
                {renderTriggers}
              </WithResetCredit>
            );
          }
          if (group) {
            return (
              <div
                key={key}
                style={{ gridColumn: position + 1, gridRow: 1 }}
                className={cn(
                  "h-5 min-w-0 rounded-md bg-muted/40",
                  groupedMode === "single" ? "@2xl/pool:h-8" : "@2xl/pool:h-6",
                )}
              />
            );
          }
          if (pool.kind === "monthly" && member.account.limits.zeroSpendCap) {
            return (
              <div
                key={key}
                style={{ gridColumn: position + 1, gridRow: 1 }}
                className="flex h-5 min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-md border border-dashed border-border text-3xs whitespace-nowrap text-muted-foreground @2xl/pool:h-8 @2xl/pool:justify-start @2xl/pool:px-2 @2xl/pool:text-xs"
              >
                <AccountName
                  account={member.account}
                  className="hidden min-w-0 truncate @2xl/pool:inline-flex"
                />
                {gt`$0 cap`}
              </div>
            );
          }
          return null;
        })}
      </div>
    );
  };
  if (pool.groups && pool.groups.length > 0) {
    const groups = pool.groups;
    const singleAccount = groups.every((group) => group.columns.length <= 1);
    const accounts = groups[0]!.columns.map((column) => column.account);
    const activeAccounts = groupedActiveAccounts(groups);
    const scopeKey = groupedScopeKey(groups);
    const hasSingleCaption =
      singleAccount &&
      groups.some((group) => {
        const column = group.columns[0];
        return Boolean(
          column?.window &&
          (formatResetsIn(column.window, now, m, "refill") ||
            (column.account.limits.resetCredits?.availableCount ?? 0) > 0),
        );
      });
    return (
      <div className="@container/pool flex min-w-0 flex-col gap-1.5">
        <WithAccountResetCredits accounts={activeAccounts}>
          {(redeemByAccount) => (
            <>
              <SplitRow
                items={groups}
                renderItem={(group) => (
                  <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2 px-0.5">
                    <span className="truncate text-xs font-medium text-muted-foreground">
                      {group.label}
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-foreground tabular-nums">
                      {usageLimitDisplayPercent(group.remainingPercent, showUsed)}%
                    </span>
                  </div>
                )}
              />
              <SplitRow
                items={groups}
                dividerClassName="bg-border"
                renderItem={(group) =>
                  renderColumns(group.columns, {
                    group,
                    groupedMode: singleAccount ? "single" : "multi",
                    scopeKey,
                    redeemByAccount,
                  })
                }
              />
              {hasSingleCaption ? (
                <SplitRow
                  items={groups}
                  className="@2xl/pool:hidden"
                  renderItem={(group) => {
                    const column = group.columns[0];
                    return (
                      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 px-0.5 text-2xs text-muted-foreground tabular-nums">
                        <ResetCreditsMeta
                          refillIn={
                            column?.window ? formatResetsIn(column.window, now, m, "refill") : null
                          }
                          credits={column?.account.limits.resetCredits?.availableCount ?? 0}
                          ticketClassName="text-foreground"
                        />
                      </div>
                    );
                  }}
                />
              ) : null}
              {singleAccount ? null : (
                <div className="flex flex-col gap-1.5 pt-1">
                  {accounts.map((account, index) => {
                    if (groups.every((group) => !group.columns[index]?.window)) return null;
                    const accountColor = normalizeProviderAccentColor(account.accentColor) ?? color;
                    const redeem = redeemByAccount.get(account.key) ?? null;
                    return (
                      <div key={account.key} className="flex flex-col gap-0.5">
                        <div className="flex min-w-0 items-center gap-1.5 px-1">
                          <SegmentBadge index={index + 1} color={accountColor} />
                          <AccountName
                            account={account}
                            className="min-w-0 truncate text-xs font-medium text-foreground"
                          />
                        </div>
                        <SplitRow
                          items={groups}
                          dividerClassName="my-1 bg-border/60"
                          renderItem={(group) => {
                            const column = group.columns[index];
                            return column?.window ? (
                              <GroupedLegendCell
                                account={account}
                                groupLabel={group.label}
                                groupedScopeKey={scopeKey}
                                member={column}
                                reset={restores.get(column)}
                                redeem={redeem}
                                now={now}
                              />
                            ) : (
                              <span
                                aria-hidden
                                className="flex min-w-0 flex-1 items-center px-1.5 text-2xs text-muted-foreground"
                              >
                                -
                              </span>
                            );
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </WithAccountResetCredits>
      </div>
    );
  }
  return <div className="@container/pool min-w-0">{renderColumns(pool.columns)}</div>;
}

function PoolWindowCard({
  pool,
  color,
  now,
  label,
  description,
}: {
  readonly pool: LimitPoolWindow;
  readonly color: string;
  readonly now: number;
  readonly label?: string | null | undefined;
  readonly description?: string | undefined;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  return (
    <div className="grid items-center gap-x-6 gap-y-3 rounded-lg border border-border/60 p-4 md:grid-cols-[11rem_minmax(0,1fr)]">
      <div className="flex flex-col gap-1">
        {label !== null ? (
          <span className="text-sm font-medium text-foreground">{label ?? pool.label}</span>
        ) : null}
        <span className="flex items-baseline gap-2">
          <span className="text-3xl font-semibold text-foreground tabular-nums">
            {usageLimitDisplayPercent(pool.remainingPercent, showUsed)}%
          </span>
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <span>
              {showUsed ? (
                <T context="consumed usage percentage">used</T>
              ) : (
                <T context="remaining usage percentage">left</T>
              )}
            </span>
            {pool.pace ? <PaceIcon pace={pool.pace} /> : null}
          </span>
        </span>
        {nextRefill && pool.columns.length > 1 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            <T context="usage limit refill">
              <span className="font-medium text-foreground">
                ↻ +<Var>{nextRefill.restoresPercent}</Var>%
              </span>{" "}
              in <Var>{formatDuration(nextRefill.at - now, m)}</Var>
            </T>
          </span>
        ) : null}
      </div>
      <PoolBar pool={pool} color={color} now={now} />
      {description ? (
        <p className="text-xs text-muted-foreground md:col-span-2">{description}</p>
      ) : null}
    </div>
  );
}

type ExternalUsageLink = ReturnType<typeof collectExternalUsageLinks>[number];

function ExternalUsageMessage({ link }: { readonly link: ExternalUsageLink }) {
  return link.url === CHATGPT_USAGE_URL ? (
    <T>
      T3 Code cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a Codex
      CLI subscription login to see limits here.
    </T>
  ) : (
    (link.message ?? null)
  );
}

function ManageUsageButton({ link }: { readonly link: ExternalUsageLink }) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="xs"
      onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
    >
      {gt`Manage usage`}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </Button>
  );
}

/** A provider that already has limit bars keeps its external usage note behind an info button. */
function ExternalUsageInfo({ link }: { readonly link: ExternalUsageLink }) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={<Button size="icon-micro" variant="ghost-muted" aria-label={link.label} />}
      >
        <InfoIcon className="size-3.5" />
      </PopoverTrigger>
      <PopoverPopup
        side="bottom"
        align="start"
        width="md"
        padding="compact"
        aria-label={link.label}
      >
        <div className="flex flex-col items-start gap-1.5 text-xs">
          <p className="text-foreground">
            <ExternalUsageMessage link={link} />
          </p>
          <p className="break-words text-muted-foreground">{link.accounts.join(", ")}</p>
          <span className="-ms-2">
            <ManageUsageButton link={link} />
          </span>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function PoolSection({
  pool,
  now,
  links,
}: {
  readonly pool: LimitPool;
  readonly now: number;
  readonly links: readonly ExternalUsageLink[];
}) {
  const color = barColor(pool.driver);
  const label = providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const windows = displayLimitWindows(pool);
  const m = useMessages();
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center gap-1">
        <h2 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <ProviderInstanceIcon
            driverKind={pool.driver}
            displayName={label}
            indicatorBackground="var(--background)"
            className="size-5"
            iconClassName="size-4 text-foreground/80"
          />
          {label}
        </h2>
        {links.map((link) => (
          <ExternalUsageInfo key={`${link.driver}:${link.url}`} link={link} />
        ))}
      </div>
      {windows.map((window) => {
        const details =
          pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
        return (
          <PoolWindowCard
            key={`${window.kind}:${window.id}`}
            pool={window}
            color={color}
            now={now}
            label={details?.label}
            description={details?.description}
          />
        );
      })}
    </section>
  );
}

export function UsageLimitsPooled({
  presentations,
  now,
}: {
  readonly presentations: LimitPresentations;
  readonly now: number;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const gt = useGT();
  const m = useMessages();
  const [segmentPopover] = useState(() => PopoverCreateHandle<SegmentPayload>());
  const segmentPopoverActions = useRef<PopoverPrimitive.Root.Actions | null>(null);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const quotaSources = collectHttpQuotaSources(presentations);
  const notices = collectLimitNotices(presentations, m);
  const externalLinks = collectExternalUsageLinks(presentations, m);
  const unplacedLinks = externalLinks.filter(
    (link) => !pools.some((pool) => pool.driver === link.driver),
  );
  return (
    <div className="flex flex-col gap-8">
      {pools.length === 0 &&
      notices.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No provider on the selected environments reports subscription limits.</T>
        </p>
      ) : null}
      <SegmentPopoverContext value={segmentPopover}>
        {pools.map((pool) => (
          <Fragment key={pool.driver}>
            <PoolSection
              pool={pool}
              now={now}
              links={externalLinks.filter((link) => link.driver === pool.driver)}
            />
          </Fragment>
        ))}
      </SegmentPopoverContext>
      <Popover handle={segmentPopover} actionsRef={segmentPopoverActions}>
        {({ payload }) =>
          payload ? (
            <ActiveSegmentPopover
              handle={segmentPopover}
              actions={segmentPopoverActions}
              payload={payload}
              pools={pools}
              presentations={presentations}
              now={now}
            />
          ) : null
        }
      </Popover>
      {quotaSources.map((source) => (
        <section key={source.key} className="space-y-3 rounded-xl border p-4">
          <h2 className="text-sm font-medium">{source.label}</h2>
          {source.quotaAccounts?.map((account) => (
            <div key={account.id} className="space-y-1">
              <h3 className="text-sm font-medium">{account.label}</h3>
              {account.windows.map((window) => {
                const remaining = remainingPercent(window);
                const reset = formatResetsIn(window, now, m);
                return (
                  <div
                    key={window.id}
                    className="flex justify-between gap-3 text-sm text-muted-foreground"
                  >
                    <span>{window.label}</span>
                    <span>
                      {showUsed
                        ? gt`${{ used: usageLimitDisplayPercent(remaining, true) }}% used`
                        : gt`${{ remaining }}% left`}
                      {reset ? ` · ${reset}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
      {unplacedLinks.map((link) => (
        <section
          key={`${link.driver}:${link.url}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? (
              <OpenAI className="size-5 shrink-0" aria-hidden="true" />
            ) : null}
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-medium">{link.label}</h2>
              <p className="text-xs break-words text-muted-foreground">
                {link.accounts.join(", ")}
              </p>
              <p className="max-w-xl text-xs text-muted-foreground empty:hidden">
                <ExternalUsageMessage link={link} />
              </p>
            </div>
          </div>
          <ManageUsageButton link={link} />
        </section>
      ))}
      <LimitNotices notices={notices} />
    </div>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <AlertTriangleIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}
