import { FilePasswordPrompt } from "../features/files/FilePasswordPrompt";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";
import { msg, useGT } from "gt-react-native";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentProps,
  type ComponentType,
} from "react";
import { View } from "react-native";

import { FilePreviewLoading, FilePreviewNotice } from "../features/files/FilePreviewFeedback";
import { pdfInitialPage, pdfLinkUrl, preparePdfPreview } from "../lib/pdfPreview";
import { m } from "../i18n/messages";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import { ControlPill } from "./ui/ControlPill";

type PdfProps = ComponentProps<typeof import("react-native-pdf-jsi").default>;

// The Pdf view's JS loads on first PDF open, not at app start. A failed import takes the same
// onError path as a PDF that cannot be rendered.
const Pdf = lazy(async (): Promise<{ default: ComponentType<PdfProps> }> =>
  import("react-native-pdf-jsi").then(
    (module) => ({ default: module.default }),
    () => ({ default: PdfModuleFailed }),
  ),
);

function PdfModuleFailed(props: PdfProps) {
  // PdfPreviewSession's onError ignores its argument, so the loose type is safe here.
  const onError = props.onError as ((error: unknown) => void) | undefined;
  useEffect(() => {
    onError?.(new Error("react-native-pdf-jsi failed to load"));
  }, [onError]);
  return null;
}

const preparedPdfAtom = Atom.family((uri: string) =>
  Atom.make(
    // The downloaded copy lives as long as a viewer reads it; Retry refreshes the atom,
    // which closes the scope and discards the copy before downloading again. Acquisition
    // stays interruptible so closing the viewer aborts the download.
    Effect.acquireRelease(
      Effect.tryPromise({
        try: (signal) => {
          const prepared = preparePdfPreview(uri, signal);
          // An interrupt can land after the copy exists but before acquireRelease owns it.
          signal.addEventListener("abort", () => {
            void prepared.then(
              (file) => file?.dispose(),
              () => undefined,
            );
          });
          return prepared;
        },
        catch: (cause) =>
          cause instanceof Error
            ? (errorDisplayMessage(cause, m) ?? cause.message)
            : m(msg("The PDF could not be loaded.")),
      }).pipe(
        Effect.filterOrElse(
          (file) => file !== null,
          () => Effect.interrupt,
        ),
        Effect.interruptible,
      ),
      (file) => Effect.sync(file.dispose),
    ),
  ).pipe(Atom.withLabel(`android-pdf-preview:${uri}`)),
);

export function PdfPreview(props: { readonly uri: string }) {
  return <PdfPreviewSession key={props.uri} uri={props.uri} />;
}

function PdfPreviewSession(props: { readonly uri: string }) {
  const gt = useGT();
  const atom = preparedPdfAtom(props.uri);
  const prepared = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  // A render failure belongs to the downloaded copy that failed; Retry replaces it.
  const [unrenderable, setUnrenderable] = useState<unknown>(null);
  const file = prepared._tag === "Success" && !prepared.waiting ? prepared.value : null;
  const [challenge, setChallenge] = useState<{ file: typeof file; incorrect: boolean } | null>(
    null,
  );
  const [attempt, setAttempt] = useState<{ file: typeof file; password: string } | null>(null);
  const error =
    file !== null && unrenderable === file
      ? gt`The PDF could not be rendered. It may be damaged.`
      : prepared._tag === "Failure" && !prepared.waiting
        ? Option.getOrElse(AsyncResult.error(prepared), () => gt`The PDF could not be loaded.`)
        : null;
  const localUri = file?.uri ?? null;

  if (error) {
    return (
      <View className="flex-1 gap-4 bg-card">
        <FilePreviewNotice title={gt`Could not load PDF`}>{error}</FilePreviewNotice>
        <View className="items-center">
          <ControlPill label={gt`Try again`} variant="pill" onPress={refresh} />
        </View>
      </View>
    );
  }
  if (localUri === null)
    return <FilePreviewLoading message={gt`Loading PDF...`} background="card" />;

  return (
    <View className="flex-1 bg-card">
      {challenge !== null && challenge.file === file ? (
        <FilePasswordPrompt
          incorrect={challenge.incorrect}
          onSubmit={(password) => {
            setAttempt({ file, password });
            setChallenge(null);
          }}
        />
      ) : (
        <Suspense fallback={<FilePreviewLoading message={gt`Loading PDF...`} background="card" />}>
          <Pdf
            password={attempt?.file === file ? attempt?.password : undefined}
            onPasswordRequired={({ incorrect }) => {
              setAttempt(null);
              setChallenge({ file, incorrect });
            }}
            source={{ uri: localUri }}
            initialPage={pdfInitialPage(props.uri) - 1}
            enableAnnotationRendering
            enableDoubleTapZoom
            onLinkPress={({ url: href }) => {
              const url = pdfLinkUrl(href, props.uri);
              if (url !== null) void tryOpenExternalUrl(url, "file-preview");
            }}
            onError={() => {
              setUnrenderable(file);
            }}
            style={{ flex: 1, width: "100%" }}
          />
        </Suspense>
      )}
    </View>
  );
}
