import type { EnvironmentId, WavelengthFeed } from "@t3tools/contracts";
import {
  WAVELENGTH_TABS,
  wavelengthView,
  type WavelengthRow,
} from "@t3tools/client-runtime/state/social-logic";
import { ArrowUpRightIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { useClientSettings, useUpdatePrimarySettings } from "~/hooks/useSettings";
import { useEnvironmentQuery } from "~/state/query";
import { socialEnvironment } from "~/state/social";

import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { CollaboratorContextProvider } from "./CollaboratorContext";
import { CollaboratorPopover } from "./CollaboratorPopover";

export function WavelengthSettingsPanel() {
  const { environment } = useSettingsScope();
  const enabled = useClientSettings((settings) => settings.showWavelengthPlaybooks);
  const updateSettings = useUpdatePrimarySettings();
  return (
    <SettingsPageContainer>
      <SettingsSection id="wavelength" title="Wavelength">
        {environment?.connection.phase === "connected" ? (
          <WavelengthInbox
            key={environment.environmentId}
            environmentId={environment.environmentId}
          />
        ) : (
          <SettingsRow title="Connect an environment to see your feeds." />
        )}
      </SettingsSection>
      <SettingsSection title="Pull requests">
        <SettingsRow
          title="Show repository playbooks"
          devicePreference
          description="Show contribution rules and suggested reviewers on GitHub pull requests when Wavelength has a playbook."
          control={
            <Switch
              aria-label="Show repository playbooks"
              checked={enabled}
              onCheckedChange={(checked) => updateSettings({ showWavelengthPlaybooks: checked })}
            />
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function WavelengthInbox({ environmentId }: { environmentId: EnvironmentId }) {
  const [tab, setTab] = useState<keyof WavelengthFeed>("owed");
  const query = useEnvironmentQuery(socialEnvironment.feed({ environmentId, input: {} }));
  const { tabs, rows, title, status, message } = wavelengthView(query, tab);
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup
          aria-label="Wavelength feeds"
          value={[tab]}
          onValueChange={(values) => {
            const next = WAVELENGTH_TABS.find(({ value }) => value === values[0]);
            if (next) setTab(next.value);
          }}
        >
          {tabs.map(({ value, label, rows: items }) => (
            <Toggle key={value} value={value}>
              {label}
              {items && (
                <span className="font-mono text-xs text-muted-foreground">{items.length}</span>
              )}
            </Toggle>
          ))}
        </ToggleGroup>
        <div className="flex items-center gap-2">
          <span role="status" className="text-xs text-muted-foreground">
            {status}
          </span>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="Refresh feeds"
            disabled={query.isPending}
            onClick={query.refresh}
          >
            <RefreshCwIcon className={query.isPending ? "animate-spin" : ""} />
          </Button>
        </div>
      </div>
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        {rows?.length ? (
          <ul className="mt-1 divide-y divide-border">
            {rows.map((row) => (
              <FeedRow key={row.key} row={row} environmentId={environmentId} />
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">{message}</p>
        )}
      </div>
    </div>
  );
}

function FeedRow({ row, environmentId }: { row: WavelengthRow; environmentId: EnvironmentId }) {
  const open = useOpenLink(null);
  return (
    <li className="space-y-1 py-3 text-sm wrap-anywhere">
      {row.actor ? (
        <CollaboratorContextProvider
          value={{ environmentId, subject: { repositoryFullName: row.repo }, threadRef: null }}
        >
          <CollaboratorPopover actor={row.actor} className="cursor-pointer">
            <span className="font-medium text-primary hover:underline">{row.title}</span>
          </CollaboratorPopover>
        </CollaboratorContextProvider>
      ) : row.href ? (
        <a
          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
          href={row.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            void open(event.currentTarget.href).catch(console.error);
          }}
        >
          {row.title}
          <ArrowUpRightIcon className="size-3.5 shrink-0" />
        </a>
      ) : (
        <span className="font-medium">{row.title}</span>
      )}
      {row.description && <p>{row.description}</p>}
      {row.detail && <p className="text-xs text-muted-foreground">{row.detail}</p>}
    </li>
  );
}
