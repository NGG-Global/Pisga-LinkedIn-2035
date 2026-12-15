import { copy, extraCopy, fill } from '../content';
import { Avatar } from './Avatar';
import { PersonIcon, QuestionIcon } from './icons';
import { Lockup } from './Lockup';

interface ProfileCardProps {
  name: string;
  /** Short code, shown only when another participant has the same name. */
  code?: string | null;
  photo?: string | null;
  answers?: readonly string[];
  showAnswers?: boolean;
  showProgress?: boolean;
  /** Number of filled answers, 0-4. */
  progress?: number;
}

const SECTION_DELAYS = ['p-d4', 'p-d5', 'p-d6', 'p-d7'];
const [SESSION_PREFIX, SESSION_NAME] = copy.brand.sessionLine.split(' · ');

/** The participant's own "LinkedIn 2035" card. Read-only: an original design. */
export function ProfileCard({
  name,
  code,
  photo,
  answers = [],
  showAnswers = true,
  showProgress = false,
  progress = 0,
}: ProfileCardProps) {
  const done = Math.max(0, Math.min(4, progress));
  return (
    <article className="p-card-in pz-profile" aria-label={extraCopy.common.cardLabel}>
      <div className="pz-profile__banner">
        <img className="p-drift" src={`${import.meta.env.BASE_URL}brand/summit-hero.webp`} alt="" aria-hidden="true" />
        <div className="pz-profile__banner-fade" aria-hidden="true" />
        <Lockup className="pz-profile__lockup" />
        <div className="pz-profile__corner">{copy.brand.cardCorner}</div>
      </div>
      <div className="p-sheen" aria-hidden="true" />
      <div className="pz-profile__body">
        <div className="pz-profile__head">
          <Avatar
            name={name}
            size={96}
            photo={photo}
            photoAlt={fill(copy.photo.cardAlt, { name })}
            className="p-pop p-d3 pz-profile__avatar"
          />
          <span className="p-rise p-d4 pz-profile__chip">
            <PersonIcon size={14} />
            {copy.card.chip}
          </span>
        </div>
        <div className="p-rise p-d4 pz-profile__identity">
          <div className="pz-profile__name-row">
            <h2 className="pz-profile__name">
              <bdi>{name}</bdi>
            </h2>
            {code && (
              <span dir="ltr" className="pz-code pz-code--card">
                · {code}
              </span>
            )}
          </div>
          <p className="pz-profile__programme">{copy.brand.programmeLine}</p>
          <p className="pz-profile__session">
            {SESSION_PREFIX} · <bdi dir="ltr">{SESSION_NAME}</bdi>
          </p>
        </div>

        {showProgress && (
          <div className="p-rise p-d5 pz-profile__progress">
            <div className="pz-profile__progress-row">
              <span>{copy.card.progressLabel}</span>
              <span aria-live="polite" className="pz-profile__progress-count">
                {fill(copy.card.progress, { done })}
              </span>
            </div>
            <div className="pz-profile__segments" aria-hidden="true">
              {[0, 1, 2, 3].map((index) => (
                <div key={index} className="pz-profile__segment">
                  <div className="p-bar" style={{ width: index < done ? '100%' : '0%' }} />
                </div>
              ))}
            </div>
          </div>
        )}

        {showAnswers && (
          <div className="pz-profile__sections">
            {copy.card.questions.map((question, index) => {
              const answer = (answers[index] ?? '').trim();
              return (
                <section key={question.eyebrow} className={`p-rise ${SECTION_DELAYS[index]} pz-profile__section`}>
                  <div className="pz-profile__icon" aria-hidden="true">
                    <QuestionIcon index={index} size={20} />
                  </div>
                  <div className="pz-profile__qa">
                    <bdi dir="ltr" className="pz-profile__eyebrow">
                      {question.eyebrow}
                    </bdi>
                    <h3 className="pz-profile__question">{question.title}</h3>
                    <p className={`pz-profile__answer ${answer ? '' : 'pz-profile__answer--empty'}`.trim()}>
                      {answer || copy.card.emptyAnswer}
                    </p>
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </article>
  );
}
