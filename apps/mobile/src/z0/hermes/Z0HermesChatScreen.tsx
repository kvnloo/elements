/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { buildModelOptions, resolveSelectableModelSelection } from "../../lib/modelOptions";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { normalizeHarnessId } from "../filters/homeFilterStore";
import { z0Haptics } from "../gestures/z0Haptics";
import {
  formatHermesConversationTitle,
  formatHermesRelativeAge,
  useHermesChatTranscript,
} from "./useHermesChats";

export type HermesChatRouteParams = {
  readonly environmentId?: string;
  readonly sessionKey?: string;
  readonly title?: string;
  readonly profile?: string;
  readonly platform?: string;
};

/**
 * Native Hermes conversation transcript screen with Back navigation, compression-chain message
 * history, and a bottom reply box that continues the conversation in a live Hermes thread.
 */
export function Z0HermesChatScreen({
  route,
}: StaticScreenProps<HermesChatRouteParams | undefined>) {
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const params = route.params ?? {};
  const insets = useSafeAreaInsets();
  const { themeVariables: theme, themeAppearance, glassRootColor } = useAppearancePreferences();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  const environmentId = params.environmentId ? EnvironmentId.make(params.environmentId) : null;
  const sessionKey = params.sessionKey ?? null;
  const { transcript, isPending, refresh } = useHermesChatTranscript(environmentId, sessionKey);
  const config = useEnvironmentServerConfig(environmentId);
  const projects = useProjects();

  const dark = themeAppearance === "dark";
  const screenBg =
    glassRootColor !== undefined
      ? flattenThemeColor(glassRootColor, dark ? "#141416" : "#f4f4f5")
      : flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const cardBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161618" : "#f7f7f8");
  const secondaryBg = flattenThemeColor(theme["--color-secondary"], cardBg);
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const primaryFg = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const foreground = themeColorWithContrast(theme["--color-foreground"], screenBg, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], screenBg, 3.2);
  const border = theme["--color-border"];

  const conv = transcript?.conversation ?? null;
  const title = conv ? formatHermesConversationTitle(conv) : (params.title ?? "Hermes chat");
  const profile = conv?.profile ?? params.profile ?? "default";
  const platform = conv?.platform ?? params.platform ?? "hermes";
  const messages = transcript?.messages ?? [];

  const handleContinueInThread = async () => {
    const trimmed = replyText.trim();
    if (!trimmed || !environmentId || sending) return;
    const envProject =
      projects.find((p) => p.environmentId === environmentId) ?? projects[0] ?? null;
    if (!envProject) return;
    const options = config ? buildModelOptions(config, null, undefined, envProject.id) : [];
    const hermesOption = options.find((o) => {
      const driver = config?.providers.find((p) => p.instanceId === o.selection.instanceId)?.driver;
      return normalizeHarnessId(driver) === "hermes";
    });
    const modelSelection =
      hermesOption?.selection ??
      (config ? resolveSelectableModelSelection(config, null, envProject.id) : null);
    if (!modelSelection) return;

    setSending(true);
    const threadId = ThreadId.make(uuidv4());
    const contextHeader = `[Continuing Hermes ${profile}/${platform} conversation "${title}" (${sessionKey ?? ""})]\n\n`;
    try {
      await enqueueThreadOutboxMessage({
        environmentId: envProject.environmentId,
        threadId,
        messageId: MessageId.make(uuidv4()),
        commandId: CommandId.make(uuidv4()),
        createdAt: new Date().toISOString(),
        text: `${contextHeader}${trimmed}`,
        attachments: [],
        modelSelection,
        runtimeMode: DEFAULT_RUNTIME_MODE,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        creation: {
          projectId: envProject.id,
          projectTitle: envProject.title,
          projectCwd: envProject.workspaceRoot,
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      });
      z0Haptics.confirm();
      setReplyText("");
      Keyboard.dismiss();
      setSending(false);
      selectDetail({
        name: "Thread",
        params: {
          environmentId: String(envProject.environmentId),
          threadId: String(threadId),
        },
      });
    } catch (error) {
      setSending(false);
      throw error;
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: screenBg }} testID="z0-hermes-chat-screen">
      <AppBar title={title} onBack={() => navigation.goBack()} hideBottomBorder={false} />
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: border,
          backgroundColor: cardBg,
        }}
      >
        <Text style={{ fontSize: 12, color: muted }}>
          Hermes · {profile} · {platform}
          {conv?.messageCount ? ` · ${conv.messageCount} msgs` : ""}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh conversation"
          onPress={() => {
            z0Haptics.tick();
            refresh();
          }}
          style={{
            paddingHorizontal: 12,
            minHeight: 44,
            minWidth: 44,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <SymbolView name="arrow.clockwise" size={14} tintColor={muted} type="monochrome" />
        </Pressable>
      </View>

      {isPending ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={primary} />
        </View>
      ) : messages.length === 0 ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
          <Text style={{ fontSize: 15, fontWeight: "600", color: foreground }}>
            No messages found
          </Text>
          <Text style={{ fontSize: 13, color: muted, textAlign: "center", marginTop: 6 }}>
            This Hermes conversation has no visible messages yet.
          </Text>
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
          refreshControl={
            <RefreshControl refreshing={false} onRefresh={refresh} tintColor={primary} />
          }
          contentContainerStyle={{ padding: 14, gap: 10 }}
        >
          {transcript?.truncated ? (
            <Text style={{ fontSize: 11, color: muted, textAlign: "center", marginBottom: 4 }}>
              Showing newest {messages.length} messages
            </Text>
          ) : null}
          {messages.map((msg) => {
            if (msg.role === "tool") {
              return (
                <View
                  key={msg.id}
                  style={{
                    alignSelf: "flex-start",
                    maxWidth: "92%",
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: border,
                    backgroundColor: secondaryBg,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                  }}
                >
                  <Text numberOfLines={2} style={{ fontSize: 11, color: muted }}>
                    {msg.text}
                  </Text>
                </View>
              );
            }
            const isUser = msg.role === "user";
            return (
              <View
                key={msg.id}
                style={{
                  alignSelf: isUser ? "flex-end" : "flex-start",
                  maxWidth: "88%",
                  borderRadius: 16,
                  borderWidth: isUser ? 0 : 1,
                  borderColor: border,
                  backgroundColor: isUser ? primary : cardBg,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  gap: 4,
                }}
              >
                {msg.replyTo ? (
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 11,
                      color: isUser ? themeColorWithAlpha(primaryFg, 0.78) : muted,
                      marginBottom: 2,
                    }}
                  >
                    ↪ {msg.replyTo}
                  </Text>
                ) : null}
                <Text
                  selectable
                  style={{
                    fontSize: 14,
                    lineHeight: 20,
                    color: isUser ? primaryFg : foreground,
                  }}
                >
                  {msg.text}
                </Text>
                <Text
                  style={{
                    fontSize: 10,
                    alignSelf: "flex-end",
                    color: isUser ? themeColorWithAlpha(primaryFg, 0.72) : muted,
                  }}
                >
                  {formatHermesRelativeAge(msg.timestamp)}
                </Text>
              </View>
            );
          })}
        </ScrollView>
      )}

      <View
        style={{
          paddingHorizontal: 12,
          paddingTop: 8,
          paddingBottom: Math.max(insets.bottom, 12),
          borderTopWidth: 1,
          borderTopColor: border,
          backgroundColor: cardBg,
          flexDirection: "row",
          alignItems: "flex-end",
          gap: 8,
        }}
      >
        <TextInput
          value={replyText}
          onChangeText={setReplyText}
          placeholder={`Continue with ${profile}…`}
          placeholderTextColor={muted}
          multiline
          style={{
            flex: 1,
            minHeight: 44,
            maxHeight: 110,
            borderRadius: 21,
            borderWidth: 1,
            borderColor: border,
            backgroundColor: secondaryBg,
            paddingHorizontal: 14,
            paddingVertical: 10,
            color: foreground,
            fontSize: 14,
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Continue conversation in Hermes thread"
          disabled={replyText.trim() === "" || sending}
          onPress={() => void handleContinueInThread()}
          style={({ pressed }) => ({
            width: 42,
            height: 42,
            borderRadius: 21,
            backgroundColor: replyText.trim() === "" ? secondaryBg : primary,
            alignItems: "center",
            justifyContent: "center",
            opacity: pressed ? 0.75 : replyText.trim() === "" ? 0.5 : 1,
          })}
        >
          <SymbolView
            name="arrow.up"
            size={18}
            tintColor={replyText.trim() === "" ? muted : primaryFg}
            type="monochrome"
          />
        </Pressable>
      </View>
    </View>
  );
}
