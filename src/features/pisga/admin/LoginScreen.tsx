import { useState, type FormEvent } from 'react';
import { PrimaryButton } from '../components/Buttons';
import { errorMessage, StatusMessage } from '../components/StatusMessage';
import { copy, extraCopy } from '../content';
import { toActivityError, type ActivityService } from '../services/ActivityService';

interface LoginScreenProps {
  service: ActivityService;
  notice: string | null;
  onDone(): void;
}

/** Facilitator sign-in. In mock mode there is no secret, and the screen says so. */
export function LoginScreen({ service, notice, onDone }: LoginScreenProps) {
  const text = extraCopy.admin;
  const demo = service.mode === 'mock';
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || (!demo && secret.length === 0)) return;
    setBusy(true);
    setError(null);
    try {
      await service.adminLogin(secret);
      onDone();
    } catch (raw) {
      const failure = toActivityError(raw);
      setError(failure.code === 'UNAUTHORIZED' ? text.loginError : errorMessage(failure));
      setBusy(false);
    }
  };

  return (
    <main className="pz-login">
      <form className="pz-login__card p-card-in" onSubmit={submit} noValidate>
        <img className="pz-login__logo" src={`${import.meta.env.BASE_URL}brand/pisga-logo-white.png`} alt={extraCopy.common.pisgaLogoAlt} />
        <h1 className="pz-login__title">{text.loginTitle}</h1>
        <p className="pz-login__body">{demo ? text.loginDemoBody : text.loginBody}</p>
        {notice && !error && <StatusMessage tone="info">{notice}</StatusMessage>}
        {!demo && (
          <div className="pz-login__field">
            <label htmlFor="pz-admin-secret">{text.loginLabel}</label>
            <input
              id="pz-admin-secret"
              className={`p-field pz-input ${error ? 'pz-input--error' : ''}`.trim()}
              type="password"
              autoComplete="current-password"
              dir="ltr"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'pz-admin-secret-error' : undefined}
              autoFocus
            />
          </div>
        )}
        {error && (
          <div id="pz-admin-secret-error">
            <StatusMessage tone="error">{error}</StatusMessage>
          </div>
        )}
        <PrimaryButton type="submit" loading={busy} className="pz-btn--block">
          {busy ? text.loginLoading : demo ? text.loginDemoButton : text.loginButton}
        </PrimaryButton>
        <span className="pz-login__foot">{copy.admin.title}</span>
      </form>
    </main>
  );
}
