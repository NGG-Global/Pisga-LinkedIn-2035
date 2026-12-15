import type { ReactNode } from 'react';
import { extraCopy, fill } from '../content';
import type { ActivityError } from '../services/ActivityService';
import { SecondaryButton, Spinner } from './Buttons';
import { ErrorIcon } from './icons';

const ERRORS = extraCopy.errors as Record<string, string>;

/** Friendly Hebrew text for an error code. Never shows server internals. */
export function errorMessage(error: ActivityError | null, fallback = ERRORS.SERVER_ERROR): string {
  return (error && ERRORS[error.code]) || fallback;
}

export function LoadingState({ label = extraCopy.common.loading }: { label?: string }) {
  return (
    <div className="pz-state" role="status">
      <Spinner dark={false} />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({ title, error, onRetry }: { title: string; error: ActivityError | null; onRetry?: () => void }) {
  return (
    <div className="pz-state pz-state--error" role="alert">
      <ErrorIcon size={28} className="pz-state__icon" />
      <h1 className="pz-state__title">{title}</h1>
      <p>{errorMessage(error)}</p>
      {error?.requestId && (
        <p className="pz-state__ref">
          <bdi dir="ltr">{fill(ERRORS.reference, { id: error.requestId.slice(0, 8) })}</bdi>
        </p>
      )}
      {onRetry && <SecondaryButton onClick={onRetry}>{extraCopy.common.retry}</SecondaryButton>}
    </div>
  );
}

/** One line of status under a form: error (with icon) or neutral. */
export function StatusMessage({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) {
  return tone === 'error' ? (
    <p role="alert" className="pz-field-error">
      <ErrorIcon size={16} />
      {children}
    </p>
  ) : (
    <p role="status" className="pz-status-line">
      {children}
    </p>
  );
}
