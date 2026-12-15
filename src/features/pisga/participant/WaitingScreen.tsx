import { Avatar } from '../components/Avatar';
import { SecondaryButton } from '../components/Buttons';
import { GalaxyRing } from '../components/GalaxyRing';
import { CardIcon } from '../components/icons';
import { RichText } from '../components/InfoNote';
import { copy, extraCopy, fill } from '../content';

const MAX_CARDS = 17;
const INNER_MAX = 6;

/**
 * Turns the aggregate counts into a number of anonymous mini-cards. The
 * participant's own card is the avatar in the middle, so the rings show the
 * others: capped at 17, with the ready/filling split scaled to the cap.
 */
export function galaxyLayout(counts: { joined: number; submitted: number } | null) {
  if (!counts) return { inner: INNER_MAX, outer: MAX_CARDS - INNER_MAX, ready: MAX_CARDS };
  const others = Math.max(0, counts.joined - 1);
  const readyOthers = Math.max(0, Math.min(others, counts.submitted - 1));
  const total = Math.min(others, MAX_CARDS);
  const ready = others > MAX_CARDS ? Math.round((readyOthers / others) * total) : readyOthers;
  const inner = Math.min(total, INNER_MAX);
  return { inner, outer: total - inner, ready };
}

interface WaitingGalaxyProps {
  name: string;
  photo: string | null;
  counts: { joined: number; submitted: number } | null;
}

/** Anonymous cards orbiting the participant's avatar. No names, photos or answers of others. */
export function WaitingGalaxy({ name, photo, counts }: WaitingGalaxyProps) {
  const { inner, outer, ready } = galaxyLayout(counts);
  return (
    <div className="p-rise pz-galaxy">
      <div className="g-nebula pz-galaxy__nebula" aria-hidden="true" />
      <div className="pz-galaxy__stage" aria-hidden="true">
        <div className="g-ell">
          {inner > 0 && <GalaxyRing count={inner} radius={70} offset={15} duration={24} small waitingFrom={ready} />}
          {outer > 0 && (
            <GalaxyRing count={outer} radius={126} duration={34} reverse small waitingFrom={Math.max(0, ready - inner)} />
          )}
        </div>
        <div className="pz-galaxy__centre">
          <span className="p-ping pz-galaxy__ping" />
          <span className="p-ping late pz-galaxy__ping" />
          <Avatar name={name} size={64} photo={photo} className="pz-galaxy__avatar" />
        </div>
      </div>
      {counts && (
        <div className="pz-galaxy__legend">
          <span role="status" className="pz-galaxy__counts">
            <span className="p-dot-live pz-galaxy__dot" aria-hidden="true" />
            {fill(copy.waiting.counts, { ready: counts.submitted, joined: counts.joined })}
          </span>
          <span className="pz-galaxy__keys" aria-hidden="true">
            <span>
              <i className="pz-galaxy__key pz-galaxy__key--ready" />
              {copy.waiting.legendReady}
            </span>
            <span>
              <i className="pz-galaxy__key pz-galaxy__key--filling" />
              {copy.waiting.legendFilling}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}

interface WaitingScreenProps extends WaitingGalaxyProps {
  reconnecting: boolean;
  onOpenCard(): void;
}

export function WaitingScreen({ name, photo, counts, reconnecting, onOpenCard }: WaitingScreenProps) {
  return (
    <main className="p-fade pz-waiting">
      <WaitingGalaxy name={name} photo={photo} counts={counts} />
      <h1 className="p-rise p-d2 pz-waiting__title">{copy.waiting.title}</h1>
      <RichText className="p-rise p-d3 pz-waiting__body" text={copy.waiting.body} />
      <SecondaryButton className="p-rise p-d4" onClick={onOpenCard}>
        <CardIcon size={18} />
        {copy.waiting.openCard}
      </SecondaryButton>
      {reconnecting && (
        <p role="status" className="pz-waiting__reconnect">
          {extraCopy.state.reconnecting}
        </p>
      )}
    </main>
  );
}
