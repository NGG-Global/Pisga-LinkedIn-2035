import { copy, extraCopy, fill } from '../content';
import { ANSWER_MAX, ANSWER_NEAR_LIMIT, isAnswerFilled } from '../services/validation';
import { CheckCircleIcon, ErrorIcon } from './icons';

interface QuestionFieldProps {
  index: number;
  title: string;
  value: string;
  /** True once the user tried to submit with this answer missing. */
  invalid: boolean;
  disabled?: boolean;
  delayClass?: string;
  onChange(value: string): void;
}

export function QuestionField({ index, title, value, invalid, disabled, delayClass = '', onChange }: QuestionFieldProps) {
  const id = `q${index + 1}`;
  const hintId = `${id}-hint`;
  const filled = isAnswerFilled(value);
  const near = value.length >= ANSWER_NEAR_LIMIT;
  const state = invalid ? 'error' : filled ? 'filled' : 'empty';
  return (
    <div className={`p-rise ${delayClass} pz-question pz-question--${state}`.trim()}>
      <div className="pz-question__head">
        <span className="pz-question__num" aria-hidden="true">
          {String(index + 1).padStart(2, '0')}
        </span>
        <label htmlFor={id} className="pz-question__label">
          {title}
        </label>
        {filled && <CheckCircleIcon className="p-pop pz-question__check" size={22} label={extraCopy.common.filled} />}
      </div>
      <textarea
        id={id}
        className="p-field pz-question__input"
        rows={3}
        maxLength={ANSWER_MAX}
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-required="true"
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.value.slice(0, ANSWER_MAX))}
      />
      <div id={hintId} className="pz-question__foot">
        {invalid && (
          <span role="alert" className="pz-field-error">
            <ErrorIcon size={15} />
            {copy.card.fieldMissing}
          </span>
        )}
        {near && !invalid && <span className="pz-question__near">{copy.card.nearLimit}</span>}
        <span dir="ltr" className={`pz-question__count ${near ? 'pz-question__count--near' : ''}`.trim()}>
          {fill(copy.card.counter, { count: value.length })}
        </span>
      </div>
    </div>
  );
}
