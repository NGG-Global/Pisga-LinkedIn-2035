import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  children: ReactNode;
}

function Spinner({ dark = true }: { dark?: boolean }) {
  return <span className={`p-spin pz-spinner ${dark ? 'pz-spinner--dark' : 'pz-spinner--gold'}`} aria-hidden="true" />;
}

/** Gold pill. One per screen: the main action. */
export function PrimaryButton({ loading = false, disabled, className = '', children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={`p-btn pz-btn pz-btn--primary ${className}`.trim()}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function SecondaryButton({ loading = false, disabled, className = '', children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={`p-btn pz-btn pz-btn--secondary ${className}`.trim()}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Spinner dark={false} />}
      {children}
    </button>
  );
}

export function TertiaryButton({ loading = false, disabled, className = '', children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={`p-btn pz-btn pz-btn--tertiary ${className}`.trim()}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Spinner dark={false} />}
      {children}
    </button>
  );
}

export { Spinner };
