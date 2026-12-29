import { useAtomValue } from "@effect/atom-react";
import {
  WAVELENGTH_TABS,
  wavelengthView,
  type WavelengthRow,
} from "@t3tools/client-runtime/state/social-logic";
import type { EnvironmentId, WavelengthFeed } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { socialEnvironment } from "../../state/social";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "../settings/settings-environment-filter";
import { useSettingsBottomPadding } from "../settings/useSettingsBottomPadding";
import { CollaboratorContext } from "./CollaboratorContext";
import { CollaboratorTrigger } from "./CollaboratorAvatarButton";

export function WavelengthRouteScreen() {
  const bottomPadding = useSettingsBottomPadding();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const [selected, setSelected] = useState<EnvironmentId | null>(null);
  const environment =
    selectedTargets.find((target) => target.environmentId === selected) ?? selectedTargets[0];
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  return (
    <SettingsScreen title="Wavelength">
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: bottomPadding }}
      >
        <SettingsSection>
          <SettingsSwitchRow
            label="Show repository playbooks"
            subtitle="Show contribution rules on GitHub pull requests on this device."
            value={
              AsyncResult.isSuccess(preferences)
                ? preferences.value.showWavelengthPlaybooks !== false
                : true
            }
            disabled={!AsyncResult.isSuccess(preferences)}
            onValueChange={(value) => void save({ showWavelengthPlaybooks: value })}
          />
        </SettingsSection>
        {selectedTargets.length > 1 ? (
          <View className="flex-row flex-wrap gap-2">
            {selectedTargets.map((target) => (
              <Button
                key={target.environmentId}
                label={target.label}
                tone={target.environmentId === environment?.environmentId ? "primary" : "secondary"}
                size="compact"
                onPress={() => setSelected(target.environmentId)}
              />
            ))}
          </View>
        ) : null}
        {environment ? (
          <WavelengthInbox
            key={environment.environmentId}
            environmentId={environment.environmentId}
          />
        ) : (
          <Text className="text-foreground-muted">Connect an environment to see your feeds.</Text>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function WavelengthInbox({ environmentId }: { environmentId: EnvironmentId }) {
  const [tab, setTab] = useState<keyof WavelengthFeed>("owed");
  const query = useEnvironmentQuery(socialEnvironment.feed({ environmentId, input: {} }));
  const { rows, title, status, message } = wavelengthView(query, tab);
  return (
    <View className="gap-3">
      <View className="flex-row items-center gap-2">
        <Text accessibilityLiveRegion="polite" className="flex-1 text-sm text-foreground-muted">
          {status}
        </Text>
        <Button
          label="Refresh"
          tone="secondary"
          size="compact"
          onPress={query.refresh}
          loading={query.isPending}
          disabled={query.isPending}
        />
      </View>
      <SegmentedControl options={WAVELENGTH_TABS} selected={tab} onSelect={setTab} role="tab" />
      <Text className="text-base font-t3-medium text-foreground">
        {title}
        {rows ? " · " + rows.length : ""}
      </Text>
      {rows?.length ? (
        rows.map((row) => <FeedRow key={row.key} row={row} environmentId={environmentId} />)
      ) : (
        <Text className="text-sm text-foreground-muted">{message}</Text>
      )}
    </View>
  );
}

function FeedRow({ row, environmentId }: { row: WavelengthRow; environmentId: EnvironmentId }) {
  const href = row.href;
  const [failed, setFailed] = useState(false);
  const body = (
    <View className="w-full gap-1">
      <Text className="text-base font-t3-medium text-foreground">
        {row.title}
        {href ? " ↗" : ""}
      </Text>
      {row.description ? <Text className="text-sm text-foreground">{row.description}</Text> : null}
      {row.detail ? <Text className="text-xs text-foreground-muted">{row.detail}</Text> : null}
      {failed ? (
        <Text className="text-xs text-foreground-muted">Couldn’t open this link.</Text>
      ) : null}
    </View>
  );
  return (
    <View className="border-b border-border pb-3">
      {row.actor ? (
        <CollaboratorContext.Provider
          value={{ environmentId, subject: { repositoryFullName: row.repo }, threadId: null }}
        >
          <CollaboratorTrigger actor={row.actor}>{body}</CollaboratorTrigger>
        </CollaboratorContext.Provider>
      ) : href ? (
        <Pressable
          accessibilityRole="link"
          className="min-h-12 justify-center active:opacity-70"
          onPress={() => {
            setFailed(false);
            void Linking.openURL(href).catch(() => setFailed(true));
          }}
        >
          {body}
        </Pressable>
      ) : (
        body
      )}
    </View>
  );
}
