// Content layer: every interface string comes from here, never from a component.
// copy.he.json is the approved prototype copy (the four questions are verbatim
// from the source spec and must not be edited). extra.he.json holds strings
// added during development for states the prototype did not cover.

import approved from './copy.he.json';
import extra from './extra.he.json';

export const copy = approved;
export const extraCopy = extra;

/** Fills {placeholders} in a copy string. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

/** Splits "**bold**" markers used in two approved strings into parts. */
export function boldParts(text: string): Array<{ text: string; bold: boolean }> {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .filter(Boolean)
    .map((part) =>
      part.startsWith('**') ? { text: part.slice(2, -2), bold: true } : { text: part, bold: false },
    );
}
