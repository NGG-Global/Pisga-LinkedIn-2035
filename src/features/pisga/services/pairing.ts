// Pairing rules of the draw, as pure functions.
// In production the draw runs in the database (pisga_2035.api_draw). This module
// is used by the Mock adapter and by the facilitator's forecast in the dialog.

export interface GroupPlan {
  pairs: number;
  trios: 0 | 1;
  unmatched: 0 | 1;
}

/** How N submitted participants are split. N = 0 has no plan: the draw is refused. */
export function planGroups(n: number): GroupPlan {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a non-negative integer');
  if (n === 0) return { pairs: 0, trios: 0, unmatched: 0 };
  if (n === 1) return { pairs: 0, trios: 0, unmatched: 1 };
  const trios = (n % 2) as 0 | 1;
  return { pairs: (n - 3 * trios) / 2, trios, unmatched: 0 };
}

/** Fisher–Yates shuffle. Returns a new array. */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export interface Grouping<T> {
  groups: T[][];
  unmatched: T | null;
}

/**
 * Shuffles the eligible participants and splits them: one trio first when N is
 * odd (N >= 3), pairs otherwise. A single participant stays unmatched.
 */
export function groupParticipants<T>(eligible: readonly T[], random: () => number = Math.random): Grouping<T> {
  const order = shuffle(eligible, random);
  if (order.length === 0) return { groups: [], unmatched: null };
  if (order.length === 1) return { groups: [], unmatched: order[0] };
  const groups: T[][] = [];
  let index = 0;
  if (order.length % 2 === 1) {
    groups.push(order.slice(0, 3));
    index = 3;
  }
  for (; index < order.length; index += 2) groups.push(order.slice(index, index + 2));
  return { groups, unmatched: null };
}
