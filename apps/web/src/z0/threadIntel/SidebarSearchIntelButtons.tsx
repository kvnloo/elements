import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BotIcon, CompassIcon } from "lucide-react";

import type { CommandPaletteActionItem } from "~/components/CommandPalette.logic";
import { Button } from "~/components/ui/button";
import { serverEnvironment } from "~/state/server";
import { openTopicInsightsDialog } from "./threadIntelDialogState";

type GT = ReturnType<typeof useGT>;

/**
 * Compact inline AI Finder + Topic PM icon buttons placed inside the existing Sidebar search input.
 */
export function SidebarSearchIntelButtons(props: {
  readonly visible: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly onAskAi: () => void;
  readonly onOpenTopicPm: () => void;
}) {
  const gt = useGT();
  const canAsk = useAtomValue(
    serverEnvironment.threadIntelAskSearch.permissionAtom(props.environmentId),
  );
  const canOpenTopicPm = useAtomValue(
    serverEnvironment.threadIntelTopicInsights.permissionAtom(props.environmentId),
  );
  if (!props.visible || (!canAsk && !canOpenTopicPm)) return null;
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {canAsk ? (
        <Button
          type="button"
          size="icon-micro"
          variant="ghost-muted"
          aria-label={gt`Ask AI to find matching thread`}
          title={gt`Ask AI to find thread (⌘Enter)`}
          data-testid="sidebar-search-bar-ask-ai"
          onClick={props.onAskAi}
        >
          <BotIcon className="size-3 text-primary" />
        </Button>
      ) : null}
      {canOpenTopicPm ? (
        <Button
          type="button"
          size="icon-micro"
          variant="ghost-muted"
          aria-label={gt`Open Topic PM & Diamonds Studio`}
          title={gt`Topic PM & Diamonds Studio`}
          data-testid="sidebar-search-bar-topic-pm"
          onClick={props.onOpenTopicPm}
        >
          <CompassIcon className="size-3" />
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Command Palette (Cmd+K) action that opens Topic PM & Diamonds Studio, pre-seeded with the user's
 * current palette query when present. Pass a null environment when the session cannot run it.
 */
export function buildTopicPmPaletteAction(
  input: {
    readonly environmentId: EnvironmentId | null;
    readonly query: string;
    readonly iconClassName: string;
  },
  gt: GT,
): CommandPaletteActionItem | null {
  if (!input.environmentId) return null;
  const trimmed = input.query.trim();
  const hasTopic = trimmed.length >= 2 && !trimmed.startsWith(">");
  return {
    kind: "action",
    value: "action:topic-pm-insights",
    searchTerms: [
      "topic",
      "pm",
      "product manager",
      "product owner",
      "insights",
      "diamonds",
      "consolidate",
      "reprioritize",
      "ai search",
      "find thread",
    ],
    title: hasTopic
      ? gt`Topic PM & Diamonds: “${{ topic: trimmed }}”`
      : gt`Topic PM & Diamonds Studio`,
    description: gt`Pull every thread on a topic, surface diamonds in the rough, consolidate, and reprioritize`,
    icon: <CompassIcon className={input.iconClassName} />,
    run: async () => {
      openTopicInsightsDialog({
        topic: hasTopic ? trimmed : "",
        environmentId: input.environmentId,
      });
    },
  };
}
