import { copy } from '../content';

const [WORD, YEAR] = copy.brand.lockup.split(' ');

/** "LinkedIn 2035" as one left-to-right unit. An original wordmark: no LinkedIn logo or colours. */
export function Lockup({ shine = false, className = '' }: { shine?: boolean; className?: string }) {
  return (
    <span dir="ltr" className={`pz-lockup ${className}`.trim()}>
      <span>{WORD}</span>
      <span className={shine ? 'p-shine' : 'p-metal'}>{YEAR}</span>
    </span>
  );
}

/** A session title. The default title gets the gold wordmark treatment. */
export function SessionTitle({ title, shine = false }: { title: string; shine?: boolean }) {
  if (title.trim() === copy.brand.lockup) return <Lockup shine={shine} />;
  return <bdi>{title}</bdi>;
}
