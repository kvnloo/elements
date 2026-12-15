/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated proof surface; English-only. */
import { File, Paths } from "expo-file-system";
import { lazy, Suspense, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { PROOF_PDF_FILENAME, buildProofPdf } from "./proofPdf";

// Imported on first mount only, so a cold launch of `z0/cards` never loads PdfPreview or
// react-native-pdf-jsi.
const PdfPreview = lazy(async () => {
  const module = await import("../../components/PdfPreview");
  return { default: module.PdfPreview };
});

type State =
  | { readonly kind: "closed" }
  | { readonly kind: "open"; readonly uri: string }
  | { readonly kind: "error"; readonly message: string };

const BUTTON = { minHeight: 48, justifyContent: "center", paddingHorizontal: 16 } as const;

/** "Open proof PDF" writes a real one-page PDF to the cache dir and mounts the lazy PdfPreview on it. */
export function Z0GalleryProofPdf() {
  const [state, setState] = useState<State>({ kind: "closed" });

  const open = () => {
    try {
      const file = new File(Paths.cache, PROOF_PDF_FILENAME);
      file.create({ overwrite: true });
      file.write(buildProofPdf());
      setState({ kind: "open", uri: file.uri });
    } catch (cause) {
      setState({ kind: "error", message: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  return (
    <View className="gap-2">
      {state.kind === "open" ? (
        <View
          testID="z0-gallery-pdf-preview"
          accessibilityLabel="z0-gallery-pdf-preview"
          className="gap-2"
        >
          <AppText testID="z0-gallery-pdf-status" className="text-xs text-foreground-muted">
            {`proof pdf open: ${state.uri}`}
          </AppText>
          <View style={{ height: 420 }} className="overflow-hidden rounded-xl bg-card">
            <Suspense
              fallback={<AppText className="p-3 text-foreground-muted">Loading PDF…</AppText>}
            >
              <PdfPreview uri={state.uri} />
            </Suspense>
          </View>
          <Pressable
            testID="z0-gallery-close-pdf"
            accessibilityRole="button"
            accessibilityLabel="Close proof PDF"
            onPress={() => setState({ kind: "closed" })}
            style={BUTTON}
            className="rounded-xl border border-border bg-card"
          >
            <AppText className="font-t3-bold text-foreground">Close proof PDF</AppText>
          </Pressable>
        </View>
      ) : (
        <Pressable
          testID="z0-gallery-open-pdf"
          accessibilityRole="button"
          accessibilityLabel="Open proof PDF"
          onPress={open}
          style={BUTTON}
          className="rounded-xl border border-border bg-card"
        >
          <AppText className="font-t3-bold text-foreground">Open proof PDF</AppText>
        </Pressable>
      )}
      {state.kind === "error" ? (
        <AppText
          testID="z0-gallery-pdf-error"
          accessibilityRole="alert"
          className="text-sm text-destructive"
        >
          {`PDF proof failed: ${state.message}`}
        </AppText>
      ) : null}
    </View>
  );
}
