import { copy } from '../content';
import { Spinner } from './Buttons';

/** "מעודכן" / "מתחבר מחדש…" for the facilitator. Polite: it does not interrupt. */
export function ConnectionIndicator({ connection }: { connection: 'ok' | 'reconnecting' }) {
  const ok = connection === 'ok';
  return (
    <span role="status" className={`pz-sync ${ok ? '' : 'pz-sync--retry'}`.trim()}>
      {ok ? <span className="pz-sync__dot" aria-hidden="true" /> : <Spinner dark={false} />}
      {ok ? copy.admin.syncOk : copy.admin.syncRetry}
    </span>
  );
}
