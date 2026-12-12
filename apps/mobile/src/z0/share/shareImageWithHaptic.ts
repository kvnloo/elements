import * as Schema from "effect/Schema";
import * as Haptics from "expo-haptics";
import { shareAsync, type SharingOptions } from "expo-sharing";

import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { shareFileFromSource } from "../../lib/shareFileFromSource";

export class ShareImageError extends Schema.TaggedError<ShareImageError>()("ShareImageError", {
  target: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Failed to share ${this.target} as an image.`;
  }
}

export class ShareImageHapticFeedbackError extends Schema.TaggedError<ShareImageHapticFeedbackError>()(
  "ShareImageHapticFeedbackError",
  {
    target: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to trigger haptic feedback before sharing ${this.target} as an image.`;
  }
}

interface ShareImageWithHapticOptions {
  readonly target?: string;
  /** Title for the share sheet; Android shows it, iOS ignores it. */
  readonly dialogTitle?: string;
  /** Where the share started, so iOS can anchor its popover. */
  readonly sourceIdentifier?: string;
}

/** Taps, then opens the system share sheet for the PNG once it is ready. */
export async function tryShareImageWithHaptic(
  fileUri: string | Promise<string>,
  options: ShareImageWithHapticOptions = {},
): Promise<boolean> {
  const target = options.target ?? "image";
  void (async () => {
    try {
      await Haptics.selectionAsync();
    } catch (cause) {
      const error = new ShareImageHapticFeedbackError({ target, cause });
      console.error(error.message, { _tag: error._tag, target, stack: error.stack });
    }
  })();
  let endHandoff: (() => void) | null = null;
  try {
    const uri = await fileUri;
    const sharing: SharingOptions = {
      mimeType: "image/png",
      UTI: "public.png",
      ...(options.dialogTitle ? { dialogTitle: options.dialogTitle } : {}),
    };
    endHandoff = beginForegroundHandoff();
    if (options.sourceIdentifier) {
      await shareFileFromSource(uri, sharing, options.sourceIdentifier);
    } else {
      await shareAsync(uri, sharing);
    }
    return true;
  } catch (cause) {
    const error = new ShareImageError({ target, cause });
    console.error(error.message, { _tag: error._tag, target, stack: error.stack });
    return false;
  } finally {
    endHandoff?.();
  }
}

export function shareImageWithHaptic(
  fileUri: string | Promise<string>,
  options: ShareImageWithHapticOptions = {},
): void {
  void tryShareImageWithHaptic(fileUri, options);
}
