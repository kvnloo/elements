import * as Schema from "effect/Schema";
import * as Haptics from "expo-haptics";

import { copyImageToClipboard } from "./nativeShareImage";

export class CopyImageClipboardWriteError extends Schema.TaggedError<CopyImageClipboardWriteError>()(
  "CopyImageClipboardWriteError",
  {
    target: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to copy ${this.target} to the clipboard as an image.`;
  }
}

export class CopyImageHapticFeedbackError extends Schema.TaggedError<CopyImageHapticFeedbackError>()(
  "CopyImageHapticFeedbackError",
  {
    target: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to trigger haptic feedback after copying ${this.target} as an image.`;
  }
}

interface CopyImageWithHapticOptions {
  readonly target?: string;
}

/**
 * `copyTextWithHaptic` for images: writes the PNG (a file URI, or a promise of one while the
 * card is still being drawn) to the clipboard, and taps once the image is there.
 */
export async function tryCopyImageWithHaptic(
  fileUri: string | Promise<string>,
  options: CopyImageWithHapticOptions = {},
): Promise<boolean> {
  const target = options.target ?? "image";
  try {
    await copyImageToClipboard(await fileUri);
  } catch (cause) {
    const error = new CopyImageClipboardWriteError({ target, cause });
    console.error(error.message, { _tag: error._tag, target, stack: error.stack });
    return false;
  }
  void (async () => {
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (cause) {
      const error = new CopyImageHapticFeedbackError({ target, cause });
      console.error(error.message, { _tag: error._tag, target, stack: error.stack });
    }
  })();
  return true;
}

export function copyImageWithHaptic(
  fileUri: string | Promise<string>,
  options: CopyImageWithHapticOptions = {},
): void {
  void tryCopyImageWithHaptic(fileUri, options);
}
