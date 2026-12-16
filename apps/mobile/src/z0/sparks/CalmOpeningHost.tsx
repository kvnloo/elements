import { setComposerDraftText } from "../../state/use-composer-drafts";
import { useLaunchSettled } from "../../lib/launchSettled";
import { HOME_COMPOSER_DRAFT_KEY } from "../composer/homeComposerIntent";
import { z0Haptics } from "../gestures/z0Haptics";
import { CalmSparkCanvas } from "./CalmSparkCanvas";
import { selectActiveSpark } from "./sparkContextStore";
import { cardToSparkItem } from "./zerSparks";
import { useZerSparks } from "./useZerSparks";

/**
 * Wires the calm opening canvas to the z0live Sparks feed. Elements decides nothing: it renders what
 * the broker returns, seeds the composer from the chosen card, and reports what the owner did.
 */
export function CalmOpeningHost(props: {
  readonly bottomClearance: number;
  readonly threadCount: number;
  readonly onRevealThreads: () => void;
}) {
  // The canvas stays calm until the first fetch settles, so waiting for the launch latch changes no
  // layout: the broker fetch and its pairing read just no longer compete with the first paint.
  const { feed, settled, refresh, report } = useZerSparks(useLaunchSettled());

  return (
    <CalmSparkCanvas
      feed={feed}
      settled={settled}
      bottomClearance={props.bottomClearance}
      threadCount={props.threadCount}
      onRevealThreads={props.onRevealThreads}
      onExpand={(hero, cards) =>
        report({ sparkId: hero.id, event: "expand", cardIds: cards.map((card) => card.id) })
      }
      onChooseCard={(card, position, cards) => {
        z0Haptics.confirm();
        const visible = cards.map((candidate) => candidate.id);
        report({ sparkId: card.id, event: "tap", position, cardIds: visible });
        selectActiveSpark(cardToSparkItem(card, new Date().toISOString()), card.seedPrompt);
        setComposerDraftText(HOME_COMPOSER_DRAFT_KEY, card.seedPrompt);
        report({ sparkId: card.id, event: "seed", position, cardIds: visible });
      }}
      onDismissCard={(card, position) => {
        report({ sparkId: card.id, event: "dismiss", position });
        // The broker hides dismissed ids per device; refetch so the next open is in sync.
        setTimeout(refresh, 600);
      }}
    />
  );
}
