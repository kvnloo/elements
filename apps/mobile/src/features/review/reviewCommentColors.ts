import type { ColorValue } from "react-native";
import { useUniwindTheme } from "../../lib/useUniwindTheme";

export interface ReviewCommentColors {
  readonly background: ColorValue;
  readonly border: ColorValue;
  readonly mutedBackground: ColorValue;
  readonly text: ColorValue;
  readonly mutedText: ColorValue;
  readonly codeBackground: ColorValue;
}

export function useReviewCommentColors(): ReviewCommentColors {
  const theme = useUniwindTheme();

  return {
    background: theme["--color-card"],
    border: theme["--color-border"],
    mutedBackground: theme["--color-subtle"],
    text: theme["--color-foreground"],
    mutedText: theme["--color-foreground-muted"],
    codeBackground: theme["--color-md-code-bg"],
  };
}
