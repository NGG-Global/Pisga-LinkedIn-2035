import { SecondaryButton } from '../components/Buttons';
import { CloseIcon } from '../components/icons';
import { ProfileCard } from '../components/ProfileCard';
import { useModal } from '../components/useModal';
import { copy, extraCopy, fill } from '../content';
import type { Answers, PersonRef } from '../types';

interface CardLightboxProps {
  me: PersonRef;
  photo: string | null;
  answers: Answers;
  counts: { joined: number; submitted: number } | null;
  /** The draw happened while the card was open. `solo` when no partner was found. */
  ready: false | 'matched' | 'solo';
  onClose(): void;
  /** Leaves the card and continues to the result. */
  onContinue(): void;
}

/**
 * The participant's own card before the draw. It opens OVER the waiting screen
 * so the waiting state stays visible, and it never closes itself under the user:
 * when the draw happens the banner changes and offers a button.
 */
export function CardLightbox({ me, photo, answers, counts, ready, onClose, onContinue }: CardLightboxProps) {
  const ref = useModal<HTMLDivElement>(true, onClose);
  const countsText = counts ? fill(copy.waiting.counts, { ready: counts.submitted, joined: counts.joined }) : null;
  return (
    <div ref={ref} className="p-fade pz-lightbox" role="dialog" aria-modal="true" aria-labelledby="lb-title" tabIndex={-1}>
      <div className={`pz-lightbox__bar ${ready ? 'pz-lightbox__bar--ready' : ''}`.trim()}>
        {ready ? (
          <>
            <span role="alert" className="pz-lightbox__ready-title">
              {ready === 'solo' ? extraCopy.lightbox.readyTitleSolo : copy.lightbox.readyTitle}
            </span>
            <button type="button" className="p-btn p-pop pz-lightbox__go" onClick={onContinue}>
              {ready === 'solo' ? extraCopy.lightbox.readyButtonSolo : copy.lightbox.readyButton}
            </button>
          </>
        ) : (
          <>
            <span className="p-dot-live pz-lightbox__dot" aria-hidden="true" />
            <span role="status" className="pz-lightbox__status">
              <span className="pz-lightbox__status-title">{copy.lightbox.waitingTitle}</span>
              <span className="pz-lightbox__status-sub">
                {countsText
                  ? fill(copy.lightbox.waitingSub, { counts: countsText })
                  : copy.lightbox.waitingSub.replace('{counts} · ', '')}
              </span>
            </span>
          </>
        )}
        <button type="button" className="p-btn pz-lightbox__close" aria-label={copy.lightbox.close} onClick={onClose}>
          <CloseIcon size={18} />
        </button>
      </div>
      <div className="pz-lightbox__content">
        <h2 id="lb-title" className="pz-lightbox__heading">
          {copy.lightbox.heading}
        </h2>
        <ProfileCard name={me.name} code={me.showCode ? me.shortCode : null} photo={photo} answers={answers} showAnswers />
        <SecondaryButton onClick={onClose}>{copy.lightbox.back}</SecondaryButton>
      </div>
    </div>
  );
}
