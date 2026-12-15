import { boldParts } from '../content';
import { InfoIcon } from './icons';

/** Gold-wash note. `text` may mark a phrase with **double asterisks**. */
export function InfoNote({ text }: { text: string }) {
  return (
    <div className="pz-note">
      <InfoIcon size={20} className="pz-note__icon" />
      <p>
        {boldParts(text).map((part, index) => (part.bold ? <b key={index}>{part.text}</b> : part.text))}
      </p>
    </div>
  );
}

/** Body text where a **marked** opening phrase is emphasised. */
export function RichText({ text, className }: { text: string; className?: string }) {
  return (
    <p className={className}>
      {boldParts(text).map((part, index) => (part.bold ? <b key={index}>{part.text}</b> : part.text))}
    </p>
  );
}
