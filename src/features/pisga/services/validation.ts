import type { Answers } from '../types';

export const NAME_MAX = 40;
export const ANSWER_MAX = 500;
export const ANSWER_NEAR_LIMIT = 450;
/** Target size of the photo after downscaling in the browser, as a data URL. */
export const PHOTO_TARGET_CHARS = 110_000;
/** What the server accepts. Keep in step with MAX_PHOTO_CHARS in the API core. */
export const PHOTO_MAX_CHARS = 140_000;

/** A small JPEG data URL: the only form of photo that leaves the device. */
export function isAcceptablePhoto(value: string): boolean {
  return (
    value.length >= 100 &&
    value.length <= PHOTO_MAX_CHARS &&
    value.startsWith('data:image/jpeg;base64,/9j/') &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

/** Collapses whitespace. Returns null when the name is empty or too long. */
export function normaliseName(value: string): string | null {
  const name = value.replace(/\s+/g, ' ').trim();
  const length = Array.from(name).length;
  return length >= 1 && length <= NAME_MAX ? name : null;
}

export function isAnswerFilled(value: string): boolean {
  return value.trim().length > 0;
}

/** Indexes (0-3) of the answers that are missing or too long. */
export function invalidAnswerIndexes(answers: readonly string[]): number[] {
  const bad: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const value = (answers[i] ?? '').trim();
    if (value.length === 0 || Array.from(value).length > ANSWER_MAX) bad.push(i);
  }
  return bad;
}

export function normaliseAnswers(answers: readonly string[]): Answers | null {
  if (answers.length !== 4 || invalidAnswerIndexes(answers).length > 0) return null;
  return answers.map((answer) => answer.replace(/\r\n/g, '\n').trim()) as Answers;
}

/** A stable short label for a duplicated name, e.g. "דנה K2". */
export function personLabel(person: { name: string; shortCode: string; showCode: boolean }): string {
  return person.showCode ? `${person.name} ${person.shortCode}` : person.name;
}
