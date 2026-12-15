import { useEffect, useState } from 'react';
import { PrimaryButton } from '../components/Buttons';
import { errorMessage, StatusMessage } from '../components/StatusMessage';
import { useModal } from '../components/useModal';
import { copy, extraCopy, fill } from '../content';
import { toActivityError } from '../services/ActivityService';
import { planGroups } from '../services/pairing';
import type { AdminSnapshot } from '../types';

/** Forecast sentence for N submitted cards. The server decides the real grouping. */
export function drawForecast(ready: number): string {
  const admin = copy.admin;
  const extra = extraCopy.admin;
  const plan = planGroups(ready);
  if (ready === 0) return extra.dialogNoSubmissions;
  if (plan.unmatched) return admin.dialogForecastOne;
  if (plan.pairs === 0) return extra.dialogForecastTrioOnly;
  const trio = plan.trios ? admin.dialogForecastTrio : '';
  return plan.pairs === 1 ? fill(extra.dialogForecastPairOne, { trio }) : fill(admin.dialogForecast, { pairs: plan.pairs, trio });
}

interface ConfirmDrawDialogProps {
  /** The live facilitator snapshot. */
  snapshot: AdminSnapshot;
  onCancel(): void;
  /** Runs the draw with the revision the facilitator is looking at. Resolves when it is done. */
  onConfirm(expectedRevision: number): Promise<void>;
}

/**
 * The draw cannot be undone, so the facilitator confirms the exact numbers.
 * The dialog holds the snapshot it shows; if the numbers move underneath it,
 * it says so and asks again instead of drawing on numbers nobody saw.
 */
export function ConfirmDrawDialog({ snapshot, onCancel, onConfirm }: ConfirmDrawDialogProps) {
  const admin = copy.admin;
  const [shown, setShown] = useState(snapshot);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useModal<HTMLDivElement>(true, onCancel, !busy);

  useEffect(() => {
    if (!busy && snapshot.session.revision !== shown.session.revision) {
      setShown(snapshot);
      setStale(true);
      setError(null);
    }
  }, [busy, snapshot, shown.session.revision]);

  const ready = shown.counts.submitted;

  const confirm = async () => {
    if (busy || ready === 0) return;
    setBusy(true);
    setError(null);
    setStale(false);
    try {
      await onConfirm(shown.session.revision);
    } catch (raw) {
      const failure = toActivityError(raw);
      if (failure.snapshot) setShown(failure.snapshot);
      if (failure.code === 'STALE_CONFIRMATION') setStale(true);
      else if (failure.code === 'NO_SUBMISSIONS') setError(extraCopy.admin.dialogNoSubmissions);
      else setError(`${extraCopy.admin.dialogError} ${errorMessage(failure)}`);
      setBusy(false);
    }
  };

  return (
    <div className="pz-dialog-backdrop p-fade" onMouseDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <div ref={ref} className="pz-dialog p-card-in" role="dialog" aria-modal="true" aria-labelledby="pz-draw-title" tabIndex={-1}>
        <h2 id="pz-draw-title" className="pz-dialog__title">
          {admin.dialogTitle}
        </h2>
        <div className="pz-dialog__numbers" aria-live="polite">
          <div className="pz-dialog__number">
            <span className="pz-dialog__value pz-dialog__value--gold" data-testid="dialog-ready">
              {ready}
            </span>
            <span>{admin.dialogReady}</span>
          </div>
          <div className="pz-dialog__number">
            <span className="pz-dialog__value" data-testid="dialog-filling">
              {shown.counts.filling}
            </span>
            <span>{admin.dialogFilling}</span>
          </div>
        </div>
        {stale && <StatusMessage tone="info">{extraCopy.admin.dialogStale}</StatusMessage>}
        <p className="pz-dialog__body">
          <b>{drawForecast(ready)}</b> {admin.dialogWarning}
        </p>
        {error && <StatusMessage tone="error">{error}</StatusMessage>}
        <div className="pz-dialog__actions">
          <button type="button" className="p-btn pz-btn pz-btn--tertiary pz-dialog__cancel" disabled={busy} onClick={onCancel}>
            {admin.cancel}
          </button>
          <PrimaryButton className="pz-dialog__confirm" loading={busy} disabled={ready === 0} onClick={confirm}>
            {busy ? admin.drawing : admin.drawButton}
          </PrimaryButton>
        </div>
      </div>
    </div>
  );
}
