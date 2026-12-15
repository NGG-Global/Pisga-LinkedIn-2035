import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const originOf = (value: string | undefined): string | null => {
  try {
    return value ? new URL(value).origin : null;
  } catch {
    return null;
  }
};

/**
 * Production builds get a Content-Security-Policy that only allows the app's
 * own origin, the activity API and the Supabase Realtime socket. A response
 * header set by the host is stronger; this tag is the baseline that travels
 * with the files.
 */
function contentSecurityPolicy(env: Record<string, string>): Plugin {
  return {
    name: 'pisga-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const api = originOf(env.VITE_ACTIVITY_API_URL);
      const supabase = originOf(env.VITE_SUPABASE_URL);
      const fonts = originOf(env.VITE_PLONI_FONT_BASE_URL);
      const connect = [...new Set(["'self'", api, supabase, supabase?.replace(/^http/, 'ws')].filter(Boolean))].join(' ');
      const policy = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        `font-src 'self'${fonts ? ` ${fonts}` : ''}`,
        `connect-src ${connect}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ');
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
    },
  };
}

/**
 * Only for hosts that have no single-page-application setting and serve
 * 404.html for unknown paths (GitHub Pages). Enabled with VITE_SPA_404=true.
 * Cloudflare needs no such file: see wrangler.jsonc.
 */
function spaFallback(): Plugin {
  let outDir = 'dist';
  return {
    name: 'pisga-spa-fallback',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      copyFileSync(resolve(outDir, 'index.html'), resolve(outDir, '404.html'));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    base: env.VITE_BASE_PATH || '/',
    plugins: [react(), contentSecurityPolicy(env), ...(env.VITE_SPA_404 === 'true' ? [spaFallback()] : [])],
    build: { sourcemap: false, target: 'es2020' },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
  };
});
