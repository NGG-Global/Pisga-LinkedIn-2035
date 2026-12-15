import { BackIcon } from '../components/icons';
import { ProfileCard } from '../components/ProfileCard';
import { copy } from '../content';
import type { Answers, PersonRef } from '../types';

interface MyCardScreenProps {
  me: PersonRef;
  photo: string | null;
  answers: Answers;
  onBack(): void;
}

/** The participant's own card after the draw, full screen. Made to stay open during the conversation. */
export function MyCardScreen({ me, photo, answers, onBack }: MyCardScreenProps) {
  return (
    <main className="pz-mycard">
      <button type="button" className="p-link pz-mycard__back" onClick={onBack}>
        <BackIcon size={18} />
        {copy.myCard.back}
      </button>
      <ProfileCard name={me.name} code={me.showCode ? me.shortCode : null} photo={photo} answers={answers} showAnswers />
    </main>
  );
}
