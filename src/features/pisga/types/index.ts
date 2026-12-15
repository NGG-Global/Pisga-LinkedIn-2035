// Data contracts shared by the UI, the Mock adapter and the real adapter.
// They mirror the JSON produced by the pisga_2035.api_* SQL functions.

export type SessionStatus = 'open' | 'drawn';

/** `excluded` is derived: joined, never submitted, and the session is drawn. */
export type ParticipantState = 'joined' | 'submitted' | 'assigned' | 'unmatched' | 'excluded';

export type Answers = [string, string, string, string];

/** What one person may learn about another: a name and, when names collide, a short code. */
export interface PersonRef {
  name: string;
  shortCode: string;
  showCode: boolean;
  /** Set on the participant and on their partners: a photo was saved with the card. */
  hasPhoto?: boolean;
}

/**
 * The photos one participant may see: their own, and after the draw those of
 * their partners (matched to `PersonRef.shortCode`). Small JPEG data URLs.
 */
export interface PhotoSet {
  me: string | null;
  partners: Array<{ shortCode: string; image: string }>;
}

export interface SessionRef {
  code: string;
  title: string;
  status: SessionStatus;
  /** Opaque id of the Realtime topic. Grants no access. */
  channelId: string;
  revision: number;
}

export interface PublicSession extends SessionRef {
  readyCount: number;
}

export interface MeSnapshot {
  session: SessionRef;
  me: PersonRef & { state: ParticipantState };
  card: { answers: Answers; submittedAt: string } | null;
  /** Aggregate numbers only, while the session is open (decision D2). */
  counts: { joined: number; submitted: number } | null;
  partners: PersonRef[] | null;
}

export interface AdminSessionSummary {
  id: string;
  code: string;
  title: string;
  status: SessionStatus;
  createdAt: string;
  drawnAt: string | null;
}

export interface AdminParticipant extends PersonRef {
  id: string;
  submitted: boolean;
}

export interface DrawGroup {
  ordinal: number;
  size: 2 | 3;
  members: PersonRef[];
}

export interface DrawResult {
  eligibleCount: number;
  pairCount: number;
  trioCount: number;
  unmatchedCount: number;
  groups: DrawGroup[];
  unassigned: Array<PersonRef & { submitted: boolean }>;
}

export interface AdminSnapshot {
  session: SessionRef & { id: string; createdAt: string; drawnAt: string | null };
  counts: { joined: number; submitted: number; filling: number };
  participants: AdminParticipant[];
  draw: DrawResult | null;
}

export type ErrorCode =
  | 'SESSION_NOT_FOUND'
  | 'SESSION_CLOSED'
  | 'SESSION_FULL'
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'NO_SUBMISSIONS'
  | 'STALE_CONFIRMATION'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'SERVER_ERROR';
