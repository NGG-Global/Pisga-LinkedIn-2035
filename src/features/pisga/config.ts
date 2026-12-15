// Build-time configuration. Only public values may appear here: everything in
// import.meta.env.VITE_* is shipped to the browser. Secrets live on the server.

const env = import.meta.env;

const apiUrl = (env.VITE_ACTIVITY_API_URL ?? '').trim().replace(/\/+$/, '');
const requestedMode = (env.VITE_ACTIVITY_MODE ?? '').trim().toLowerCase();

export const config = {
  /** `mock` keeps all data in this browser and is for demos only. */
  mode: (requestedMode === 'mock' || (!apiUrl && requestedMode !== 'real') ? 'mock' : 'real') as 'mock' | 'real',
  apiUrl,
  supabaseUrl: (env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, ''),
  supabaseKey: (env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim(),
  /** Public address of the app, used for the QR code. Falls back to the current origin. */
  appBaseUrl: (env.VITE_APP_BASE_URL ?? '').trim().replace(/\/+$/, ''),
  /** Polling interval used while Realtime is not connected. */
  pollMs: Math.max(1000, Number(env.VITE_POLL_INTERVAL_MS) || 4000),
  /** Safety-net refetch interval while Realtime is connected. */
  livePollMs: Math.max(5000, Number(env.VITE_LIVE_POLL_INTERVAL_MS) || 20000),
  ploniFontBaseUrl: (env.VITE_PLONI_FONT_BASE_URL ?? '').trim().replace(/\/+$/, ''),
  features: {
    /** Decision D1 (approved): optional profile photo. `VITE_FEATURE_PHOTO=false` hides the picker. */
    photo: (env.VITE_FEATURE_PHOTO ?? '').trim().toLowerCase() !== 'false',
  },
} as const;

/** Absolute public URL of a route, e.g. the join link encoded in the QR code. */
export function publicUrl(path: string): string {
  const base =
    config.appBaseUrl ||
    (typeof window === 'undefined' ? '' : window.location.origin + import.meta.env.BASE_URL.replace(/\/+$/, ''));
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}
