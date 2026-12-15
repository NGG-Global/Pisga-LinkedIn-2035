import { useEffect, useState, type FormEvent } from 'react';
import { PrimaryButton } from '../components/Buttons';
import { InfoNote } from '../components/InfoNote';
import { PhotoPicker } from '../components/PhotoPicker';
import { ProfileCard } from '../components/ProfileCard';
import { QuestionField } from '../components/QuestionField';
import { errorMessage } from '../components/StatusMessage';
import { copy, extraCopy, fill } from '../content';
import type { ActivityError } from '../services/ActivityService';
import { draftStore } from '../services/storage';
import { invalidAnswerIndexes, isAnswerFilled, normaliseAnswers } from '../services/validation';
import type { Answers, PersonRef } from '../types';

const DELAYS = ['p-d3', 'p-d4', 'p-d5', 'p-d6'];
const EMPTY: Answers = ['', '', '', ''];

interface CardFillScreenProps {
  code: string;
  me: PersonRef;
  photoEnabled: boolean;
  photo: string | null;
  onPhoto(photo: string | null): void;
  onSubmit(answers: Answers): Promise<void>;
}

export function CardFillScreen({ code, me, photoEnabled, photo, onPhoto, onSubmit }: CardFillScreenProps) {
  const [answers, setAnswers] = useState<Answers>(() => draftStore.get(code) ?? EMPTY);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // The draft lives on this device only, until the card is saved.
  useEffect(() => {
    draftStore.set(code, answers);
  }, [code, answers]);

  const done = answers.filter(isAnswerFilled).length;
  const missing = invalidAnswerIndexes(answers);

  const change = (index: number) => (value: string) => {
    setAnswers((current) => current.map((item, i) => (i === index ? value : item)) as Answers);
    setFailure(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return; // double submit
    const clean = normaliseAnswers(answers);
    if (!clean) {
      setTried(true);
      const first = document.getElementById(`q${missing[0] + 1}`);
      first?.focus();
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      await onSubmit(clean);
    } catch (error) {
      const code = (error as ActivityError).code;
      setFailure(code === 'SESSION_CLOSED' ? extraCopy.errors.submitClosed : errorMessage(error as ActivityError));
      setSaving(false);
    }
  };

  return (
    <form className="pz-cardfill" onSubmit={submit} noValidate>
      <ProfileCard
        name={me.name}
        code={me.showCode ? me.shortCode : null}
        photo={photo}
        showAnswers={false}
        showProgress
        progress={done}
      />
      {photoEnabled && <PhotoPicker name={me.name} photo={photo} onChange={onPhoto} />}
      <p className="p-rise p-d3 pz-cardfill__intro">{copy.card.intro}</p>
      {copy.card.questions.map((question, index) => (
        <QuestionField
          key={question.eyebrow}
          index={index}
          title={question.title}
          value={answers[index]}
          invalid={tried && missing.includes(index)}
          disabled={saving}
          delayClass={DELAYS[index]}
          onChange={change(index)}
        />
      ))}
      <InfoNote text={copy.card.infoNote} />
      {tried && missing.length > 0 && (
        <p role="alert" className="pz-cardfill__summary">
          {missing.length === 1 ? copy.card.missingOne : fill(copy.card.missingMany, { n: missing.length })}
        </p>
      )}
      {failure && (
        <p role="alert" className="pz-cardfill__summary">
          {failure}
        </p>
      )}
      <PrimaryButton type="submit" loading={saving}>
        {saving ? copy.card.submitLoading : copy.card.submit}
      </PrimaryButton>
    </form>
  );
}
