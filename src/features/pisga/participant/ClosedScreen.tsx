import { LockIcon } from '../components/icons';
import { copy, extraCopy } from '../content';

/** Unknown link, or a session that no longer accepts new participants. */
export function ClosedScreen() {
  const base = import.meta.env.BASE_URL;
  return (
    <main className="p-fade pz-closed">
      <img className="p-breathe pz-join__horizon pz-join__horizon--dim" src={`${base}brand/horizon.webp`} alt="" aria-hidden="true" />
      <img className="pz-join__logo" src={`${base}brand/pisga-logo-white.png`} alt={extraCopy.common.pisgaLogoAlt} />
      <div className="pz-closed__body">
        <div className="p-pop pz-round-icon pz-round-icon--64" aria-hidden="true">
          <LockIcon size={28} />
        </div>
        <h1 className="p-rise p-d1">{copy.closed.title}</h1>
        <p className="p-rise p-d2">{copy.closed.body}</p>
      </div>
    </main>
  );
}
