import { useState, type FormEvent } from 'react';
import { PrimaryButton } from '../components/Buttons';
import { ErrorIcon } from '../components/icons';
import { Lockup } from '../components/Lockup';
import { copy, extraCopy } from '../content';
import type { ActivityError } from '../services/ActivityService';
import { NAME_MAX, normaliseName } from '../services/validation';
import { errorMessage } from '../components/StatusMessage';

const [EYEBROW_HE, EYEBROW_EN] = [copy.brand.sessionEyebrow.replace(/ · [^·]+$/, ''), copy.brand.sessionEyebrow.split(' · ').pop()];

interface JoinScreenProps {
  demo: boolean;
  onJoin(name: string): Promise<void>;
}

export function JoinScreen({ demo, onJoin }: JoinScreenProps) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const base = import.meta.env.BASE_URL;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (joining) return;
    if (!name.trim()) {
      setProblem(copy.join.error);
      return;
    }
    const clean = normaliseName(name);
    if (!clean) {
      setProblem(extraCopy.errors.nameTooLong);
      return;
    }
    setJoining(true);
    setProblem(null);
    try {
      await onJoin(clean);
    } catch (error) {
      setProblem(errorMessage(error as ActivityError));
      setJoining(false);
    }
  };

  return (
    <main className="p-fade pz-join">
      <img className="p-breathe pz-join__horizon" src={`${base}brand/horizon.webp`} alt="" aria-hidden="true" />
      <div className="pz-join__horizon-fade" aria-hidden="true" />
      <img className="p-rise pz-join__logo" src={`${base}brand/pisga-logo-white.png`} alt={extraCopy.common.pisgaLogoAlt} />
      <form className="pz-join__form" onSubmit={submit} noValidate>
        <span className="p-rise p-d1 pz-eyebrow">
          {EYEBROW_HE} · <bdi dir="ltr">{EYEBROW_EN}</bdi>
        </span>
        <div className="p-rise p-d2 pz-join__lockup-row" dir="ltr">
          <Lockup shine className="pz-join__lockup" />
        </div>
        <div className="p-rule pz-rule" aria-hidden="true" />
        <h1 className="p-rise p-d3 pz-join__title">{copy.join.title}</h1>
        <p className="p-rise p-d4 pz-join__body">{copy.join.body}</p>
        <div className="p-rise p-d5 pz-join__field">
          <label htmlFor="first-name">{copy.join.label}</label>
          <input
            id="first-name"
            className={`p-field pz-input ${problem ? 'pz-input--error' : ''}`.trim()}
            type="text"
            autoComplete="given-name"
            autoCapitalize="words"
            enterKeyHint="go"
            maxLength={NAME_MAX}
            placeholder={copy.join.placeholder}
            value={name}
            disabled={joining}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? 'name-err' : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setProblem(null);
            }}
          />
          {problem && (
            <p id="name-err" role="alert" className="pz-field-error">
              <ErrorIcon size={16} />
              {problem}
            </p>
          )}
        </div>
        <PrimaryButton type="submit" loading={joining} className="p-rise p-d6">
          {joining ? copy.join.buttonLoading : copy.join.button}
        </PrimaryButton>
      </form>
      <div className="pz-join__foot">
        <img src={`${base}brand/maccabi-logo-white.png`} alt={extraCopy.common.maccabiLogoAlt} />
        {demo && <span className="pz-demo-note">{extraCopy.common.demoFooter}</span>}
      </div>
    </main>
  );
}
