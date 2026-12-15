import { useEffect, useRef, useState } from 'react';
import { Avatar, initialOf, partnerFill } from '../components/Avatar';
import { GalaxyRing } from '../components/GalaxyRing';
import { SPACE_STARS, Stars } from '../components/Stars';
import { useFitScale } from '../components/useFitScale';
import { copy } from '../content';
import { personLabel } from '../services/validation';
import type { PersonRef } from '../types';

type Phase = 'launch' | 'galaxy' | 'match' | 'reveal';

/** Timeline of the matching sequence, in milliseconds (DESIGN.md §3.6). */
export const MATCH_TIMELINE = { galaxy: 1500, match: 4400, reveal: 6400, end: 8000 } as const;

const RAYS = Array.from({ length: 16 }, (_, i) => ({
  angle: i * 22.5 + (i % 2) * 9,
  delay: ((i % 5) * 0.08).toFixed(2),
}));

const [EYEBROW_HE, EYEBROW_EN] = copy.matching.eyebrow.split(' · ');
const CARD_TAG = copy.brand.lockup.toUpperCase();

interface MatchSequenceProps {
  me: PersonRef;
  photo: string | null;
  partners: PersonRef[];
  onDone(): void;
}

/**
 * "Galaxy of cards": the participant's card joins a galaxy of anonymous cards,
 * then a link forms with the partner(s). Plays once, can be skipped, and is not
 * mounted at all under prefers-reduced-motion. Only the participant's own card
 * and their partners are named.
 */
export function MatchSequence({ me, photo, partners, onDone }: MatchSequenceProps) {
  const [phase, setPhase] = useState<Phase>('launch');
  const scale = useFitScale(390, 800, 1.3);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase('galaxy'), MATCH_TIMELINE.galaxy),
      setTimeout(() => setPhase('match'), MATCH_TIMELINE.match),
      setTimeout(() => setPhase('reveal'), MATCH_TIMELINE.reveal),
      setTimeout(() => done.current(), MATCH_TIMELINE.end),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  const trio = partners.length > 1;
  const docked = phase === 'match' || phase === 'reveal';
  const selfShift = docked ? (trio ? 'translate(0px, -64px)' : 'translate(62px, 0px)') : 'translate(0px, 0px)';
  const beams = trio
    ? ['M385 660 C 340 600, 300 520, 259 474', 'M5 120 C 40 260, 90 400, 131 474']
    : ['M365 100 C 300 170, 200 260, 133 400'];
  const partnerSlots = trio
    ? [
        { arrive: 'g-arrive-a', final: 'translate(64px, 74px)' },
        { arrive: 'g-arrive-b', final: 'translate(-64px, 74px)' },
      ]
    : [{ arrive: 'g-arrive-p', final: 'translate(-62px, 0px)' }];

  return (
    <div className="pz-match" data-phase={phase}>
      <Stars stars={SPACE_STARS} className="pz-match__stars" />
      <div className="pz-match__top">
        <span className="pz-match__eyebrow">
          {EYEBROW_HE} · <bdi dir="ltr">{EYEBROW_EN}</bdi>
        </span>
        <button type="button" className="p-btn pz-match__skip" onClick={() => done.current()}>
          {copy.matching.skip}
        </button>
      </div>

      <div className="pz-match__stage" aria-hidden="true" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div className="g-nebula pz-match__nebula" />
        {phase === 'launch' &&
          RAYS.map((ray) => (
            <div key={ray.angle} className="g-ray" style={{ transform: `rotate(${ray.angle}deg)` }}>
              <span className="g-streak" style={{ animationDelay: `${ray.delay}s` }} />
            </div>
          ))}

        {phase !== 'launch' && (
          <div className={`g-rings ${docked ? 'dim' : ''}`.trim()}>
            <div className="g-rings-in">
              <div className="g-ell">
                <GalaxyRing count={7} radius={112} offset={20} duration={24} />
                <GalaxyRing count={11} radius={166} duration={34} reverse />
              </div>
            </div>
          </div>
        )}

        {phase === 'match' && (
          <svg className="g-beam g-beam-fade pz-match__beam" width="390" height="800" viewBox="0 0 390 800" fill="none">
            {beams.map((d) => (
              <path key={d} className="p-draw" pathLength={1} d={d} stroke="#EACE94" strokeWidth="1.6" strokeLinecap="round" />
            ))}
          </svg>
        )}

        <div className="g-dock pz-match__anchor" style={{ transform: selfShift }}>
          <div className="g-launch pz-match__anchor-inner">
            <div className="pz-minicard">
              <div className="p-sheen" />
              <Avatar name={me.name} size={48} photo={photo} />
              <span className="pz-minicard__name">{me.name}</span>
              <span dir="ltr" className="pz-minicard__tag">
                {CARD_TAG}
              </span>
            </div>
          </div>
        </div>

        {docked &&
          partners.slice(0, 2).map((partner, index) => (
            <div key={partner.shortCode} className={`${partnerSlots[index].arrive} pz-match__anchor`} style={{ transform: partnerSlots[index].final }}>
              <div className="pz-minicard">
                <span className="pz-minicard__avatar" style={{ background: partnerFill(partner.name) }}>
                  {initialOf(partner.name)}
                </span>
                <span className="pz-minicard__name">{partner.name}</span>
                <span dir="ltr" className="pz-minicard__tag">
                  {partner.showCode ? `CODE ${partner.shortCode}` : CARD_TAG}
                </span>
              </div>
            </div>
          ))}

        {phase === 'reveal' && (
          <>
            <div className="pz-match__shock" style={{ transform: trio ? 'translate(0px, 20px)' : undefined }}>
              <span className="g-shock" />
              <span className="g-shock s2" />
            </div>
            <div className="g-flash pz-match__flash" />
          </>
        )}
      </div>

      <div className="pz-match__captions" aria-live="polite">
        {phase === 'launch' && <span className="p-rise pz-match__caption pz-match__caption--lg">{copy.matching.launch}</span>}
        {phase === 'galaxy' && (
          <>
            <span className="p-rise pz-match__caption">{copy.matching.galaxy}</span>
            <span className="p-rise p-d3 pz-match__sub">{copy.matching.galaxySub}</span>
          </>
        )}
        {phase === 'match' && (
          <>
            <span className="p-rise pz-match__found">{copy.matching.match}</span>
            <span className="p-rise p-d2 pz-match__names">
              {partners.map((partner, index) => (
                <span key={partner.shortCode}>
                  {index > 0 && ' ו'}
                  <bdi>{personLabel(partner)}</bdi>
                </span>
              ))}
            </span>
          </>
        )}
        {phase === 'reveal' && <span className="p-shine p-pop pz-match__reveal">{copy.matching.reveal}</span>}
      </div>
    </div>
  );
}
