import type { CSSProperties } from 'react';

const PARTNER_FILLS = ['#24458A', '#1F6474', '#7A5A2E', '#3E5578', '#2F5D8A'];

/** Same name, same colour, on every screen. */
export function partnerFill(name: string): string {
  const sum = Array.from(name).reduce((total, char) => total + (char.codePointAt(0) ?? 0), 0);
  return PARTNER_FILLS[sum % PARTNER_FILLS.length];
}

export function initialOf(name: string): string {
  return Array.from(name.trim())[0] ?? '?';
}

interface AvatarProps {
  name: string;
  size: number;
  /** `gold` is the participant's own avatar; `partner` is any other person. */
  variant?: 'gold' | 'partner';
  photo?: string | null;
  photoAlt?: string;
  className?: string;
  style?: CSSProperties;
}

export function Avatar({ name, size, variant = 'gold', photo, photoAlt = '', className = '', style }: AvatarProps) {
  return (
    <span
      className={`pz-avatar pz-avatar--${variant} ${className}`.trim()}
      aria-hidden={photo && photoAlt ? undefined : true}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.45),
        ...(variant === 'partner' ? { background: partnerFill(name) } : null),
        ...style,
      }}
    >
      {photo ? <img src={photo} alt={photoAlt} /> : <span aria-hidden="true">{initialOf(name)}</span>}
    </span>
  );
}
