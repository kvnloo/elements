/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avatarFor } from "@t3tools/z0-hermes/avatar";
import { ageSeconds, freshnessOf, type Stamped } from "@t3tools/z0-hermes/freshness";
import { boardCard, kanbanActions } from "@t3tools/z0-hermes/kanban";
import { routineActions, type Routine } from "@t3tools/z0-hermes/routines";
import { useEffect, useState } from "react";
import { AppState, Pressable, ScrollView, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../components/ui/AppBar";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { setHomeHarnessFilter } from "./filters/homeFilterStore";
import { canAuthenticate } from "../../modules/z0-system-surfaces";
import { enrollFromClipboard } from "./BiometricApprovalSheet";
import {
  connectHermes,
  disconnectHermes,
  hermesClient,
  hermesStore,
  loadHermes,
  refreshHermes,
  setResumeLock,
} from "./hermes-store";
import { HERMES_POLL_MS, usageBanner } from "./hermes/usageFreshness";

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer/polling synced with the gateway.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

function Age({ stamped, now }: { stamped: Stamped<unknown> | null; now: number }) {
  const f = freshnessOf(stamped, now);
  const label =
    f === "never" || !stamped
      ? "not loaded"
      : `${f === "stale" ? "stale · " : ""}${ageSeconds(stamped, now)}s ago`;
  return (
    <Text
      style={{
        opacity: f === "fresh" ? 0.5 : 1,
        color: f === "stale" ? "#e5a50a" : undefined,
        fontSize: 12,
      }}
    >
      {label}
    </Text>
  );
}

function Section({
  title,
  right,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <View style={{ marginTop: 20, gap: 8 }}>
      <View
        style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}
      >
        <Text style={{ fontSize: 15, fontWeight: "600" }}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

export function Z0HermesScreen(_props: StaticScreenProps<undefined>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { link, snapshot, resumeLock, attempted, usageFailures } = hermesStore.useStore((s) => s);
  const now = useNow(5_000);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const lockAvailable = canAuthenticate();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer/polling synced with the gateway.
  useEffect(() => {
    void loadHermes().then(() => refreshHermes(true));
    const id = setInterval(() => void refreshHermes(), HERMES_POLL_MS);
    // Timers freeze while backgrounded; refetch the moment the app is foregrounded again.
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void refreshHermes();
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, []);

  const act = async (run: () => Promise<unknown>) => {
    try {
      await run();
      await refreshHermes(true);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "action failed");
    }
  };

  if (!link) {
    return (
      <View style={{ flex: 1 }}>
        <AppBar title="Hermes" onBack={() => navigation.goBack()} />
        <View style={{ flex: 1, padding: 20, gap: 14 }}>
          <Text style={{ fontSize: 18, fontWeight: "700" }}>Hermes chats live in Home</Text>
          <Text style={{ opacity: 0.72 }}>
            Multi-profile Hermes conversations load directly from your connected T3 server in the
            unified Home feed.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setHomeHarnessFilter("hermes");
              navigation.goBack();
            }}
            style={{
              alignSelf: "flex-start",
              minHeight: 44,
              justifyContent: "center",
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: "rgba(150,150,150,0.4)",
            }}
          >
            <Text style={{ fontWeight: "700" }}>Open Hermes chats in Home</Text>
          </Pressable>
          <Text style={{ fontSize: 14, fontWeight: "600", marginTop: 12 }}>
            Optional gateway board link
          </Text>
          <Text style={{ opacity: 0.75, fontSize: 12 }}>
            z0hermes://connect?url=https://studio.&lt;tailnet&gt;.ts.net:9119&amp;token=…
          </Text>
          <AppTextInput
            value={input}
            onChangeText={setInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="z0hermes://connect?…"
          />
          <Pressable
            style={{ minHeight: 44, justifyContent: "center" }}
            onPress={() =>
              void connectHermes(input).then((ok) => {
                setError(ok ? null : "Not a valid tailnet gateway link");
                if (ok) void refreshHermes(true);
              })
            }
          >
            <Text style={{ fontWeight: "600" }}>Connect</Text>
          </Pressable>
          {error ? <Text style={{ color: "#e5484d" }}>{error}</Text> : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => navigation.navigate("Z0Ripple")}
            style={{ marginTop: 8, paddingVertical: 10, minHeight: 44, justifyContent: "center" }}
          >
            <Text style={{ fontWeight: "600" }}>Open Ripple HQ ↗</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const board = snapshot.board?.value ?? [];
  const card = boardCard(board, new Date(now).toISOString(), 12);
  const rows = card?.kind === "list" ? card.body.rows : [];
  const usage = snapshot.usage?.value;
  const banner = usageBanner({ usage: snapshot.usage, attempted, failures: usageFailures, now });
  const bannerTone =
    banner.kind === "unreachable" ? "text-xs text-destructive" : "text-xs text-warning-foreground";

  return (
    <ScrollView
      contentContainerStyle={{
        padding: 20,
        paddingTop: insets.top + 20,
        paddingBottom: insets.bottom + 40,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View>
          <Text style={{ fontSize: 20, fontWeight: "600" }}>Hermes</Text>
          <Text style={{ opacity: 0.75, fontSize: 12 }}>{link.origin}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => navigation.navigate("Z0Ripple")}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            minHeight: 44,
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "600" }}>Open Ripple HQ ↗</Text>
        </Pressable>
      </View>
      <Section title="Usage today" right={<Age stamped={snapshot.usage} now={now} />}>
        {banner.text ? (
          <Text accessibilityRole="alert" className={bannerTone}>
            {banner.text}
          </Text>
        ) : null}
        {usage ? (
          <Text>
            {usage.sessions} sessions · {usage.inputTokens.toLocaleString()} in ·{" "}
            {usage.outputTokens.toLocaleString()} out
          </Text>
        ) : null}
      </Section>

      <Section title="Bots" right={<Age stamped={snapshot.roster} now={now} />}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {(snapshot.roster?.value ?? []).map((bot) => {
            const a = avatarFor(bot.name);
            return (
              <View key={bot.name} style={{ alignItems: "center", width: 64 }}>
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius:
                      a.shape === "circle" || a.shape === "ring"
                        ? 22
                        : a.shape === "squircle"
                          ? 14
                          : 6,
                    transform: [{ rotate: `${a.shape === "diamond" ? 45 : 0}deg` }],
                    backgroundColor: `hsl(${a.hue} 60% 42%)`,
                    borderWidth: a.shape === "ring" ? 3 : 0,
                    borderColor: `hsl(${a.accentHue} 70% 60%)`,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      color: "#fff",
                      fontWeight: "700",
                      transform: [{ rotate: `${a.shape === "diamond" ? -45 : 0}deg` }],
                    }}
                  >
                    {a.initials}
                  </Text>
                </View>
                <Text numberOfLines={1} style={{ fontSize: 11, marginTop: 4 }}>
                  {bot.label}
                </Text>
              </View>
            );
          })}
        </View>
      </Section>

      <Section title="Kanban" right={<Age stamped={snapshot.board} now={now} />}>
        {rows.length === 0 ? <Text style={{ opacity: 0.5 }}>Nothing open</Text> : null}
        {rows.map((row) => (
          <View key={row.id} style={{ gap: 2 }}>
            <Text numberOfLines={2}>{row.label}</Text>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ opacity: 0.5, fontSize: 12 }}>
                {row.id} · {row.detail}
              </Text>
              {row.detail?.startsWith("blocked") ? (
                <Pressable
                  onPress={() => {
                    const c = hermesClient();
                    if (c) void act(() => kanbanActions.setStatus(c, row.id, "ready"));
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600" }}>Unblock</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ))}
      </Section>

      <Section title="Routines" right={<Age stamped={snapshot.routines} now={now} />}>
        {(snapshot.routines?.value ?? []).map((r: Routine) => (
          <View
            key={`${r.profile ?? ""}:${r.id}`}
            style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
          >
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1}>{r.name}</Text>
              <Text style={{ opacity: 0.5, fontSize: 12 }}>
                {r.schedule}
                {r.paused ? " · paused" : ""}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                const c = hermesClient();
                if (c) void act(() => routineActions.runNow(c, r));
              }}
              style={{ paddingHorizontal: 10 }}
            >
              <Text style={{ fontSize: 12 }}>Run</Text>
            </Pressable>
            <Switch
              value={!r.paused}
              onValueChange={() => {
                const c = hermesClient();
                if (c) void act(() => routineActions.toggle(c, r));
              }}
            />
          </View>
        ))}
      </Section>

      <Section title="Security">
        <View
          style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
        >
          <Text style={{ opacity: lockAvailable ? 1 : 0.5 }}>
            Require unlock on resume{lockAvailable ? "" : " (no screen lock set up)"}
          </Text>
          <Switch
            disabled={!lockAvailable}
            value={resumeLock}
            onValueChange={(v) => void setResumeLock(v)}
          />
        </View>
        <Pressable
          onPress={() =>
            void enrollFromClipboard().then(
              (message) => setError(message),
              (cause: unknown) => setError(cause instanceof Error ? cause.message : "enrol failed"),
            )
          }
        >
          <Text>Fingerprint approvals: enrol from copied link</Text>
        </Pressable>
        <Pressable onPress={() => void disconnectHermes()}>
          <Text style={{ color: "#e5484d" }}>Disconnect</Text>
        </Pressable>
      </Section>
      {error ? <Text style={{ color: "#e5484d", marginTop: 12 }}>{error}</Text> : null}
    </ScrollView>
  );
}
