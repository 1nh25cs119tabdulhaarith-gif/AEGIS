import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, isUserAdmin } from './firebase';
import { toEpochMs } from './veritasStore';
import type {
  AegisOneConversationSession,
  AegisOneProposedAction,
  AegisOneSessionTurn,
} from './aegisOneTypes';

const SESSION_STORAGE_KEY = 'aegis_one_sessions_demo_v1';
const MAX_TURNS = 24;
const MAX_ACTIONS = 20;
const MAX_SESSIONS = 25;

function clamp(raw: string, max: number): string {
  return String(raw || '').trim().slice(0, max);
}

export function createSessionId(): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `a1s-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function compactTurnsForStorage(turns: AegisOneSessionTurn[]): AegisOneSessionTurn[] {
  return turns.slice(-MAX_TURNS).map((t) =>
    stripUndefined({
      id: clamp(t.id, 64),
      role: t.role === 'assistant' ? 'assistant' : 'user',
      content: clamp(t.content, 3000),
      createdAt: clamp(t.createdAt || new Date().toISOString(), 40),
      mode: t.mode,
      traceId: t.traceId ? clamp(t.traceId, 64) : undefined,
      model: t.model ? clamp(t.model, 64) : undefined,
      cached: typeof t.cached === 'boolean' ? t.cached : undefined,
      totalMs: typeof t.totalMs === 'number' ? Math.round(t.totalMs) : undefined,
      intent: t.intent,
      suggestedModule: t.suggestedModule ? clamp(t.suggestedModule, 32) : undefined,
      confidence: t.confidence,
      activatedAgents: Array.isArray(t.activatedAgents)
        ? t.activatedAgents.slice(0, 4).map((a) => ({
            agentId: a.agentId,
            name: clamp(a.name, 48),
            status: a.status,
            summary: clamp(a.summary, 200),
            sourceOrigin: a.sourceOrigin,
          }))
        : undefined,
      citationsCount: typeof t.citationsCount === 'number' ? t.citationsCount : undefined,
    })
  );
}

function compactActionsForStorage(actions: AegisOneProposedAction[]): AegisOneProposedAction[] {
  return actions.slice(-MAX_ACTIONS).map((a) =>
    stripUndefined({
      id: clamp(a.id, 96),
      title: clamp(a.title, 140),
      description: clamp(a.description, 300),
      actionType: a.actionType,
      targetModule: clamp(a.targetModule, 32),
      riskLevel: a.riskLevel,
      requiresHumanApproval: Boolean(a.requiresHumanApproval),
      status: a.status,
      createdAt: clamp(a.createdAt || new Date().toISOString(), 40),
      traceId: clamp(a.traceId, 64),
      payload: a.payload ? stripUndefined(a.payload) : undefined,
      decidedBy: a.decidedBy ? clamp(a.decidedBy, 120) : undefined,
      decidedAt: a.decidedAt ? clamp(a.decidedAt, 40) : undefined,
      resultNote: a.resultNote ? clamp(a.resultNote, 240) : undefined,
    })
  );
}

function readLocalSessions(): AegisOneConversationSession[] {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_SESSIONS) as AegisOneConversationSession[];
  } catch {
    return [];
  }
}

function writeLocalSessions(sessions: AegisOneConversationSession[]): void {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(sessions.slice(0, MAX_SESSIONS)));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchAegisOneSessions(
  user: User | null
): Promise<AegisOneConversationSession[]> {
  if (!user || !user.emailVerified) {
    return readLocalSessions();
  }
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, 'aegis_one_sessions'), limit(MAX_SESSIONS))
      : query(
          collection(db, 'aegis_one_sessions'),
          where('ownerId', '==', user.uid),
          limit(MAX_SESSIONS)
        );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const raw = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          ownerId: String(raw.ownerId || ''),
          title: String(raw.title || 'AEGIS ONE Session'),
          activeModule: String(raw.activeModule || 'overview'),
          orgScopeLabel: String(raw.orgScopeLabel || 'All Workspaces'),
          storageOrigin: 'firestore' as const,
          turns: Array.isArray(raw.turns) ? (raw.turns as AegisOneSessionTurn[]) : [],
          pendingActions: Array.isArray(raw.pendingActions)
            ? (raw.pendingActions as AegisOneProposedAction[])
            : [],
          createdAt: raw.createdAt,
          updatedAt: raw.updatedAt,
        };
      })
      .sort((a, b) => toEpochMs(b.updatedAt || b.createdAt) - toEpochMs(a.updatedAt || a.createdAt));
  } catch (err) {
    console.warn(
      '[AEGIS ONE] Firestore session list unavailable, falling back to session storage:',
      err instanceof Error ? err.message : String(err)
    );
    return readLocalSessions();
  }
}

export async function saveAegisOneSession(
  user: User | null,
  session: {
    id: string;
    title: string;
    activeModule: string;
    orgScopeLabel: string;
    turns: AegisOneSessionTurn[];
    pendingActions: AegisOneProposedAction[];
  }
): Promise<'firestore' | 'session'> {
  const safeId = session.id.replace(/[^a-zA-Z0-9_-]/g, '') || createSessionId();
  const compactTurns = compactTurnsForStorage(session.turns);
  const compactActions = compactActionsForStorage(session.pendingActions);
  const title = clamp(session.title || compactTurns[0]?.content || 'AEGIS ONE Session', 140) || 'AEGIS ONE Session';
  const activeModule = clamp(session.activeModule || 'overview', 32) || 'overview';
  const orgScopeLabel = clamp(session.orgScopeLabel || 'All Workspaces', 120);

  if (!user || !user.emailVerified) {
    const existing = readLocalSessions().filter((s) => s.id !== safeId);
    const updated: AegisOneConversationSession = {
      id: safeId,
      ownerId: 'demo-session',
      title,
      activeModule,
      orgScopeLabel,
      storageOrigin: 'session',
      turns: compactTurns,
      pendingActions: compactActions,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    writeLocalSessions([updated, ...existing]);
    return 'session';
  }

  try {
    const ref = doc(db, 'aegis_one_sessions', safeId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        title,
        activeModule,
        orgScopeLabel,
        turns: compactTurns,
        pendingActions: compactActions,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        title,
        activeModule,
        orgScopeLabel,
        turns: compactTurns,
        pendingActions: compactActions,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return 'firestore';
  } catch (err) {
    console.warn(
      '[AEGIS ONE] Firestore session save failed, using session fallback:',
      err instanceof Error ? err.message : String(err)
    );
    const existing = readLocalSessions().filter((s) => s.id !== safeId);
    writeLocalSessions([
      {
        id: safeId,
        ownerId: user.uid,
        title,
        activeModule,
        orgScopeLabel,
        storageOrigin: 'session',
        turns: compactTurns,
        pendingActions: compactActions,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      ...existing,
    ]);
    return 'session';
  }
}

export async function deleteAegisOneSession(
  user: User | null,
  sessionId: string
): Promise<void> {
  const safeId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;

  const localRemaining = readLocalSessions().filter((s) => s.id !== safeId);
  writeLocalSessions(localRemaining);

  if (!user || !user.emailVerified) return;
  try {
    await deleteDoc(doc(db, 'aegis_one_sessions', safeId));
  } catch (err) {
    console.warn(
      '[AEGIS ONE] Firestore session delete skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }
}
