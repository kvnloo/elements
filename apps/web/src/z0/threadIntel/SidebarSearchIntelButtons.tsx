/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { EnvironmentId } from "@t3tools/contracts";
import { BotIcon, CompassIcon } from "lucide-react";

import type { CommandPaletteActionItem } from "~/components/CommandPalette.logic";
import { Button } from "~/components/ui/button";
import { openTopicInsightsDialog } from "./threadIntelDialogState";

/**
 * Compact inline AI Finder + Topic PM icon buttons placed inside the existing Sidebar search input.
 */
export function SidebarSearchIntelButtons(props: {
  readonly visible: boolean;
  readonly onAskAi: () => void;
  readonly onOpenTopicPm: () => void;
}) {
  if (!props.visible) return null;
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        size="icon-micro"
        variant="ghost-muted"
        aria-label="Ask AI to find matching thread"
        title="Ask AI to find thread (⌘Enter)"
        data-testid="sidebar-search-bar-ask-ai"
        onClick={props.onAskAi}
      >
        <BotIcon className="size-3 text-primary" />
      </Button>
      <Button
        type="button"
        size="icon-micro"
        variant="ghost-muted"
        aria-label="Open Topic PM & Diamonds Studio"
        title="Topic PM & Diamonds Studio"
        data-testid="sidebar-search-bar-topic-pm"
        onClick={props.onOpenTopicPm}
      >
        <CompassIcon className="size-3" />
      </Button>
    </div>
  );
}

/**
 * Command Palette (Cmd+K) action that opens Topic PM & Diamonds Studio, pre-seeded with the user's
 * current palette query when present.
 */
export function buildTopicPmPaletteAction(input: {
  readonly environmentId: EnvironmentId | null;
  readonly query: string;
  readonly iconClassName: string;
}): CommandPaletteActionItem | null {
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
    title: hasTopic ? `Topic PM & Diamonds: "${trimmed}"` : "Topic PM & Diamonds Studio",
    description:
      "Pull every thread on a topic, surface diamonds in the rough, consolidate, and reprioritize",
    icon: <CompassIcon className={input.iconClassName} />,
    run: async () => {
      openTopicInsightsDialog({
        topic: hasTopic ? trimmed : "",
        environmentId: input.environmentId,
      });
    },
  };
}
