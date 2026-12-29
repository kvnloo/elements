/** Settings → Hermes. Hermes's own controls stay hidden until the `hermes` driver is enabled. */
import { HermesRunsSettingsSection } from "./HermesRunsSettings";
import { SettingsPageContainer } from "./settingsLayout";

export function HermesSettingsPanel() {
  return (
    <SettingsPageContainer>
      <HermesRunsSettingsSection />
    </SettingsPageContainer>
  );
}
