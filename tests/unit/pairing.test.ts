import { describe, expect, it } from 'vitest';
import { groupParticipants, planGroups, shuffle } from '../../src/features/pisga/services/pairing';

describe('planGroups', () => {
  it.each([
    [0, { pairs: 0, trios: 0, unmatched: 0 }],
    [1, { pairs: 0, trios: 0, unmatched: 1 }],
    [2, { pairs: 1, trios: 0, unmatched: 0 }],
    [3, { pairs: 0, trios: 1, unmatched: 0 }],
    [4, { pairs: 2, trios: 0, unmatched: 0 }],
    [5, { pairs: 1, trios: 1, unmatched: 0 }],
    [6, { pairs: 3, trios: 0, unmatched: 0 }],
    [7, { pairs: 2, trios: 1, unmatched: 0 }],
    [20, { pairs: 10, trios: 0, unmatched: 0 }],
    [31, { pairs: 14, trios: 1, unmatched: 0 }],
    [50, { pairs: 25, trios: 0, unmatched: 0 }],
  ])('N=%i', (n, expected) => {
    expect(planGroups(n)).toEqual(expected);
  });

  it('accounts for every participant for N up to 300', () => {
    for (let n = 0; n <= 300; n += 1) {
      const plan = planGroups(n);
      expect(plan.pairs * 2 + plan.trios * 3 + plan.unmatched).toBe(n);
      expect(plan.trios).toBeLessThanOrEqual(1);
    }
  });

  it('rejects invalid input', () => {
    expect(() => planGroups(-1)).toThrow(RangeError);
    expect(() => planGroups(2.5)).toThrow(RangeError);
  });
});

describe('groupParticipants', () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

  it.each([0, 1, 2, 3, 4, 5, 6, 7, 20, 31, 50])('places everyone exactly once for N=%i', (n) => {
    const { groups, unmatched } = groupParticipants(people(n));
    const placed = groups.flat();
    expect(new Set(placed).size).toBe(placed.length);
    expect(placed.length + (unmatched ? 1 : 0)).toBe(n);
    const plan = planGroups(n);
    expect(groups.filter((g) => g.length === 2)).toHaveLength(plan.pairs);
    expect(groups.filter((g) => g.length === 3)).toHaveLength(plan.trios);
    expect(groups.every((g) => g.length === 2 || g.length === 3)).toBe(true);
    expect(Boolean(unmatched)).toBe(n === 1);
  });

  it('does not change the input and depends on the random source', () => {
    const input = people(9);
    const copy = [...input];
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const first = groupParticipants(input, random);
    expect(input).toEqual(copy);
    expect(first.groups[0]).toHaveLength(3);
    expect(shuffle(input, () => 0.999999).join()).toBe(copy.join());
  });
});
