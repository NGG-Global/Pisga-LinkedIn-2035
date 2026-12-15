const COLORS = { gold: '#EACE94', white: '#F7F3E9', blue: '#9BB7DD' } as const;

export interface Star {
  top: number;
  left: number;
  size: 2 | 3;
  color: keyof typeof COLORS;
  speed?: '' | 's2' | 's3';
}

/** Twinkling stars. Purely decorative. */
export function Stars({ stars, className = '' }: { stars: readonly Star[]; className?: string }) {
  return (
    <div className={`pz-stars ${className}`.trim()} aria-hidden="true">
      {stars.map((star, index) => (
        <span
          key={index}
          className={`p-twinkle ${star.speed ?? ''}`.trim()}
          style={{ top: star.top, left: star.left, width: star.size, height: star.size, background: COLORS[star.color] }}
        />
      ))}
    </div>
  );
}

export const FIELD_STARS: Star[] = [
  { top: 74, left: 42, size: 2, color: 'gold' },
  { top: 140, left: 300, size: 3, color: 'white', speed: 's2' },
  { top: 210, left: 120, size: 2, color: 'blue', speed: 's3' },
  { top: 46, left: 236, size: 2, color: 'gold', speed: 's2' },
  { top: 300, left: 352, size: 2, color: 'white' },
  { top: 330, left: 24, size: 3, color: 'gold', speed: 's3' },
];

export const SPACE_STARS: Star[] = [
  { top: 120, left: 60, size: 2, color: 'white' },
  { top: 210, left: 330, size: 3, color: 'gold', speed: 's2' },
  { top: 590, left: 40, size: 2, color: 'blue', speed: 's3' },
  { top: 650, left: 300, size: 2, color: 'gold' },
  { top: 80, left: 250, size: 2, color: 'white', speed: 's2' },
  { top: 720, left: 170, size: 3, color: 'white', speed: 's3' },
  { top: 300, left: 20, size: 2, color: 'gold' },
  { top: 520, left: 365, size: 2, color: 'blue', speed: 's2' },
];

export const PROJECTION_STARS: Star[] = [
  { top: 90, left: 520, size: 3, color: 'gold' },
  { top: 170, left: 760, size: 2, color: 'white', speed: 's2' },
  { top: 560, left: 640, size: 2, color: 'blue', speed: 's3' },
];
