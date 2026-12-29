import type { CollaboratorProfile, DraftDmResult, SocialAccountLink } from "@t3tools/contracts";
import {
  bestWarmPath,
  buildDraftRequest,
  collaborationLinks,
  defaultDmPlatform,
  dmPlatforms,
  draftHref,
  formatFollowers,
  hasWavelengthStrip,
  isContactBlocked,
  providerLabel,
  reciprocityLabel,
  reciprocityTone,
  replyLinks,
  safeExternalHref,
  visibleAccounts,
  warmPathLabel,
} from "@t3tools/client-runtime/state/social-logic";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useState } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { socialEnvironment } from "~/state/social";
import { useAtomCommand } from "~/state/use-atom-command";
import { useEnvironmentQuery } from "~/state/query";

import { canShareWithGuestAtom } from "../chat/guestShareAvailability";
import { openGuestShareDialog } from "../chat/guestShareDialogState";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import type { CollaboratorContextValue } from "./CollaboratorContext";

const TONE_VARIANT = {
  good: "success",
  caution: "warning",
  blocked: "error",
  neutral: "outline",
} as const;

function Pill({ account, onOpen }: { account: SocialAccountLink; onOpen: (url: string) => void }) {
  const href = safeExternalHref(account.url);
  if (href === null) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex"
      onClick={(event) => {
        event.preventDefault();
        onOpen(href);
      }}
    >
      <Badge variant="outline" render={<span />}>
        {providerLabel(account.provider)}
        {account.handle ? ` · ${account.handle}` : ""}
      </Badge>
    </a>
  );
}

/** Draft-only: this composes, copies and opens links. It never sends anything. */
function DraftDm({
  context,
  profile,
  login,
  blocked,
  warning,
  onOpen,
}: {
  context: CollaboratorContextValue;
  profile: CollaboratorProfile;
  login: string;
  blocked: boolean;
  warning: string | null;
  onOpen: (url: string) => void;
}) {
  const platforms = dmPlatforms(profile.socialAccounts);
  const [provider, setProvider] = useState(
    () => defaultDmPlatform(profile.socialAccounts)?.provider,
  );
  const account = platforms.find((entry) => entry.provider === provider) ?? platforms[0] ?? null;
  const draft = useAtomCommand(socialEnvironment.draftDm, { reportFailure: false });
  const [result, setResult] = useState<DraftDmResult | null>(null);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const accountKey = JSON.stringify([
    context.environmentId,
    login,
    account?.provider,
    account?.url,
    context.subject,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches a draft from the server when the person picks a platform; the request is external sync, not derived state
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- rebuilt only when the person picks another platform
    if (account === null || blocked) return;
    let cancelled = false;
    void draft({
      environmentId: context.environmentId,
      input: buildDraftRequest({
        login,
        displayName: profile.profile?.name ?? null,
        account,
        subject: context.subject,
      }),
    }).then((outcome) => {
      if (cancelled) return;
      setStatus(null);
      if (outcome._tag === "Success") {
        setResult(outcome.value);
        setText(outcome.value.draft);
      } else {
        setStatus("Draft unavailable. Refresh the profile to check outreach status.");
      }
    });
    return () => {
      cancelled = true;
    };
    // The draft is rebuilt only when the person picks another platform.
  }, [accountKey, blocked]);

  if (account === null) return null;
  if (blocked)
    return (
      <p role="alert" className="text-xs text-destructive">
        {warning}
      </p>
    );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Draft copied.");
    } catch {
      setStatus("Copy failed. Select the text and copy it by hand.");
    }
  };
  const deepLink = draftHref(result?.deepLink, text);
  const beeper = draftHref(result?.beeperUri, text, true);
  const activeWarning = result?.reciprocityWarning ?? warning;

  return (
    <section className="flex flex-col gap-2 border-t pt-3" aria-label="Draft DM">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-foreground">Draft DM</h3>
        <select
          aria-label="Platform"
          className="rounded-md border bg-background px-1.5 py-0.5 text-xs"
          value={account.provider}
          onChange={(event) => {
            setResult(null);
            setText("");
            setStatus(null);
            setProvider(event.target.value as typeof provider);
          }}
        >
          {platforms.map((entry) => (
            <option key={entry.provider} value={entry.provider}>
              {providerLabel(entry.provider)}
            </option>
          ))}
        </select>
      </div>
      {activeWarning ? (
        <p
          role="alert"
          className={`rounded-md px-2 py-1 text-xs ${blocked ? "bg-destructive/8 text-destructive-foreground" : "bg-warning/8 text-warning-foreground"}`}
        >
          {activeWarning}
        </p>
      ) : null}
      <Textarea
        aria-label="Draft message"
        size="sm"
        rows={4}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant="outline" onClick={() => void copy()}>
          Copy Draft
        </Button>
        {deepLink ? (
          <Button size="xs" variant="outline" onClick={() => onOpen(deepLink)}>
            Open in {providerLabel(account.provider)}
          </Button>
        ) : null}
        {beeper ? (
          <Button size="xs" variant="outline" render={<a href={beeper} />}>
            Open in Beeper
          </Button>
        ) : null}
      </div>
      <p className="text-3xs text-muted-foreground" aria-live="polite">
        {status ?? "Nothing is sent. You review and send it yourself."}
      </p>
    </section>
  );
}

export function CollaboratorCard({
  context,
  login,
  fallbackName,
}: {
  context: CollaboratorContextValue;
  login: string;
  fallbackName?: string | null;
}) {
  const openLink = useOpenLink(context.threadRef);
  const query = useEnvironmentQuery(
    socialEnvironment.collaboratorProfile({
      environmentId: context.environmentId,
      input: {
        login,
        ...(context.subject.repositoryFullName
          ? { repositoryFullName: context.subject.repositoryFullName }
          : {}),
      },
    }),
  );
  const canShare = useAtomValue(canShareWithGuestAtom(context.environmentId));
  const open = (url: string) => void openLink(url).catch(console.error);
  const canOperate = useAtomValue(socialEnvironment.draftDm.permissionAtom(context.environmentId));
  const data = canOperate ? query.data : null;
  const profile = data?.profile ?? null;
  const reciprocityState = data?.reciprocity?.state;
  const blocked = isContactBlocked(reciprocityState);
  const warning =
    reciprocityTone(reciprocityState) === "neutral" || reciprocityTone(reciprocityState) === "good"
      ? null
      : (data?.reciprocity?.detail ??
        (blocked
          ? "Wavelength has stopped outreach."
          : "Cooldown: you reached out recently. Consider waiting before messaging again."));
  const replies = replyLinks(data?.owedThreads);
  const warm = bestWarmPath(data?.warmPaths);
  const sponsorsUrl = safeExternalHref(profile?.sponsorsUrl);

  return (
    <div className="flex w-full flex-col gap-3 p-3 text-sm" data-testid="collaborator-card">
      <header className="flex items-start gap-3">
        {profile?.avatarUrl ? (
          <img alt="" src={profile.avatarUrl} className="size-12 shrink-0 rounded-full bg-muted" />
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-foreground">
            {profile?.name || fallbackName || login}
          </p>
          <p className="truncate text-xs text-muted-foreground">@{login}</p>
          {profile?.status ? (
            <p className="truncate text-xs text-muted-foreground">
              {profile.status.emoji ?? ""} {profile.status.message ?? ""}
            </p>
          ) : null}
        </div>
      </header>

      {query.isPending && data === null ? (
        <p className="text-xs text-muted-foreground">Loading profile…</p>
      ) : null}
      {query.error && data === null ? (
        <p className="text-xs text-muted-foreground">Profile unavailable right now.</p>
      ) : null}

      {profile?.bio ? <p className="text-xs text-foreground">{profile.bio}</p> : null}
      {profile ? (
        <p className="text-xs text-muted-foreground">
          {[profile.company, profile.location, `${formatFollowers(profile.followers)} followers`]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}

      {replies.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">Replies you owe</h3>
          {replies.map(({ href, label }) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="break-words text-xs underline underline-offset-2"
              onClick={(event) => {
                event.preventDefault();
                open(href);
              }}
            >
              {label}
            </a>
          ))}
        </section>
      ) : null}
      {data && hasWavelengthStrip(data) ? (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="wavelength-strip">
          {warm ? <Badge variant="info">{warmPathLabel(warm)}</Badge> : null}
          {data.reciprocity ? (
            <Badge variant={TONE_VARIANT[reciprocityTone(data.reciprocity.state)]}>
              {reciprocityLabel(data.reciprocity.state)}
            </Badge>
          ) : null}
          {(data.activeRepos ?? []).slice(0, 3).map((repo) => (
            <Badge key={repo} variant="outline">
              {repo}
            </Badge>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {data
          ? visibleAccounts(data.socialAccounts).map((account) => (
              <Pill key={`${account.provider}:${account.url}`} account={account} onOpen={open} />
            ))
          : null}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {collaborationLinks(data).map(({ label, href }) => (
          <Button
            key={label}
            size="xs"
            variant="outline"
            render={<a href={href} target="_blank" rel="noopener noreferrer" />}
          >
            {label}
          </Button>
        ))}
        {sponsorsUrl ? (
          <Button size="xs" variant="outline" onClick={() => open(sponsorsUrl)}>
            Sponsor
          </Button>
        ) : null}
        {context.threadRef !== null && canShare && data && !blocked ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              if (context.threadRef !== null) openGuestShareDialog(context.threadRef);
            }}
          >
            Pair in Guest Thread
          </Button>
        ) : null}
      </div>

      {data ? (
        <DraftDm
          context={context}
          profile={data}
          login={login}
          blocked={blocked}
          warning={warning}
          onOpen={open}
        />
      ) : null}
    </div>
  );
}
