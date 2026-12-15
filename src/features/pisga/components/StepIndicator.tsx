import { copy, extraCopy } from '../content';

/** Three steps. Makes it obvious that saving the card is not the end of the activity. */
export function StepIndicator({ current }: { current: 0 | 1 | 2 }) {
  return (
    <ol className="pz-steps" aria-label={extraCopy.common.stepsLabel}>
      {copy.steps.map((label, index) => {
        const state = index < current ? 'done' : index === current ? 'now' : 'next';
        return (
          <li key={label} className={`pz-step pz-step--${state}`} aria-current={index === current ? 'step' : undefined}>
            <span className={`pz-step__bar ${state === 'now' && current < 2 ? 'p-step-now' : ''}`.trim()} aria-hidden="true" />
            <span className="pz-step__label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
