import { useNavigation } from "@react-navigation/native";
import {
  describeHermesJobStatus,
  describeHermesJobSummary,
  formatHermesRunDuration,
  formatHermesTimestamp,
  HERMES_NEW_TASK_TEMPLATE,
  type HermesCronStatusTone,
} from "@t3tools/client-runtime/state/hermes-cron";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { HermesCronJob, HermesCronJobId, HermesCronRun } from "@t3tools/contracts/hermesCron";
import { LegendList, type LegendListRenderItemProps } from "@legendapp/list/react-native";
import { HeaderHeightContext } from "@react-navigation/elements";
// Deep imports: the package barrel evaluates all ~6,000 icon modules at launch.
import IconBell from "@tabler/icons-react-native/IconBell";
import IconBellOff from "@tabler/icons-react-native/IconBellOff";
import IconChevronRight from "@tabler/icons-react-native/IconChevronRight";
import IconPlayerPause from "@tabler/icons-react-native/IconPlayerPause";
import IconPlayerPlay from "@tabler/icons-react-native/IconPlayerPlay";
import IconPlus from "@tabler/icons-react-native/IconPlus";
import IconRefresh from "@tabler/icons-react-native/IconRefresh";
import { useCallback, useContext, useState } from "react";
import { Alert, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useHermesCron } from "../../state/hermesCron";
import { type HermesEnvironmentOption, useHermesEnvironmentOptions } from "./hermesEnvironments";
import { HermesSkillsTab } from "./HermesSkillsTab";
import { HermesNativeMemorySection } from "./HermesNativeMemorySection";
import { HermesRunDelivery } from "./HermesRunDelivery";

type HermesTab = "tasks" | "memory" | "skills";

const TAB_LABELS: Record<HermesTab, string> = {
  tasks: "Tasks",
  memory: "Memory",
  skills: "Skills",
};

export function HermesRouteScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  // iOS lays screens out under the native header, which would cover the pinned chips and tabs.
  const headerHeight = useContext(HeaderHeightContext) ?? insets.top + 44;
  const environments = useHermesEnvironmentOptions();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [tab, setTab] = useState<HermesTab>("tasks");
  const environmentId =
    selectedEnvironmentId !== null &&
    environments.some((environment) => environment.environmentId === selectedEnvironmentId)
      ? selectedEnvironmentId
      : (environments[0]?.environmentId ?? null);

  return (
    <View
      collapsable={false}
      className="flex-1 bg-sheet"
      style={Platform.OS === "ios" ? { paddingTop: headerHeight } : undefined}
    >
      {Platform.OS === "android" ? (
        <>
          <NativeStackScreenOptions options={{ headerShown: false }} />
          <AppBar embedded title="Hermes" onBack={() => navigation.goBack()} />
        </>
      ) : null}
      {environmentId === null ? (
        <CenteredState
          title="Hermes is not available"
          description="Connect an environment with a Hermes provider instance to use Tasks, Memory, and Skills."
        />
      ) : (
        <View className="flex-1">
          <HermesHeader
            environments={environments}
            selectedEnvironmentId={environmentId}
            onSelectEnvironment={setSelectedEnvironmentId}
            tab={tab}
            onSelectTab={setTab}
          />
          <View className="flex-1" key={`${environmentId}:${tab}`}>
            {tab === "tasks" ? (
              <HermesTasksScreen environmentId={environmentId} />
            ) : tab === "memory" ? (
              <HermesMemoryScreen environmentId={environmentId} />
            ) : (
              <HermesSkillsTab environmentId={environmentId} />
            )}
          </View>
        </View>
      )}
    </View>
  );
}

function HermesHeader(props: {
  readonly environments: ReadonlyArray<HermesEnvironmentOption>;
  readonly selectedEnvironmentId: EnvironmentId;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
  readonly tab: HermesTab;
  readonly onSelectTab: (tab: HermesTab) => void;
}) {
  return (
    <View className="gap-3 border-b border-border px-5 pb-3 pt-3">
      {props.environments.length > 1 ? (
        <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup">
          {props.environments.map((environment) => (
            <ChipButton
              key={environment.environmentId}
              label={environment.label}
              selected={environment.environmentId === props.selectedEnvironmentId}
              onPress={() => props.onSelectEnvironment(environment.environmentId)}
            />
          ))}
        </View>
      ) : null}

      <View className="flex-row rounded-full bg-subtle p-1">
        {(["tasks", "memory", "skills"] as const).map((item) => {
          const selected = props.tab === item;
          return (
            <Pressable
              key={item}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => props.onSelectTab(item)}
              className={
                selected
                  ? "h-11 flex-1 items-center justify-center rounded-full bg-card"
                  : "h-11 flex-1 items-center justify-center rounded-full"
              }
            >
              <Text
                className={
                  selected
                    ? "text-sm font-t3-semibold text-foreground"
                    : "text-sm text-foreground-muted"
                }
              >
                {TAB_LABELS[item]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function HermesTasksScreen({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const insets = useSafeAreaInsets();
  const iconColor = useUniwindTheme()["--color-icon"];
  const cron = useHermesCron(environmentId);
  const [expandedJobIds, setExpandedJobIds] = useState<ReadonlySet<HermesCronJobId>>(
    () => new Set(),
  );

  const toggleExpanded = useCallback((jobId: HermesCronJobId) => {
    setExpandedJobIds((current) => {
      const next = new Set(current);
      if (next.has(jobId)) next.delete(jobId);
      else next.add(jobId);
      return next;
    });
  }, []);

  const runMutation = useCallback(async (label: string, mutation: () => Promise<boolean>) => {
    if (await mutation()) return;
    Alert.alert(`${label} failed`, "The environment did not accept that change. Try again.");
  }, []);

  const renderItem = useCallback(
    ({ item }: LegendListRenderItemProps<HermesCronJob>) => (
      <TaskRow
        environmentId={environmentId}
        job={item}
        expanded={expandedJobIds.has(item.id)}
        pending={cron.pendingJobIds.has(item.id)}
        onToggleExpanded={() => toggleExpanded(item.id)}
        onSetEnabled={(enabled) =>
          runMutation(enabled ? "Resume" : "Pause", () => cron.setEnabled(item.id, enabled))
        }
        onSetMuted={(muted) =>
          runMutation(muted ? "Mute" : "Unmute", () => cron.setMuted(item.id, muted))
        }
      />
    ),
    [cron, environmentId, expandedJobIds, runMutation, toggleExpanded],
  );

  const empty =
    cron.error !== null ? (
      <CenteredState
        title="Hermes tasks are unavailable"
        description={cron.error}
        actionLabel="Try again"
        onAction={cron.refresh}
      />
    ) : cron.isPending ? (
      <CenteredState title="Loading tasks" description="Reading Hermes's scheduled work…" />
    ) : cron.emptyState !== null ? (
      <CenteredState title={cron.emptyState.title} description={cron.emptyState.description} />
    ) : null;

  return (
    // oxlint-disable-next-line t3code/require-registered-list-scroll -- Hermes pins its tabs above this list under a solid header (SettingsHermes), so there is no header scroll edge to register with.
    <LegendList
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        paddingBottom: Math.max(insets.bottom, 18) + 18,
        paddingHorizontal: 16,
        paddingTop: 12,
      }}
      data={cron.jobs}
      estimatedItemSize={124}
      // Rows read expansion and pending state through renderItem, but LegendList only
      // re-renders mounted rows when data or extraData changes.
      extraData={renderItem}
      keyExtractor={(job) => job.id}
      ListEmptyComponent={empty}
      ListHeaderComponent={
        cron.view.snapshot?.runHistoryAvailable === false ? (
          <NoticeText text="Run history is unavailable, so only the latest outcome is shown." />
        ) : null
      }
      ListFooterComponent={
        <View className="mt-2 gap-2 border-t border-border py-4">
          <ActionButton
            label="New task…"
            icon={<IconPlus size={18} color={String(iconColor)} />}
            onPress={() => {
              copyTextWithHaptic(HERMES_NEW_TASK_TEMPLATE, { target: "new task template" });
              Alert.alert(
                "Template copied",
                "Open a Hermes chat and paste it into the composer to describe the schedule you want.",
              );
            }}
          />
          <Text className="px-1 text-sm text-foreground-muted">
            Tasks are written by Hermes itself. Describe the schedule you want in chat.
          </Text>
        </View>
      }
      renderItem={renderItem}
      showsVerticalScrollIndicator={false}
    />
  );
}

function TaskRow(props: {
  readonly environmentId: EnvironmentId;
  readonly job: HermesCronJob;
  readonly expanded: boolean;
  readonly pending: boolean;
  readonly onToggleExpanded: () => void;
  readonly onSetEnabled: (enabled: boolean) => void;
  readonly onSetMuted: (muted: boolean) => void;
}) {
  const iconColor = useUniwindTheme()["--color-icon"];
  const mutedColor = useUniwindTheme()["--color-icon-muted"];
  const status = describeHermesJobStatus(props.job);
  return (
    <View className="mb-3 overflow-hidden rounded-[20px] border border-border bg-card">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: props.expanded }}
        onPress={props.onToggleExpanded}
        className="min-h-16 flex-row items-center gap-3 px-4 py-3"
      >
        {/* Rotate a wrapper: react-native-svg applies a root `style.transform` to the drawing
            around its origin, which moves the chevron out of its box on iOS. */}
        <View className={props.expanded ? "rotate-90" : undefined}>
          <IconChevronRight color={String(mutedColor)} size={18} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-base font-t3-semibold text-foreground" numberOfLines={1}>
            {props.job.name}
          </Text>
          <Text className="text-sm text-foreground-muted" numberOfLines={2}>
            {describeHermesJobSummary(props.job)}
          </Text>
        </View>
        <StatusChip tone={status.tone} label={status.label} />
      </Pressable>

      <View className="flex-row border-t border-border-subtle px-2 py-1">
        <CompactAction
          disabled={props.pending}
          label={props.job.enabled ? "Pause" : "Resume"}
          icon={
            props.job.enabled ? (
              <IconPlayerPause size={18} color={String(iconColor)} />
            ) : (
              <IconPlayerPlay size={18} color={String(iconColor)} />
            )
          }
          onPress={() => props.onSetEnabled(!props.job.enabled)}
        />
        <CompactAction
          disabled={props.pending}
          label={props.job.muted ? "Unmute" : "Mute"}
          icon={
            props.job.muted ? (
              <IconBellOff size={18} color={String(iconColor)} />
            ) : (
              <IconBell size={18} color={String(iconColor)} />
            )
          }
          onPress={() => props.onSetMuted(!props.job.muted)}
        />
      </View>

      {props.expanded ? (
        <View className="gap-2 border-t border-border-subtle px-4 py-3">
          {props.job.deliver.length > 0 ? (
            <Text className="text-sm text-foreground-muted">
              Delivers to {props.job.deliver.join(", ")}
            </Text>
          ) : null}
          {props.job.lastError === null ? null : (
            <Text className="font-mono text-xs text-destructive">{props.job.lastError}</Text>
          )}
          {props.job.runs.length === 0 ? (
            <Text className="text-sm text-foreground-muted">No recorded runs yet.</Text>
          ) : (
            props.job.runs.map((run) => (
              <RunRow key={run.id} environmentId={props.environmentId} run={run} />
            ))
          )}
        </View>
      ) : null}
    </View>
  );
}

function RunRow({
  environmentId,
  run,
}: {
  readonly environmentId: EnvironmentId;
  readonly run: HermesCronRun;
}) {
  const when = formatHermesTimestamp(run.finishedAt ?? run.startedAt ?? run.claimedAt);
  const duration = formatHermesRunDuration(run.durationMs);
  return (
    <View className="gap-1 border-t border-border-subtle pt-2">
      <View className="flex-row flex-wrap items-center gap-x-2">
        <Text
          className={
            run.status === "failed"
              ? "text-sm font-t3-semibold text-destructive"
              : "text-sm font-t3-semibold text-foreground-muted"
          }
        >
          {run.status}
        </Text>
        {when === null ? null : <Text className="text-xs text-foreground-muted">{when}</Text>}
        {duration === null ? null : (
          <Text className="text-xs text-foreground-muted">· {duration}</Text>
        )}
      </View>
      {run.error === null ? null : (
        <Text className="font-mono text-xs text-destructive" numberOfLines={4}>
          {run.error}
        </Text>
      )}
      <HermesRunDelivery environmentId={environmentId} run={run} />
    </View>
  );
}

function StatusChip(props: { readonly tone: HermesCronStatusTone; readonly label: string }) {
  const className: Record<HermesCronStatusTone, string> = {
    ok: "bg-emerald-500/10 text-emerald-500",
    failed: "bg-destructive/10 text-destructive",
    paused: "bg-amber-500/10 text-amber-500",
    idle: "bg-subtle text-foreground-muted",
  };
  return (
    <View className={`rounded-full px-2.5 py-1 ${className[props.tone]}`}>
      <Text className={`text-xs font-t3-semibold ${className[props.tone]}`}>{props.label}</Text>
    </View>
  );
}

function HermesMemoryScreen({ environmentId }: { readonly environmentId: EnvironmentId }) {
  return (
    <ScreenScrollView>
      <HermesNativeMemorySection environmentId={environmentId} />
    </ScreenScrollView>
  );
}

function ChipButton(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      className={
        props.selected
          ? "min-h-[44px] justify-center rounded-full bg-subtle-strong px-4"
          : "min-h-[44px] justify-center rounded-full bg-subtle px-4"
      }
    >
      <Text
        className={
          props.selected
            ? "text-sm font-t3-semibold text-foreground"
            : "text-sm text-foreground-muted"
        }
        numberOfLines={1}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function ActionButton(props: {
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      onPress={props.onPress}
      className={
        props.disabled
          ? "min-h-[44px] flex-row items-center justify-center gap-2 rounded-full bg-subtle px-4 opacity-50"
          : "min-h-[44px] flex-row items-center justify-center gap-2 rounded-full bg-subtle px-4"
      }
    >
      {props.icon}
      <Text className="text-sm font-t3-semibold text-foreground">{props.label}</Text>
    </Pressable>
  );
}

function CompactAction(props: {
  readonly label: string;
  readonly icon: React.ReactNode;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      onPress={props.onPress}
      className={
        props.disabled
          ? "h-11 flex-1 flex-row items-center justify-center gap-2 rounded-full opacity-50"
          : "h-11 flex-1 flex-row items-center justify-center gap-2 rounded-full"
      }
    >
      {props.icon}
      <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
    </Pressable>
  );
}

function NoticeText({ text }: { readonly text: string }) {
  return (
    <Text className="mb-3 rounded-[16px] bg-subtle px-4 py-3 text-sm text-foreground-muted">
      {text}
    </Text>
  );
}

function CenteredState(props: {
  readonly title: string;
  readonly description: string;
  readonly actionLabel?: string | undefined;
  readonly onAction?: (() => void) | undefined;
  /** Extra actions, shown before the retry. */
  readonly children?: React.ReactNode;
}) {
  const iconColor = useUniwindTheme()["--color-icon"];
  return (
    <View className="flex-1 items-center justify-center gap-3 px-8 py-16">
      <Text className="text-center text-lg font-t3-semibold text-foreground">{props.title}</Text>
      <Text className="text-center text-sm leading-5 text-foreground-muted">
        {props.description}
      </Text>
      {props.children}
      {props.actionLabel && props.onAction ? (
        <ActionButton
          label={props.actionLabel}
          icon={<IconRefresh size={18} color={String(iconColor)} />}
          onPress={props.onAction}
        />
      ) : null}
    </View>
  );
}
