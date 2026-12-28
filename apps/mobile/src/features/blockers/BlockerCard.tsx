/* oxlint-disable t3code/no-untranslated-copy -- Elements' own screens are English only. */
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  appendUnsentAnswers,
  questionAnswerModel,
  seedUserInputDraftAnswers,
  type PendingBlocker,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { readThreadShell, useProject } from "../../state/entities";
import {
  questionAttachmentDraftKey,
  questionAttachmentPreparationAtom,
} from "../../state/question-attachments";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  composerDraftsAtom,
  getComposerDraftSnapshot,
  setComposerDraftText,
} from "../../state/use-composer-drafts";
import {
  collectAnsweredRequestDrafts,
  setUserInputDraftCustomAnswer,
  setUserInputDraftOption,
  userInputDraftsByRequestKeyAtom,
} from "../../state/use-selected-thread-requests";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";
import { QuestionText } from "../threads/PendingUserInputCard";
import { canSwipeAnswers } from "./blocker-deck";
import { SwipeCard, type SwipeAction } from "./SwipeCard";

type BlockerOf<Kind extends PendingBlocker["kind"]> = Extract<
  PendingBlocker,
  { readonly kind: Kind }
>;

interface CardProps<Kind extends PendingBlocker["kind"]> {
  readonly blocker: BlockerOf<Kind>;
  readonly onHandled: (key: string) => void;
  readonly onSkip: (key: string) => void;
}

export function BlockerCard(props: CardProps<PendingBlocker["kind"]>) {
  const { blocker } = props;
  switch (blocker.kind) {
    case "approval":
      return <ApprovalBlocker {...props} blocker={blocker} />;
    case "question":
      return <QuestionBlocker {...props} blocker={blocker} />;
    case "thread":
      return <ThreadBlocker {...props} blocker={blocker} />;
  }
}

function useOpenBlockedThread(blocker: PendingBlocker) {
  const select = useSelectWorkspaceDetail();
  return () => select({ name: "Thread", params: { ...blocker.thread } });
}

function skipAction(props: {
  readonly blocker: PendingBlocker;
  readonly onSkip: (key: string) => void;
}): SwipeAction {
  return {
    label: "Skip for now",
    tone: "neutral",
    enabled: true,
    run: () => {
      props.onSkip(props.blocker.key);
      return true;
    },
  };
}

/** What went wrong, or null when it worked or was only interrupted. */
function failureText(result: AtomCommandResult<unknown, unknown>): string | null {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error && failure.message
    ? `Not sent: ${failure.message}`
    : "Not sent. Check the connection to your computer and try again.";
}

function CardBody(props: {
  readonly blocker: PendingBlocker;
  readonly error?: string | null;
  readonly children: ReactNode;
}) {
  const { blocker } = props;
  const open = useOpenBlockedThread(blocker);
  const project = useProject({
    environmentId: blocker.thread.environmentId,
    projectId: blocker.projectId,
  });
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open thread ${blocker.title}`}
        onPress={open}
        className="min-h-14 flex-row items-center gap-3 border-b border-border-subtle px-5 py-3 active:bg-subtle"
      >
        <View className="min-w-0 flex-1">
          <Text numberOfLines={2} className="font-t3-bold text-sm text-foreground">
            {blocker.title}
          </Text>
          <Text numberOfLines={1} className="text-xs text-foreground-muted">
            {project ? `${project.title} · ` : null}
            <RelativeTime timestamp={blocker.createdAt} />
          </Text>
        </View>
        <SymbolView
          name="chevron.right"
          size={16}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
      <ScrollView
        style={{ flexShrink: 1 }}
        contentContainerClassName="gap-4 p-5"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        {props.children}
        {props.error ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-sm text-danger-foreground"
          >
            {props.error}
          </Text>
        ) : null}
      </ScrollView>
    </>
  );
}

function ApprovalBlocker(props: CardProps<"approval">) {
  const { approval, thread, key } = props.blocker;
  const open = useOpenBlockedThread(props.blocker);
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const inFlight = useRef(false);
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = canOperate && approval.responseCapability === "live";
  const offered = (decision: ProviderApprovalDecision) =>
    approval.options === undefined
      ? undefined
      : (approval.options.find((option) => option.decision === decision) ?? null);
  const accept = offered("accept");
  const decline = offered("decline");

  const decide = async (decision: ProviderApprovalDecision) => {
    if (!live || inFlight.current) return false;
    inFlight.current = true;
    setResponding(true);
    setError(null);
    const result = await respond({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, requestId: approval.requestId, decision },
    });
    inFlight.current = false;
    if (result._tag === "Success") {
      props.onHandled(key);
      return true;
    }
    setResponding(false);
    setError(failureText(result));
    return false;
  };

  return (
    <SwipeCard
      busy={responding}
      right={
        // An option that carries a warning is only taken by its button, next to the warning.
        live && accept !== null && !accept?.warning
          ? {
              label: accept?.label ?? "Allow once",
              tone: "good",
              enabled: true,
              run: () => decide("accept"),
            }
          : {
              label: live ? "Use the buttons" : "Can't answer here",
              tone: "neutral",
              enabled: false,
              run: () => false,
            }
      }
      left={
        live && decline !== null
          ? {
              label: decline?.label ?? "Decline",
              tone: "bad",
              enabled: true,
              run: () => decide("decline"),
            }
          : skipAction(props)
      }
      buttons={[
        { label: "Skip", tone: "secondary", action: () => props.onSkip(key) },
        { label: "Open thread", tone: "secondary", action: open },
      ]}
    >
      <CardBody blocker={props.blocker} error={error}>
        <PendingApprovalCard
          environmentId={thread.environmentId}
          canOperateThread={canOperate}
          approval={approval}
          respondingApprovalId={responding ? approval.requestId : null}
          onRespond={(_requestId, decision) => decide(decision)}
        />
      </CardBody>
    </SwipeCard>
  );
}

function QuestionBlocker(props: CardProps<"question">) {
  const { question: request, thread, key } = props.blocker;
  const { environmentId, threadId } = thread;
  const open = useOpenBlockedThread(props.blocker);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const project = useProject({ environmentId, projectId: props.blocker.projectId });
  const [busy, setBusy] = useState(false);
  const saved = useAtomValue(userInputDraftsByRequestKeyAtom, (drafts) => drafts[key]);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const answerable = canOperate && request.responseCapability !== "not_resumable";
  const drafts = seedUserInputDraftAnswers(request.questions, saved ?? {});
  const answers = buildPendingUserInputAnswers(request.questions, drafts);
  const swipeable = answers !== null && canSwipeAnswers(answers);
  const threadKey = scopedThreadKey(environmentId, threadId);

  // Photos on an answer are added, and must be sent, in the thread itself.
  const hasAttachments = () =>
    request.questions.some(({ id }) => {
      const draftKey = questionAttachmentDraftKey(environmentId, threadId, request.requestId, id);
      return (
        (appAtomRegistry.get(questionAttachmentPreparationAtom)[draftKey] ?? 0) > 0 ||
        (appAtomRegistry.get(composerDraftsAtom)[draftKey]?.attachments.length ?? 0) > 0
      );
    });
  const choose = (question: ThreadUserInputQuestion, value: string) => {
    if (hasAttachments()) {
      open();
      return;
    }
    const displaced = setUserInputDraftOption(key, question, value);
    if (displaced) {
      setComposerDraftText(
        threadKey,
        appendUnsentAnswers(getComposerDraftSnapshot(threadKey).text, [displaced]),
      );
    }
  };
  const settle = async (send: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    if (!answerable || inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const result = await send();
    inFlight.current = false;
    setBusy(false);
    if (result._tag !== "Success") {
      setError(failureText(result));
      return false;
    }
    props.onHandled(key);
    return true;
  };
  const submit = async () => {
    // The newest draft, not the one this card last rendered.
    const latest = buildPendingUserInputAnswers(
      request.questions,
      seedUserInputDraftAnswers(
        request.questions,
        appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[key] ?? {},
      ),
    );
    if (latest === null) return false;
    if (hasAttachments()) {
      open();
      return false;
    }
    const pick = appAtomRegistry.get(composerDraftsAtom)[threadKey]?.modelSelection;
    const sent = await settle(() =>
      respond({
        environmentId,
        input: {
          threadId,
          requestId: request.requestId,
          answers: latest,
          ...questionAnswerModel(request, readThreadShell(thread)?.modelSelection, pick),
        },
      }),
    );
    if (sent) collectAnsweredRequestDrafts(environmentId, threadId, request.requestId);
    return sent;
  };

  return (
    <SwipeCard
      busy={busy}
      right={{
        label: !answerable
          ? "Can't answer here"
          : swipeable
            ? "Send answer"
            : "Pick an answer first",
        tone: "good",
        enabled: answerable && swipeable,
        run: submit,
      }}
      left={skipAction(props)}
      buttons={[
        { label: "Skip", tone: "secondary", action: "left" },
        answerable
          ? {
              label: request.questions.length > 1 ? "Send answers" : "Send answer",
              tone: answers === null ? "secondary" : "primary",
              disabled: answers === null,
              action: "right",
            }
          : { label: "Open thread", tone: "primary", action: open },
      ]}
    >
      <CardBody blocker={props.blocker} error={error}>
        {!answerable ? (
          <Text className="text-sm text-foreground-muted">
            {canOperate
              ? "The agent that asked this has stopped, so an answer can't reach it. Open the thread to restart it."
              : "This connection may read but not answer. Pair with your computer again to answer from here."}
          </Text>
        ) : null}
        {request.questions.map((question) => {
          const draft = drafts[question.id];
          return (
            <View key={question.id} className="gap-3">
              <QuestionText
                markdown={question.question}
                environmentId={environmentId}
                threadId={threadId}
                workspaceRoot={project?.workspaceRoot ?? null}
                setDirection={undefined}
                preserveSoftBreaks
              />
              {question.header.trim() && question.header.trim() !== question.question.trim() ? (
                <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
                  {question.header}
                </Text>
              ) : null}
              {question.multiSelect ? (
                <Text className="text-sm text-foreground-muted">Pick all that apply</Text>
              ) : null}
              {question.options.length > 0 ? (
                <ListSection separated>
                  {question.options.map((option) => {
                    const value = option.value ?? option.label.trim();
                    return (
                      <AnswerOption
                        key={value}
                        label={option.label}
                        description={
                          option.description === option.label ? undefined : option.description
                        }
                        multiple={question.multiSelect}
                        selected={isPendingUserInputOptionSelected(question, draft, value)}
                        disabled={!answerable}
                        onPress={() => choose(question, value)}
                      />
                    );
                  })}
                </ListSection>
              ) : null}
              {question.allowCustomAnswer !== false ? (
                <TypedAnswer
                  value={draft?.customAnswer ?? ""}
                  only={question.options.length === 0}
                  disabled={!answerable}
                  onChangeText={(text) => setUserInputDraftCustomAnswer(key, question, text)}
                />
              ) : null}
            </View>
          );
        })}
        {request.dismissible && answerable ? (
          <Button
            label="Dismiss without answering"
            tone="text"
            onPress={() =>
              void settle(() =>
                dismiss({ environmentId, input: { threadId, requestId: request.requestId } }),
              )
            }
          />
        ) : null}
      </CardBody>
    </SwipeCard>
  );
}

function AnswerOption(props: {
  readonly label: string;
  readonly description: string | undefined;
  readonly multiple: boolean;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={props.multiple ? "checkbox" : "radio"}
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-subtle"
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" className={props.selected ? "font-t3-bold" : undefined}>
          {props.label}
        </Text>
        {props.description ? (
          <Text textRole="footnote" className="text-foreground-secondary">
            {props.description}
          </Text>
        ) : null}
      </View>
      <View className="size-6 items-center justify-center">
        {props.selected ? (
          <SymbolView
            name="checkmark"
            size={18}
            tintColorClassName="accent-primary-text"
            type="monochrome"
            weight="semibold"
          />
        ) : null}
      </View>
    </Pressable>
  );
}

function TypedAnswer(props: {
  readonly value: string;
  readonly only: boolean;
  readonly disabled: boolean;
  readonly onChangeText: (text: string) => void;
}) {
  const [typed, setTyped] = useState(props.value);
  const [revision, setRevision] = useState(0);
  // The native input keeps its own text. A draft changed elsewhere, by picking an option or in the
  // thread itself, starts a new input with that text.
  if (props.value !== typed) {
    setTyped(props.value);
    setRevision(revision + 1);
  }
  const label = props.only ? "Type your answer" : "Or type your own answer";
  return (
    <TextInput
      key={revision}
      accessibilityLabel={label}
      placeholder={label}
      defaultValue={props.value}
      multiline
      editable={!props.disabled}
      onChangeText={(text) => {
        setTyped(text);
        props.onChangeText(text);
      }}
      className="min-h-14 rounded-2xl border border-border bg-grouped-card px-4 py-3 text-base text-foreground"
    />
  );
}

function ThreadBlocker(props: CardProps<"thread">) {
  const open = useOpenBlockedThread(props.blocker);
  return (
    <SwipeCard
      right={{
        label: "Open thread",
        tone: "good",
        enabled: true,
        run: () => {
          open();
          return false;
        },
      }}
      left={skipAction(props)}
      buttons={[
        { label: "Skip", tone: "secondary", action: "left" },
        { label: "Open thread", tone: "primary", action: open },
      ]}
    >
      <CardBody blocker={props.blocker}>
        <Text textRole="body">
          {props.blocker.loading
            ? "This thread needs you. Loading what it asked…"
            : "This thread is waiting for something only you can do. Open it to see what."}
        </Text>
      </CardBody>
    </SwipeCard>
  );
}
