import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PrimaryButton, SecondaryButton } from '../components/Buttons';
import { PlusIcon } from '../components/icons';
import { SessionTitle } from '../components/Lockup';
import { errorMessage, StatusMessage } from '../components/StatusMessage';
import { copy, extraCopy, fill } from '../content';
import type { ActivityError } from '../services/ActivityService';
import type { AdminSessionSummary } from '../types';
import { formatCreated } from './format';

const TITLE_MAX = 60;

interface SessionsPanelProps {
  sessions: AdminSessionSummary[] | null;
  error: ActivityError | null;
  selectedId: string | null;
  formOpen: boolean;
  onFormOpen(open: boolean): void;
  onCreate(title: string): Promise<void>;
  onRetry(): void;
}

/** "הסשנים שלי": the facilitator's sessions and the new-session form. */
export function SessionsPanel({ sessions, error, selectedId, formOpen, onFormOpen, onCreate, onRetry }: SessionsPanelProps) {
  const text = extraCopy.admin;
  const [title, setTitle] = useState(text.newSessionDefault);
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const clean = title.replace(/\s+/g, ' ').trim();
    if (busy || clean.length === 0) return;
    setBusy(true);
    setCreateError(null);
    try {
      await onCreate(clean);
      setTitle(text.newSessionDefault);
      onFormOpen(false);
    } catch (raw) {
      setCreateError(errorMessage(raw as ActivityError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="pz-sessions" aria-labelledby="pz-sessions-title">
      <h2 id="pz-sessions-title" className="pz-sessions__title">
        {copy.admin.sessions}
      </h2>

      {formOpen ? (
        <form className="pz-sessions__form p-fade" onSubmit={submit} noValidate>
          <label htmlFor="pz-session-title">{text.newSessionLabel}</label>
          <input
            id="pz-session-title"
            className="p-field pz-input pz-input--compact"
            value={title}
            maxLength={TITLE_MAX}
            onChange={(event) => setTitle(event.target.value)}
            autoFocus
          />
          {createError && <StatusMessage tone="error">{createError}</StatusMessage>}
          <div className="pz-sessions__form-actions">
            <button type="button" className="p-btn pz-btn pz-btn--tertiary" disabled={busy} onClick={() => onFormOpen(false)}>
              {copy.admin.cancel}
            </button>
            <PrimaryButton type="submit" loading={busy} disabled={title.trim().length === 0} className="pz-btn--compact">
              {busy ? text.newSessionCreating : text.newSessionCreate}
            </PrimaryButton>
          </div>
        </form>
      ) : (
        <SecondaryButton className="pz-sessions__new" onClick={() => onFormOpen(true)}>
          <PlusIcon size={16} />
          {copy.admin.newSession}
        </SecondaryButton>
      )}

      {error && !sessions && (
        <div className="pz-sessions__error">
          <StatusMessage tone="error">{errorMessage(error)}</StatusMessage>
          <button type="button" className="p-btn pz-btn pz-btn--tertiary" onClick={onRetry}>
            {extraCopy.common.retry}
          </button>
        </div>
      )}
      {sessions && sessions.length === 0 && <p className="pz-sessions__empty">{text.noSessions}</p>}

      {sessions && sessions.length > 0 && (
        <ul className="pz-sessions__list">
          {sessions.map((session) => {
            const open = session.status === 'open';
            return (
              <li key={session.id}>
                <Link
                  to={`/admin/session/${session.id}`}
                  className={`p-link pz-session-card ${session.id === selectedId ? 'pz-session-card--current' : ''}`.trim()}
                  aria-current={session.id === selectedId ? 'page' : undefined}
                >
                  <span className="pz-session-card__row">
                    <span className="pz-session-card__title">
                      <SessionTitle title={session.title} />
                    </span>
                    <span className={`pz-badge ${open ? 'pz-badge--open' : 'pz-badge--done'}`}>
                      {open ? copy.admin.statusOpen : copy.admin.statusDone}
                    </span>
                  </span>
                  <span className="pz-session-card__meta">
                    <bdi dir="ltr" className="pz-code pz-code--small">
                      {session.code}
                    </bdi>
                    {' · '}
                    {fill(text.created, { time: '' })}
                    <bdi dir="ltr">{formatCreated(session.createdAt)}</bdi>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
