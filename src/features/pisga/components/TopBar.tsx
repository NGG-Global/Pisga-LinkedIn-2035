import { copy, extraCopy } from '../content';
import { Lockup } from './Lockup';

export type ChipState = 'waiting' | 'matched' | null;

export function StatusChip({ state }: { state: Exclude<ChipState, null> }) {
  return (
    <span role="status" className="pz-chip">
      <span className="p-dot-live pz-chip__dot" aria-hidden="true" />
      {state === 'waiting' ? copy.statusChip.waiting : copy.statusChip.matched}
    </span>
  );
}

export function TopBar({ chip }: { chip: ChipState }) {
  return (
    <header className="pz-topbar">
      <img className="pz-topbar__logo" src={`${import.meta.env.BASE_URL}brand/pisga-logo-white.png`} alt={extraCopy.common.pisgaLogoShort} />
      {chip && <StatusChip state={chip} />}
      <Lockup className="pz-topbar__lockup" />
    </header>
  );
}
