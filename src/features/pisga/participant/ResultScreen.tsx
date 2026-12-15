import { Avatar } from '../components/Avatar';
import { PrimaryButton, SecondaryButton } from '../components/Buttons';
import { PersonIcon } from '../components/icons';
import { copy, fill } from '../content';
import type { ParticipantState, PersonRef } from '../types';

const [TAG_HE, TAG_EN] = copy.result.partnerTag.split(' · ');
const PAIR_LINK = 'M175 2V42';
const TRIO_LINK = 'M175 2V16Q175 24 167 24H96Q86 24 86 34V42M175 16Q175 24 183 24H254Q264 24 264 34V42';

interface PartnerCardProps {
  partner: PersonRef;
  photo?: string | null;
  trio: boolean;
  animation: string;
}

/** A partner: name, short code when names collide, and avatar. Never answers. */
export function PartnerCard({ partner, photo, trio, animation }: PartnerCardProps) {
  return (
    <div className={`${animation} p-lift pz-partner ${trio ? 'pz-partner--trio' : ''}`.trim()}>
      <div className="p-sheen" aria-hidden="true" />
      <Avatar
        name={partner.name}
        size={trio ? 72 : 108}
        variant="partner"
        photo={photo}
        photoAlt={fill(copy.photo.cardAlt, { name: partner.name })}
        className="pz-partner__avatar"
      />
      <div className="pz-partner__identity">
        <span className="pz-partner__name">
          <bdi>{partner.name}</bdi>
        </span>
        {partner.showCode && (
          <bdi dir="ltr" className="pz-code">
            {partner.shortCode}
          </bdi>
        )}
      </div>
      <span className="pz-partner__tag">
        {TAG_HE} · <bdi dir="ltr">{TAG_EN}</bdi>
      </span>
    </div>
  );
}

interface ResultScreenProps {
  state: Extract<ParticipantState, 'assigned' | 'unmatched' | 'excluded'>;
  me: PersonRef;
  photo: string | null;
  partners: PersonRef[];
  /** Partner photos by short code, once they have arrived. */
  partnerPhotos?: Record<string, string>;
  onShowCard(): void;
}

export function ResultScreen({ state, me, photo, partners, partnerPhotos = {}, onShowCard }: ResultScreenProps) {
  if (state !== 'assigned' || partners.length === 0) {
    const solo = state !== 'excluded';
    return (
      <main className="pz-result" aria-live="assertive">
        <div className="pz-result__alone">
          <div className="p-pop pz-round-icon pz-round-icon--72" aria-hidden="true">
            <PersonIcon size={30} strokeWidth={1.6} />
          </div>
          <h1 className="p-rise p-d1">{copy.result.aloneTitle}</h1>
          <p className="p-rise p-d2">{solo ? copy.result.solo : copy.result.missed}</p>
          {solo && (
            <SecondaryButton className="p-rise p-d3 pz-btn--block" onClick={onShowCard}>
              {copy.result.soloButton}
            </SecondaryButton>
          )}
        </div>
      </main>
    );
  }

  const trio = partners.length > 1;
  return (
    <main className="pz-result" aria-live="assertive">
      <div className="pz-result__head">
        <h1 className="p-shine p-rise p-d1 pz-result__title">{copy.result.title}</h1>
        <p className="p-rise p-d2 pz-result__lead">{trio ? copy.result.leadMany : copy.result.leadOne}</p>
      </div>
      <div className="p-rise p-d2 pz-result__self">
        <Avatar name={me.name} size={36} photo={photo} />
        <span className="pz-result__self-name">
          {fill(copy.result.self, { name: '' })}
          <bdi>{me.name}</bdi>
        </span>
        {me.showCode && (
          <bdi dir="ltr" className="pz-code">
            {me.shortCode}
          </bdi>
        )}
      </div>
      <svg className="pz-result__link" width="350" height="44" viewBox="0 0 350 44" fill="none" aria-hidden="true">
        <path className="p-draw" pathLength={1} d={trio ? TRIO_LINK : PAIR_LINK} stroke="#C2A063" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <div className={`pz-result__partners ${trio ? 'pz-result__partners--trio' : ''}`.trim()}>
        {partners.map((partner, index) => (
          <PartnerCard
            key={partner.shortCode}
            partner={partner}
            photo={partner.hasPhoto ? (partnerPhotos[partner.shortCode] ?? null) : null}
            trio={trio}
            animation={trio ? (index === 0 ? 'p-from-r' : 'p-from-l') : 'p-from-b'}
          />
        ))}
      </div>
      <p className="p-rise p-d5 pz-result__body">{copy.result.body}</p>
      <PrimaryButton className="p-rise p-d6" onClick={onShowCard}>
        {copy.result.showCard}
      </PrimaryButton>
    </main>
  );
}
