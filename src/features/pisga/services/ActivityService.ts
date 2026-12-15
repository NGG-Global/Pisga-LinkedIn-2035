import type {
  AdminSessionSummary,
  AdminSnapshot,
  Answers,
  ErrorCode,
  MeSnapshot,
  PhotoSet,
  PublicSession,
} from '../types';

export class ActivityError extends Error {
  readonly code: ErrorCode;
  /** Present on STALE_CONFIRMATION and NO_SUBMISSIONS: the up-to-date facilitator view. */
  readonly snapshot?: AdminSnapshot;
  readonly requestId?: string;

  constructor(code: ErrorCode, options: { snapshot?: AdminSnapshot; requestId?: string } = {}) {
    super(code);
    this.name = 'ActivityError';
    this.code = code;
    this.snapshot = options.snapshot;
    this.requestId = options.requestId;
  }
}

export function toActivityError(error: unknown): ActivityError {
  return error instanceof ActivityError ? error : new ActivityError('SERVER_ERROR');
}

export type ChannelStatus = 'connected' | 'disconnected';

/**
 * The only door between the UI and the data. The Mock adapter and the real
 * adapter implement it identically; React never talks to Supabase directly.
 *
 * The server (or the Mock standing in for it) owns the draw, the eligibility
 * count and every permission check. Nothing here lets the client decide them.
 */
export interface ActivityService {
  readonly mode: 'mock' | 'real';

  // --- participant -------------------------------------------------------
  /** True when this browser already holds a resume token for the session. */
  hasIdentity(code: string): boolean;
  getPublicSession(code: string): Promise<PublicSession>;
  /** Joins, or resumes the same participant when this browser joined before. */
  join(code: string, name: string): Promise<MeSnapshot>;
  getMe(code: string): Promise<MeSnapshot>;
  /**
   * Saves the card once, with the optional photo. A retry returns the stored card.
   * The photo is locked with the card and is shown to the partners after the draw.
   */
  submitCard(code: string, answers: Answers, photo?: string | null): Promise<MeSnapshot>;
  /** Own photo, and after the draw the partners' photos. Never anyone else's. */
  getPhotos(code: string): Promise<PhotoSet>;

  // --- facilitator -------------------------------------------------------
  isAdmin(): boolean;
  adminLogin(secret: string): Promise<void>;
  adminLogout(): void;
  listSessions(): Promise<AdminSessionSummary[]>;
  createSession(title: string): Promise<AdminSnapshot>;
  getAdminSession(id: string): Promise<AdminSnapshot>;
  /**
   * Runs the draw once. `expectedRevision` is the revision the facilitator saw
   * in the confirmation dialog; a mismatch rejects with STALE_CONFIRMATION.
   * A repeated call after success returns the same result.
   */
  draw(id: string, expectedRevision: number): Promise<AdminSnapshot>;

  // --- change hints ------------------------------------------------------
  /**
   * Subscribes to "something changed" hints for a session. A hint carries no
   * data and is never trusted: the caller answers it with an authorised refetch.
   * Returns an unsubscribe function.
   */
  subscribe(channelId: string, onChange: () => void, onStatus?: (status: ChannelStatus) => void): () => void;
}
