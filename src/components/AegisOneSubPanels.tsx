import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Database,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { formatTimestamp } from '../lib/veritasStore';
import { hasPermission } from '../lib/rbac';
import type { AegisRole } from '../types/aegis';
import type {
  AegisOneConversationSession,
  AegisOneProposedAction,
} from '../lib/aegisOneTypes';
import type { AiUsageTelemetrySnapshot } from '../lib/aegisOneClient';

interface HistoryPanelProps {
  sessions: AegisOneConversationSession[];
  activeSessionId: string;
  loading: boolean;
  signedIn: boolean;
  query: string;
  onQueryChange: (q: string) => void;
  onNewSession: () => void;
  onSelectSession: (session: AegisOneConversationSession) => void;
  onDeleteSession: (sessionId: string) => void;
}

export function AegisOneHistoryPanel({
  sessions,
  activeSessionId,
  loading,
  signedIn,
  query,
  onQueryChange,
  onNewSession,
  onSelectSession,
  onDeleteSession,
}: HistoryPanelProps) {
  const qLower = query.trim().toLowerCase();
  const filtered = qLower
    ? sessions.filter(
        (s) =>
          s.title.toLowerCase().includes(qLower) ||
          s.activeModule.toLowerCase().includes(qLower) ||
          s.turns.some((t) => t.content.toLowerCase().includes(qLower))
      )
    : sessions;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-mono text-zinc-400 flex items-center gap-1.5">
          <Database className="w-3 h-3 text-emerald-400" />
          {signedIn
            ? 'Persisted to Firestore (owner-scoped)'
            : 'Session-only (sign in to save across devices)'}
        </div>
        <button
          type="button"
          onClick={onNewSession}
          className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
        >
          <Plus className="w-3 h-3" />
          New
        </button>
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Filter conversation history..."
          className="w-full pl-8 pr-3 py-2 text-xs bg-zinc-900 border border-white/10 rounded-xl text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
        />
      </div>

      {loading && (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
          Loading saved sessions…
        </div>
      )}

      {!loading && filtered.length === 0 && (
        <div className="py-8 text-center text-xs text-zinc-500 border border-dashed border-white/10 rounded-xl px-4">
          {sessions.length === 0
            ? 'No saved conversations yet. Send a command to start a traceable session.'
            : 'No sessions match that filter.'}
        </div>
      )}

      <div className="space-y-2">
        {filtered.map((s) => {
          const isCurrent = s.id === activeSessionId;
          const pendingCount = s.pendingActions.filter((a) => a.status === 'pending_approval').length;
          return (
            <div
              key={s.id}
              className={`p-3 rounded-xl border transition-colors ${
                isCurrent
                  ? 'bg-emerald-500/10 border-emerald-500/35'
                  : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectSession(s)}
                  className="flex-1 text-left cursor-pointer min-w-0"
                >
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-100 truncate">
                    <MessageSquare className="w-3 h-3 text-sky-400 shrink-0" />
                    <span className="truncate">{s.title}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-zinc-400">
                    <span className="uppercase">{s.activeModule}</span>
                    <span>· {s.turns.length} msgs</span>
                    <span>· {s.storageOrigin === 'firestore' ? 'Saved' : 'Session'}</span>
                    {pendingCount > 0 && (
                      <span className="text-amber-300">· {pendingCount} pending approval</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10px] text-zinc-500">
                    {formatTimestamp(s.updatedAt || s.createdAt)}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSession(s.id)}
                  className="p-1.5 text-zinc-500 hover:text-red-300 rounded cursor-pointer shrink-0"
                  title="Delete conversation"
                  aria-label="Delete conversation"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface ApprovalsPanelProps {
  actions: AegisOneProposedAction[];
  userRole: AegisRole;
  isPlatformAdmin: boolean;
  executingId: string | null;
  onApproveAndExecute: (action: AegisOneProposedAction) => void;
  onRejectAction: (action: AegisOneProposedAction) => void;
}

export function AegisOneApprovalsPanel({
  actions,
  userRole,
  isPlatformAdmin,
  executingId,
  onApproveAndExecute,
  onRejectAction,
}: ApprovalsPanelProps) {
  const canMutate = hasPermission(userRole, 'editRegulatory', isPlatformAdmin);
  const pending = actions.filter((a) => a.status === 'pending_approval');
  const decided = actions.filter((a) => a.status !== 'pending_approval');

  const riskBadge = (risk: AegisOneProposedAction['riskLevel']) => {
    if (risk === 'high') return 'bg-red-500/20 text-red-200 border-red-500/35';
    if (risk === 'medium') return 'bg-amber-500/15 text-amber-200 border-amber-500/30';
    return 'bg-sky-500/15 text-sky-200 border-sky-500/30';
  };

  return (
    <div className="space-y-3">
      <div className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/10 text-[11px] text-zinc-400 flex items-start gap-2">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
        <span>
          AEGIS ONE never executes consequential actions automatically. Review each proposed action, confirm permissions, and approve or reject to log traceability in Audit Trail.
        </span>
      </div>

      {actions.length === 0 && (
        <div className="py-8 text-center text-xs text-zinc-500 border border-dashed border-white/10 rounded-xl px-4">
          No proposed actions yet. Run a Multi-Agent command in AEGIS ONE to generate reviewable recommendations and workflows.
        </div>
      )}

      {pending.length > 0 && (
        <div className="space-y-2">
          <div className="text-[10px] font-mono uppercase tracking-wider text-amber-300">
            Pending Human Approval ({pending.length})
          </div>
          {pending.map((act) => {
            const isConsequential =
              act.actionType === 'create_deadline' || act.actionType === 'verify_regulatory_update';
            const blockedByRole = isConsequential && !canMutate;
            const isRunning = executingId === act.id;
            return (
              <div
                key={act.id}
                className="p-3 rounded-xl bg-white/[0.04] border border-amber-500/25 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100">{act.title}</div>
                    <div className="text-[10px] font-mono text-zinc-400 mt-0.5">
                      {act.actionType.replace(/_/g, ' ')} · Target: {act.targetModule.toUpperCase()}
                    </div>
                  </div>
                  <span className={`px-1.5 py-0.5 rounded border text-[9px] font-mono uppercase shrink-0 ${riskBadge(act.riskLevel)}`}>
                    {act.riskLevel} risk
                  </span>
                </div>

                <p className="text-[11px] text-zinc-300 leading-relaxed">{act.description}</p>

                {act.payload && (act.payload.deadlineDueDate || act.payload.caseId || act.payload.updateId) && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-zinc-900/90 border border-white/10 text-[10px] font-mono text-zinc-400 space-y-0.5">
                    {act.payload.deadlineDueDate && (
                      <div>Due: {act.payload.deadlineDueDate} ({act.payload.deadlineAuthority || 'Authority TBD'})</div>
                    )}
                    {act.payload.caseId && <div>Case Ref: {act.payload.caseId}</div>}
                    {act.payload.updateId && <div>Update Ref: {act.payload.updateId}</div>}
                  </div>
                )}

                <div className="text-[10px] font-mono text-zinc-500">Trace: {act.traceId}</div>

                {blockedByRole ? (
                  <div className="flex items-center gap-1.5 text-[11px] text-amber-300">
                    <Lock className="w-3 h-3" />
                    Role &ldquo;{userRole}&rdquo; cannot execute regulatory mutations. Escalate to Compliance Officer or Admin.
                  </div>
                ) : (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => onApproveAndExecute(act)}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      {isRunning ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3 h-3" />
                      )}
                      {isConsequential ? 'Approve & Execute' : 'Open / Execute'}
                    </button>
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => onRejectAction(act)}
                      className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-red-500/20 border border-white/10 text-zinc-300 hover:text-red-200 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3 h-3" />
                      Reject
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {decided.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
            Decision Trace ({decided.length})
          </div>
          {decided.map((act) => (
            <div
              key={act.id}
              className="p-2.5 rounded-xl bg-white/[0.02] border border-white/10 text-[11px] space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-zinc-200 truncate">{act.title}</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono uppercase shrink-0 ${
                    act.status === 'executed' || act.status === 'approved'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : act.status === 'failed'
                        ? 'bg-red-500/20 text-red-200'
                        : 'bg-zinc-700/60 text-zinc-300'
                  }`}
                >
                  {act.status}
                </span>
              </div>
              {act.resultNote && <div className="text-zinc-400 text-[10px]">{act.resultNote}</div>}
              <div className="text-[10px] font-mono text-zinc-500">
                {act.decidedBy ? `By ${act.decidedBy} · ` : ''}Trace: {act.traceId}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface UsagePanelProps {
  telemetry: AiUsageTelemetrySnapshot | null;
  loading: boolean;
  error: string;
  onRefresh: () => void;
}

export function AegisOneUsagePanel({ telemetry, loading, error, onRefresh }: UsagePanelProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-mono text-zinc-400 flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 text-emerald-400" />
          Unified AI System Health & Usage
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 text-xs text-red-200 bg-red-500/10 border border-red-500/30 rounded-lg">
          {error}
        </div>
      )}

      {!telemetry && loading && (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
          Checking AI service telemetry…
        </div>
      )}

      {telemetry && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10">
              <div className="text-[10px] font-mono text-zinc-500">STATUS</div>
              <div className={`text-xs font-semibold mt-0.5 ${telemetry.configured ? 'text-emerald-300' : 'text-amber-300'}`}>
                {telemetry.configured ? 'Configured & Ready' : 'Not Configured'}
              </div>
              <div className="text-[10px] text-zinc-500 mt-0.5">
                {telemetry.activeRequests} active · {telemetry.queueDepth} queued
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10">
              <div className="text-[10px] font-mono text-zinc-500">REQUESTS / CACHE</div>
              <div className="text-xs font-semibold text-white mt-0.5">
                {telemetry.totals.requests} req · {telemetry.totals.cacheHits} cached
              </div>
              <div className="text-[10px] text-zinc-500 mt-0.5">
                {telemetry.totals.quota429} quota 429 · {telemetry.totals.errors} err
              </div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
              Quota Circuit Breakers
            </div>
            {(['standard', 'helium_daily', 'google_search'] as const).map((key) => {
              const c = telemetry.circuits[key];
              const isOpen = c.state === 'open';
              return (
                <div key={key} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-zinc-300">{key}</span>
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] ${
                      isOpen
                        ? 'bg-red-500/20 text-red-200 border border-red-500/30'
                        : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                    }`}
                  >
                    {isOpen ? (
                      <>
                        <ShieldAlert className="w-2.5 h-2.5" />
                        Paused{c.cooldownRemainingSeconds > 0 ? ` (${c.cooldownRemainingSeconds}s)` : ''}
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        Healthy
                      </>
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          {Object.keys(telemetry.byModule || {}).length > 0 && (
            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                Usage By Module
              </div>
              {Object.entries(telemetry.byModule).map(([mod, stats]) => (
                <div key={mod} className="flex items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-zinc-200">{mod}</span>
                  <span className="text-zinc-400">
                    {stats.success}/{stats.requests} ok
                    {stats.cacheHits > 0 ? ` · ${stats.cacheHits} cache` : ''}
                    {stats.quota429 > 0 ? ` · ${stats.quota429} 429` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}

          {Object.keys(telemetry.byModel || {}).length > 0 && (
            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                Usage By Model
              </div>
              {Object.entries(telemetry.byModel).map(([model, stats]) => (
                <div key={model} className="flex items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-zinc-300 truncate">{model}</span>
                  <span className="text-zinc-400 shrink-0">
                    {stats.success}/{stats.requests} ok
                    {stats.quota429 > 0 ? ` · ${stats.quota429} 429` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}

          {telemetry.recentEvents && telemetry.recentEvents.length > 0 && (
            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                Recent AI Events
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {telemetry.recentEvents.slice(0, 8).map((ev, idx) => (
                  <div
                    key={`${ev.timestamp}-${idx}`}
                    className="flex items-center justify-between gap-2 text-[10px] font-mono border-b border-white/5 pb-1 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <span className="text-zinc-200">{ev.module}</span>
                      <span className="text-zinc-500"> · {ev.operation}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={
                          ev.outcome === 'success' || ev.outcome === 'cache_hit'
                            ? 'text-emerald-300'
                            : ev.outcome === 'quota_429' || ev.outcome === 'circuit_open'
                              ? 'text-amber-300'
                              : 'text-red-300'
                        }
                      >
                        {ev.outcome}
                      </span>
                      <span className="text-zinc-500 inline-flex items-center gap-0.5">
                        <Clock className="w-2.5 h-2.5" />
                        {ev.durationMs}ms
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {telemetry.totals.quota429 > 0 && (
            <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Quota limits were encountered. Saved records, deterministic search, and cached results remain available while cooldown resets.
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ProposedActionsNotice({
  count,
  onOpenApprovals,
}: {
  count: number;
  onOpenApprovals: () => void;
}) {
  if (count <= 0) return null;
  return (
    <button
      type="button"
      onClick={onOpenApprovals}
      className="w-full px-3 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-200 flex items-center justify-between gap-2 cursor-pointer"
    >
      <span className="inline-flex items-center gap-1.5">
        <ShieldCheck className="w-3.5 h-3.5 text-amber-300" />
        {count} proposed action{count === 1 ? '' : 's'} queued for human approval
      </span>
      <span className="inline-flex items-center gap-0.5 font-medium text-amber-300">
        Review <ArrowRight className="w-3 h-3" />
      </span>
    </button>
  );
}
