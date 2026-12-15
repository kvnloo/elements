/* oxlint-disable t3code/no-untranslated-copy -- fork-owned OpenUI ephemeral-cards surface (PR #81); written before these staging rules landed, English-only until it graduates. */
import { memo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { z } from "zod/v4";
import { APP_BRANDS } from "@t3tools/z0-openui/app-connectors";
import { type AppCardTheme } from "@t3tools/z0-openui/app-card-themes";
import { type OcticonName } from "@t3tools/z0-openui/octicons";
import {
  checkCounts,
  checkTimeline,
  commitLaneX,
  formatSeconds,
} from "@t3tools/z0-openui/openui-app-cards";

import { MIN_TOUCH, readableInk } from "./appCardInk";
import { MONO, T, AppCard, BrandTile, Octicon, PillButton, useCardTheme } from "./appCardParts";
import type { pullRequestProps } from "./appCardProps";

const STATE = {
  open: { label: "Open", icon: "git-pull-request" },
  conflict: { label: "Open", icon: "git-pull-request" },
  ready: { label: "Open", icon: "git-pull-request" },
  merged: { label: "Merged", icon: "git-merge" },
  closed: { label: "Closed", icon: "git-pull-request-closed" },
} as const satisfies Record<string, { label: string; icon: OcticonName }>;
const STATUS_ICON = {
  pass: "check-circle-fill",
  fail: "x-circle-fill",
  running: "dot-fill",
  skip: "skip",
} as const satisfies Record<string, OcticonName>;
const ROW = 34;

function statusTone(theme: AppCardTheme, status: "pass" | "fail" | "running" | "skip") {
  return status === "pass"
    ? theme.success
    : status === "fail"
      ? theme.danger
      : status === "running"
        ? theme.warning
        : theme.muted;
}

function CommitGraph({
  theme,
  commits,
}: {
  theme: AppCardTheme;
  commits: NonNullable<z.infer<typeof pullRequestProps>["commits"]>;
}) {
  const laneColor = { base: theme.muted, head: theme.accent, side: theme.success } as const;
  const height = commits.length * ROW;
  const ys = commits.map((_, index) => index * ROW + ROW / 2);
  const lanes = commits.map((commit) => commit.lane);
  const baseLast = lanes.lastIndexOf("base");
  const paths: ReactNode[] = [];
  for (const lane of ["base", "head", "side"] as const) {
    const first = lanes.indexOf(lane);
    const last = lanes.lastIndexOf(lane);
    if (first < 0) continue;
    const x = commitLaneX(lane);
    paths.push(
      <Path
        key={`${lane}-line`}
        d={`M${x} ${ys[first]} V${ys[last]}`}
        stroke={laneColor[lane]}
        strokeOpacity={0.6}
        strokeWidth={2}
      />,
    );
    if (lane !== "base" && baseLast > last) {
      const y1 = ys[last]!;
      const y2 = ys[baseLast]!;
      const bx = commitLaneX("base");
      paths.push(
        <Path
          key={`${lane}-fork`}
          d={`M${x} ${y1} C${x} ${(y1 + y2) / 2} ${bx} ${(y1 + y2) / 2} ${bx} ${y2}`}
          stroke={laneColor[lane]}
          strokeOpacity={0.6}
          strokeWidth={2}
          fill="none"
        />,
      );
    }
  }
  return (
    <Svg
      width={56}
      height={height}
      style={{ position: "absolute", left: 0, top: 0 }}
      pointerEvents="none"
    >
      {paths}
      {commits.map((commit, index) => (
        <Circle
          key={commit.sha}
          cx={commitLaneX(commit.lane)}
          cy={ys[index]}
          r={4.5}
          fill={commit.conflict ? theme.warning : theme.surface}
          stroke={commit.conflict ? theme.warning : laneColor[commit.lane]}
          strokeWidth={2}
        />
      ))}
    </Svg>
  );
}

const CHECK_ROW = {
  minHeight: MIN_TOUCH,
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
  paddingHorizontal: 14,
  paddingVertical: 6,
} as const;

/** A check with a log expands on press; one without is a status line, not a dead button. */
function CheckRow({
  label,
  expandable,
  expanded,
  onToggle,
  children,
}: {
  label: string;
  expandable: boolean;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return expandable ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      onPress={onToggle}
      style={CHECK_ROW}
    >
      {children}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={label} style={CHECK_ROW}>
      {children}
    </View>
  );
}

/** GitHub's pull request in Primer: state label, commit graph, checks as a timeline, merge box line. */
export const PullRequestCard = memo(function PullRequestCard({
  props,
}: {
  props: z.infer<typeof pullRequestProps>;
}) {
  const brand = APP_BRANDS.github;
  const theme = useCardTheme("github");
  const state = STATE[props.state];
  const stateTone =
    props.state === "merged" ? theme.done : props.state === "closed" ? theme.danger : theme.success;
  const stateInk = readableInk(stateTone);
  const counts = checkCounts(props.checks);
  const timeline = checkTimeline(props.checks);
  const [open, setOpen] = useState<number | null>(() => {
    const failed = props.checks.findIndex((check) => check.status === "fail" && check.detail);
    return failed < 0 ? null : failed;
  });
  const commits = props.commits ?? [];
  const plural = props.conflicts === 1 ? "" : "s";
  const foot =
    props.state === "conflict"
      ? {
          icon: "alert",
          tone: theme.warning,
          title: `This branch has ${props.conflicts} conflict${plural} that must be resolved`,
          sub: `Conflicts with ${props.base}`,
        }
      : props.state === "ready"
        ? {
            icon: "check",
            tone: theme.success,
            title: "All checks have passed",
            sub: "No conflicts with the base branch",
          }
        : props.state === "merged"
          ? {
              icon: "git-merge",
              tone: theme.done,
              title: "Pull request successfully merged and closed",
              sub: `Merged into ${props.base}`,
            }
          : props.state === "closed"
            ? {
                icon: "git-pull-request-closed",
                tone: theme.danger,
                title: "Closed with unmerged commits",
                sub: `${props.head} was not merged`,
              }
            : counts.fail
              ? {
                  icon: "x-circle-fill",
                  tone: theme.danger,
                  title: "Some checks were not successful",
                  sub: `${counts.fail} failing, ${counts.pass} successful`,
                }
              : {
                  icon: "dot-fill",
                  tone: theme.warning,
                  title: "Some checks haven't completed yet",
                  sub: `${counts.running} in progress, ${counts.pass} successful`,
                };
  const chip = (label: string) => (
    <Text
      style={{
        fontFamily: MONO,
        fontSize: 11,
        color: theme.onContainer,
        backgroundColor: theme.container,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
        overflow: "hidden",
      }}
      numberOfLines={1}
    >
      {label}
    </Text>
  );
  return (
    <AppCard theme={theme} label={`Pull request ${props.number}, ${props.state}`}>
      <View style={{ flexDirection: "row", gap: 10, padding: 14, paddingBottom: 10 }}>
        <BrandTile brand={brand} />
        <View style={{ flex: 1, gap: 6 }}>
          <T theme={theme} weight="medium" size={15}>
            {props.title}
            <T theme={theme} size={15} color={theme.muted}>{` #${props.number}`}</T>
          </T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: stateTone,
              }}
            >
              <Octicon icon={state.icon} color={stateInk} size={14} />
              <T theme={theme} weight="medium" size={12} color={stateInk}>
                {state.label}
              </T>
            </View>
            {chip(props.head)}
            <T theme={theme} size={12} color={theme.muted}>
              →
            </T>
            {chip(props.base)}
          </View>
        </View>
      </View>
      {commits.length ? (
        <View style={{ borderTopWidth: 1, borderTopColor: theme.outline }}>
          {commits.map((commit) => (
            <View
              key={commit.sha}
              style={{
                height: ROW,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingLeft: 56,
                paddingRight: 14,
                backgroundColor: commit.conflict ? theme.warningSurface : undefined,
              }}
            >
              <T
                theme={theme}
                size={13}
                lines={1}
                color={commit.lane === "head" ? theme.onSurface : theme.muted}
                style={{ flex: 1 }}
              >
                {commit.title}
              </T>
              <Text style={{ fontFamily: MONO, fontSize: 11, color: theme.muted }}>
                {commit.sha.slice(0, 7)}
              </Text>
            </View>
          ))}
          <CommitGraph theme={theme} commits={commits} />
        </View>
      ) : null}
      {props.checks.length ? (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: theme.outline,
            backgroundColor: theme.surfaceAlt,
            paddingVertical: 6,
          }}
        >
          {props.checks.map((check, index) => {
            const tone = statusTone(theme, check.status);
            const span = timeline?.spans[index];
            return (
              <View key={`${check.name}\u0000${check.status}`}>
                <CheckRow
                  label={`${check.name}: ${check.status}`}
                  expandable={Boolean(check.detail)}
                  expanded={open === index}
                  onToggle={() => setOpen(open === index ? null : index)}
                >
                  <Octicon icon={STATUS_ICON[check.status]} color={tone} />
                  <T theme={theme} weight="medium" size={13} lines={1} style={{ width: 96 }}>
                    {check.name}
                  </T>
                  <View style={{ flex: 1, height: 6 }}>
                    {span ? (
                      <View
                        style={{
                          position: "absolute",
                          top: 0,
                          bottom: 0,
                          left: `${span.start * 100}%`,
                          width: `${Math.max(span.length * 100, 2)}%`,
                          borderRadius: 3,
                          backgroundColor: tone,
                        }}
                      />
                    ) : null}
                  </View>
                  <T
                    theme={theme}
                    size={12}
                    color={check.status === "fail" ? theme.danger : theme.muted}
                    style={{ width: 44, textAlign: "right" }}
                  >
                    {check.seconds !== undefined ? formatSeconds(check.seconds) : ""}
                  </T>
                </CheckRow>
                {check.detail && open === index ? (
                  <Text
                    style={{
                      fontFamily: MONO,
                      fontSize: 12,
                      marginHorizontal: 14,
                      marginBottom: 6,
                      padding: 8,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: theme.outline,
                      backgroundColor: theme.surface,
                      color: check.status === "fail" ? theme.danger : theme.muted,
                    }}
                  >
                    {check.detail}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 10,
          padding: 14,
          borderTopWidth: 1,
          borderTopColor: theme.outline,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            flexGrow: 1,
            flexShrink: 1,
            minWidth: 180,
          }}
        >
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: foot.tone,
            }}
          >
            <Octicon icon={foot.icon as OcticonName} color={readableInk(foot.tone)} />
          </View>
          <View style={{ flex: 1 }}>
            <T theme={theme} weight="medium" size={13}>
              {foot.title}
            </T>
            <T theme={theme} size={12} color={theme.muted}>
              {foot.sub}
            </T>
          </View>
        </View>
        <PillButton
          theme={theme}
          label="Open on GitHub"
          tone="outline"
          url="https://github.com/pulls"
        />
      </View>
    </AppCard>
  );
});
