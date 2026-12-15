// Browser storage for this app only. Every key is namespaced "pisga2035:".
// The resume token is the participant's only credential: it lives in
// localStorage and travels in a request header over HTTPS, never in a URL.

import type { Answers } from '../types';

const PREFIX = 'pisga2035:';

function read(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, value);
  } catch {
    // Storage can be unavailable (private mode, quota). The app still works
    // for this page view; a refresh may then start a new participant.
  }
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const tokenStore = {
  get(code: string): string | null {
    return read(`token:${code}`);
  },
  /** Created before the join request so that a retry after a lost response is idempotent. */
  getOrCreate(code: string): string {
    const existing = read(`token:${code}`);
    if (existing) return existing;
    const token = randomToken();
    write(`token:${code}`, token);
    return token;
  },
};

export const draftStore = {
  get(code: string): Answers | null {
    try {
      const parsed: unknown = JSON.parse(read(`draft:${code}`) ?? 'null');
      if (Array.isArray(parsed) && parsed.length === 4 && parsed.every((item) => typeof item === 'string')) {
        return parsed as Answers;
      }
    } catch {
      // ignore a corrupted draft
    }
    return null;
  },
  set(code: string, answers: Answers): void {
    write(`draft:${code}`, JSON.stringify(answers));
  },
  clear(code: string): void {
    write(`draft:${code}`, null);
  },
};

export const revealStore = {
  seen(code: string): boolean {
    return read(`revealSeen:${code}`) === '1';
  },
  markSeen(code: string): void {
    write(`revealSeen:${code}`, '1');
  },
};

/** The participant's own photo (decision D1): a local copy, so it shows at once and survives a refresh. */
export const photoStore = {
  get(code: string): string | null {
    return read(`photo:${code}`);
  },
  set(code: string, dataUrl: string | null): void {
    write(`photo:${code}`, dataUrl);
  },
};

export interface StoredAdminToken {
  token: string;
  expiresAt: string;
}

export const adminStore = {
  get(): StoredAdminToken | null {
    try {
      const parsed = JSON.parse(read('admin') ?? 'null') as StoredAdminToken | null;
      if (parsed && typeof parsed.token === 'string' && Date.parse(parsed.expiresAt) > Date.now()) return parsed;
    } catch {
      // ignore
    }
    return null;
  },
  set(value: StoredAdminToken | null): void {
    write('admin', value ? JSON.stringify(value) : null);
  },
};
