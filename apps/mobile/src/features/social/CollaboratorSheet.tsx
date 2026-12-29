import { useAtomValue } from "@effect/atom-react";
import type { CollaboratorProfile, DraftDmResult } from "@t3tools/contracts";
import {
  bestWarmPath,
  buildDraftRequest,
  collaborationLinks,
  defaultDmPlatform,
  dmPlatforms,
  draftHref,
  formatFollowers,
  hasWavelengthStrip,
  isContactBlocked,
  providerLabel,
  reciprocityLabel,
  reciprocityTone,
  replyLinks,
  safeExternalHref,
  visibleAccounts,
  warmPathLabel,
} from "@t3tools/client-runtime/state/social-logic";
import { useNavigation } from "@react-navigation/native";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { Linking, ScrollView, TextInput, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { Sheet } from "../../components/ui/Sheet";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useEnvironmentQuery } from "../../state/query";
import { socialEnvironment } from "../../state/social";
import { useAtomCommand } from "../../state/use-atom-command";
import { useCanShareWithGuest } from "../threads/useCanShareWithGuest";
import type { CollaboratorContextValue } from "./CollaboratorContext";

function openExternal(url: string): void {
  void Linking.openURL(url).catch(() => undefined);
}

/** Draft-only: this composes, copies and opens links. It never sends anything. */
function DraftDm(props: {
  readonly context: CollaboratorContextValue;
  readonly profile: CollaboratorProfile;
  readonly login: string;
  readonly blocked: boolean;
  readonly warning: string | null;
}) {
  const { context, profile, login } = props;
  const platforms = dmPlatforms(profile.socialAccounts);
  const [provider, setProvider] = useState(
    () => defaultDmPlatform(profile.socialAccounts)?.provider,
  );
  const account = platforms.find((entry) => entry.provider === provider) ?? platforms[0] ?? null;
  const draft = useAtomCommand(socialEnvironment.draftDm, { reportFailure: false });
  const [result, setResult] = useState<DraftDmResult | null>(null);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const accountKey = JSON.stringify([
    context.environmentId,
    login,
    account?.provider,
    account?.url,
    context.subject,
  ]);
  const inputStyle = useResolveClassNames("text-foreground");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches a draft from the server when the person picks a platform; the request is external sync, not derived state
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- rebuilt only when the person picks another platform
    if (account === null || props.blocked) return;
    let cancelled = false;
    void draft({
      environmentId: context.environmentId,
      input: buildDraftRequest({
        login,
        displayName: profile.profile?.name ?? null,
        account,
        subject: context.subject,
      }),
    }).then((outcome) => {
      if (cancelled) return;
      setStatus(null);
      if (outcome._tag === "Success") {
        setResult(outcome.value);
        setText(outcome.value.draft);
      } else {
        setStatus("Draft unavailable. Refresh the profile to check outreach status.");
      }
    });
    return () => {
      cancelled = true;
    };
    // The draft is rebuilt only when the person picks another platform.
  }, [accountKey, props.blocked]);

  if (account === null) return null;
  if (props.blocked)
    return (
      <Text accessibilityRole="alert" textRole="caption" className="text-danger">
        {props.warning}
      </Text>
    );
  const deepLink = draftHref(result?.deepLink, text);
  const beeper = draftHref(result?.beeperUri, text, true);
  const activeWarning = result?.reciprocityWarning ?? props.warning;

  return (
    <View className="gap-2 border-t border-border pt-3">
      <Text textRole="footnote" className="font-t3-medium text-foreground">
        Draft DM
      </Text>
      <View className="flex-row flex-wrap gap-1.5">
        {platforms.map((entry) => (
          <Chip
            key={entry.provider}
            label={providerLabel(entry.provider)}
            selected={entry.provider === account.provider}
            onPress={() => {
              if (entry.provider !== account.provider) {
                setResult(null);
                setText("");
                setStatus(null);
                setProvider(entry.provider);
              }
            }}
          />
        ))}
      </View>
      {activeWarning ? (
        <Text
          textRole="caption"
          className={props.blocked ? "text-danger" : "text-foreground-muted"}
          accessibilityRole="alert"
        >
          {activeWarning}
        </Text>
      ) : null}
      <TextInput
        accessibilityLabel="Draft message"
        multiline
        value={text}
        onChangeText={setText}
        style={[inputStyle, { minHeight: 96, textAlignVertical: "top" }]}
        className="rounded-xl bg-grouped-card p-3 text-sm"
      />
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          label="Copy Draft"
          onPress={() => {
            void tryCopyTextWithHaptic(text, { target: "text" }).then((ok) =>
              setStatus(ok ? "Draft copied." : "Copy failed. Select the text and copy it by hand."),
            );
          }}
        />
        {deepLink ? (
          <Button
            size="compact"
            label={`Open in ${providerLabel(account.provider)}`}
            onPress={() => openExternal(deepLink)}
          />
        ) : null}
        {beeper ? (
          <Button size="compact" label="Open in Beeper" onPress={() => openExternal(beeper)} />
        ) : null}
      </View>
      <Text textRole="caption" className="text-foreground-muted">
        {status ?? "Nothing is sent. You review and send it yourself."}
      </Text>
    </View>
  );
}

export function CollaboratorSheet(props: {
  readonly context: CollaboratorContextValue;
  readonly login: string;
  readonly fallbackName: string | null;
  readonly avatarUrl: string | null;
  readonly onClose: () => void;
}) {
  const { context, login } = props;
  const navigation = useNavigation();
  const query = useEnvironmentQuery(
    socialEnvironment.collaboratorProfile({
      environmentId: context.environmentId,
      input: {
        login,
        ...(context.subject.repositoryFullName
          ? { repositoryFullName: context.subject.repositoryFullName }
          : {}),
      },
    }),
  );
  const canShare = useCanShareWithGuest(context.environmentId);
  const canOperate = useAtomValue(socialEnvironment.draftDm.permissionAtom(context.environmentId));
  const data = canOperate ? query.data : null;
  const profile = data?.profile ?? null;
  const reciprocityState = data?.reciprocity?.state;
  const tone = reciprocityTone(reciprocityState);
  const blocked = isContactBlocked(reciprocityState);
  const warning =
    tone === "neutral" || tone === "good"
      ? null
      : (data?.reciprocity?.detail ??
        (blocked
          ? "Wavelength has stopped outreach."
          : "Cooldown: you reached out recently. Consider waiting before messaging again."));
  const replies = replyLinks(data?.owedThreads);
  const warm = bestWarmPath(data?.warmPaths);
  const sponsorsUrl = safeExternalHref(profile?.sponsorsUrl);
  const avatar = profile?.avatarUrl ?? props.avatarUrl;
  const threadId = context.threadId;

  return (
    <Sheet title={`@${login}`} onClose={props.onClose}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled">
        <View className="gap-3 p-4">
          <View className="flex-row items-center gap-3">
            {avatar ? (
              <Image
                source={{ uri: avatar }}
                style={{ width: 56, height: 56, borderRadius: 28 }}
                accessibilityLabel={login}
              />
            ) : null}
            <View className="flex-1">
              <Text className="font-t3-medium text-foreground" numberOfLines={1}>
                {profile?.name || props.fallbackName || login}
              </Text>
              <Text textRole="caption" className="text-foreground-muted" numberOfLines={1}>
                @{login}
              </Text>
              {profile?.status ? (
                <Text textRole="caption" className="text-foreground-muted" numberOfLines={1}>
                  {profile.status.emoji ?? ""} {profile.status.message ?? ""}
                </Text>
              ) : null}
            </View>
          </View>

          {query.isPending && data === null ? (
            <Text textRole="caption" className="text-foreground-muted">
              Loading profile…
            </Text>
          ) : null}
          {query.error && data === null ? (
            <Text textRole="caption" className="text-foreground-muted">
              Profile unavailable right now.
            </Text>
          ) : null}

          {profile?.bio ? <Text className="text-foreground">{profile.bio}</Text> : null}
          {profile ? (
            <Text textRole="caption" className="text-foreground-muted">
              {[
                profile.company,
                profile.location,
                `${formatFollowers(profile.followers)} followers`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          ) : null}

          {replies.length > 0 ? (
            <View className="gap-1.5">
              <Text textRole="caption" className="text-foreground-muted">
                Replies you owe
              </Text>
              {replies.map(({ href, label }) => (
                <Button
                  key={href}
                  size="compact"
                  label={label}
                  onPress={() => openExternal(href)}
                />
              ))}
            </View>
          ) : null}
          {data && hasWavelengthStrip(data) ? (
            <View className="flex-row flex-wrap gap-1.5">
              {warm ? <Chip size="small" label={warmPathLabel(warm)} /> : null}
              {data.reciprocity ? (
                <Chip size="small" label={reciprocityLabel(data.reciprocity.state)} />
              ) : null}
              {(data.activeRepos ?? []).slice(0, 3).map((repo) => (
                <Chip key={repo} size="small" label={repo} />
              ))}
            </View>
          ) : null}

          <View className="flex-row flex-wrap gap-1.5">
            {data
              ? visibleAccounts(data.socialAccounts).flatMap((account) => {
                  const href = safeExternalHref(account.url);
                  if (href === null) return [];
                  return [
                    <Chip
                      key={`${account.provider}:${account.url}`}
                      label={`${providerLabel(account.provider)}${account.handle ? ` · ${account.handle}` : ""}`}
                      onPress={() => openExternal(href)}
                    />,
                  ];
                })
              : null}
          </View>

          <View className="flex-row flex-wrap gap-2">
            {collaborationLinks(data).map(({ label, href }) => (
              <Button key={label} size="compact" label={label} onPress={() => openExternal(href)} />
            ))}
            {sponsorsUrl ? (
              <Button size="compact" label="Sponsor" onPress={() => openExternal(sponsorsUrl)} />
            ) : null}
            {threadId !== null && canShare && data && !blocked ? (
              <Button
                size="compact"
                label="Pair in Guest Thread"
                onPress={() => {
                  props.onClose();
                  navigation.navigate("ThreadGuestShare", {
                    environmentId: context.environmentId,
                    threadId,
                  });
                }}
              />
            ) : null}
          </View>

          {data ? (
            <DraftDm
              context={context}
              profile={data}
              login={login}
              blocked={blocked}
              warning={warning}
            />
          ) : null}
        </View>
      </ScrollView>
    </Sheet>
  );
}
