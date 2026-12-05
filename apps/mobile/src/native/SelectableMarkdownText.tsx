/* oxlint-disable react/no-array-index-key -- fork-owned OpenUI ephemeral-cards surface (PR #81); written before these staging rules landed, English-only until it graduates. */
import { Platform, View } from "react-native";
import { useMemo, useState } from "react";
import { useGT } from "gt-react-native";
import type { AssistantCitation } from "@t3tools/contracts";
import { parseAssistantCitationHref } from "@t3tools/shared/assistantCitations";
import { AssistantCitationSheet } from "../components/AssistantCitationSheet";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { splitOpenUiMarkdown } from "../z0/openui/openUiMarkdown";
import { MarkdownOpenUiReport } from "../z0/openui/MarkdownOpenUiReport";
import { OpenUiImageResolverContext } from "../z0/openui/openUiImageResolver";
import type { SelectableMarkdownTextProps } from "./SelectableMarkdownText.types";

import { MobileEnrichedMarkdownText } from "./EnrichedMarkdownText";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { useUniwindTheme } from "../lib/useUniwindTheme";

export type {
  MarkdownFileContextMenu,
  MarkdownFileContextMenuAction,
  MarkdownImageRenderer,
  MarkdownImageRequest,
  MarkdownImageSourceResolver,
  MarkdownLinkCustomization,
  NativeMarkdownTextStyle,
  SelectableMarkdownSkill,
} from "./SelectableMarkdownText.types";

export function SelectableMarkdownText(props: SelectableMarkdownTextProps) {
  const [citation, setCitation] = useState<AssistantCitation | null>(null);
  const gt = useGT();
  const hasCitations = props.markdown.includes("t3-citation:");
  const theme = useUniwindTheme();
  const selectionColor = themeColorWithAlpha(theme["--color-focus"], 0.32);
  const selectionHandleColor = theme["--color-focus"];
  const textStyle =
    Platform.OS === "android"
      ? { selectionColor, selectionHandleColor, ...props.textStyle }
      : props.textStyle;
  const parts = useMemo(() => splitOpenUiMarkdown(props.markdown), [props.markdown]);
  const renderText = (markdown: string, key?: number) => (
    <MobileEnrichedMarkdownText
      key={key}
      {...props}
      markdown={markdown}
      textStyle={textStyle}
      onLinkPress={
        hasCitations
          ? (href) => {
              const quote = parseAssistantCitationHref(href);
              if (quote) setCitation(quote);
              else props.onLinkPress?.(href);
            }
          : props.onLinkPress
      }
      fileContextMenu={
        hasCitations
          ? (href) =>
              parseAssistantCitationHref(href)
                ? {
                    title: gt`Assistant quote`,
                    actions: [
                      { id: "open-quote", title: gt`Open quote` },
                      { id: "copy-quote", title: gt`Copy quote` },
                    ],
                  }
                : props.fileContextMenu?.(href)
          : props.fileContextMenu
      }
      onFileContextMenuAction={
        hasCitations
          ? (href, actionId) => {
              const quote = parseAssistantCitationHref(href);
              if (quote) {
                if (actionId === "open-quote") setCitation(quote);
                else if (actionId === "copy-quote") copyTextWithHaptic(quote.text);
              } else props.onFileContextMenuAction?.(href, actionId);
            }
          : props.onFileContextMenuAction
      }
    />
  );
  const citationSheet = citation ? (
    <AssistantCitationSheet citation={citation} onClose={() => setCitation(null)} />
  ) : null;
  if (!parts.some((part) => part.kind === "report")) {
    return (
      <>
        {renderText(props.markdown)}
        {citationSheet}
      </>
    );
  }
  return (
    <OpenUiImageResolverContext value={props.resolveImageSource}>
      <View>
        {parts.map((part, index) =>
          part.kind === "report" ? (
            <MarkdownOpenUiReport key={index} code={part.code} version={part.version} />
          ) : (
            renderText(part.text, index)
          ),
        )}
      </View>
      {citationSheet}
    </OpenUiImageResolverContext>
  );
}
