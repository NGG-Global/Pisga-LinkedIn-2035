/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ACTIVITY_API_URL?: string;
  readonly VITE_ACTIVITY_MODE?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_APP_BASE_URL?: string;
  readonly VITE_POLL_INTERVAL_MS?: string;
  readonly VITE_LIVE_POLL_INTERVAL_MS?: string;
  readonly VITE_PLONI_FONT_BASE_URL?: string;
  readonly VITE_FEATURE_PHOTO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
