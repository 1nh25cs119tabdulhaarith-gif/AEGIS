import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  ArrowRight,
  Bot,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  Globe,
  History,
  Layers,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  streamCentralAssistantViaServer,
  type AssistantDetailMode,
  type AssistantResponseWithMeta,
} from '../lib/aegisApi';
import {
  fetchAiUsageTelemetry,
  orchestrateAegisOne,
  type AiUsageTelemetrySnapshot,
} from '../lib/aegisOneClient';
import {
  buildAegisOneContextPacket,
  getModulePromptHints,
} from '../lib/aegisOneContext';
import {
  createSessionId,
  deleteAegisOneSession,
  fetchAegisOneSessions,
  saveAegisOneSession,
} from '../lib/aegisOneStore';
import { hasPermission } from '../lib/rbac';
import { sanitizeHttpUrl } from '../lib/urlSafety';
import type { GlobalSearchData } from '../lib/globalSearch';
import type { ModuleStatusSummary } from '../lib/moduleStatus';
import type { AegisRole } from '../types/aegis';
import type {
  AegisOneConversationSession,
  AegisOneOrchestrateResponse,
  AegisOneProposedAction,
  AegisOneRetrievedRecord,
  AegisOneSessionTurn,
} from '../lib/aegisOneTypes';
import { ExplainableAiCard } from './ExplainableAiCard';
import {
  AegisOneApprovalsPanel,
  AegisOneHistoryPanel,
  AegisOneUsagePanel,
  ProposedActionsNotice,
} from './AegisOneSubPanels';

interface DrawerTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  explainable?: AssistantResponseWithMeta;
  orchestrated?: AegisOneOrchestrateResponse;
  retrievedRecords?: AegisOneRetrievedRecord[];
  streaming?: boolean;
  stopped?: boolean;
  ackLabel?: string;
  createdAt: string;
}

type DrawerTab = 'command' | 'history' | 'approvals' | 'usage';

interface CentralAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  activeModule: string;
  orgScopeLabel: string;
  activeOrgId?: string;
  workspaceContext: string;
  user?: User | null;
  currentRole?: AegisRole;
  isAdmin?: boolean;
  searchData?: GlobalSearchData;
  moduleStatuses?: ModuleStatusSummary[];
  onNavigateModule: (moduleSlug: string) => void;
  onExecuteProposedAction?: (action: AegisOneProposedAction) => Promise<string>;
  onLogAiQuery?: (question: string, suggestedModule: string, traceId?: string) => void;
  onLogApprovalDecision?: (
    action: AegisOneProposedAction,
    decision: 'approved_executed' | 'rejected' | 'failed',
    note: string
  ) => void;
}

function formatLatency(ms?: number): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function toPersistedTurns(turns: DrawerTurn[]): AegisOneSessionTurn[] {
  return turns
    .filter((t) => !t.streaming && t.content.trim())
    .map((t) => ({
      id: t.id,
      role: t.role,
      content: t.content,
      createdAt: t.createdAt,
      mode: t.orchestrated ? 'orchestrated' : 'stream',
      traceId: t.orchestrated?.traceId,
      model: t.orchestrated?.model || t.explainable?.model,
      cached: t.orchestrated?.cached ?? t.explainable?.cached,
      totalMs: t.orchestrated?.totalMs ?? t.explainable?.totalMs,
      intent: t.orchestrated?.intent,
      suggestedModule: t.orchestrated?.suggestedModule || t.explainable?.suggestedModule,
      confidence: t.orchestrated?.confidence || t.explainable?.confidence,
      activatedAgents: t.orchestrated?.activatedAgents?.map((a) => ({
        agentId: a.agentId,
        name: a.name,
        status: a.status,
        summary: a.summary,
        sourceOrigin: a.sourceOrigin,
      })),
      citationsCount:
        t.orchestrated?.sourceReferences?.length ??
        t.explainable?.sourceReferences?.length ??
        0,
    }));
}

export function CentralAssistantDrawer({
  open,
  onClose,
  activeModule,
  orgScopeLabel,
  activeOrgId = 'all',
  workspaceContext,
  user = null,
  currentRole = 'compliance_officer',
  isAdmin = false,
  searchData,
  moduleStatuses,
  onNavigateModule,
  onExecuteProposedAction,
  onLogAiQuery,
  onLogApprovalDecision,
}: CentralAssistantDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('command');
  const [sessionId, setSessionId] = useState<string>(() => createSessionId());
  const [sessionTitle, setSessionTitle] = useState<string>('');
  const [turns, setTurns] = useState<DrawerTurn[]>([]);
  const [proposedActions, setProposedActions] = useState<AegisOneProposedAction[]>([]);
  const [sessions, setSessions] = useState<AegisOneConversationSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [storageMode, setStorageMode] = useState<'firestore' | 'session'>(
    user?.emailVerified ? 'firestore' : 'session'
  );

  const [input, setInput] = useState('');
  const [multiAgent, setMultiAgent] = useState(true);
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [detailMode, setDetailMode] = useState<AssistantDetailMode>('concise');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastFailedQuestion, setLastFailedQuestion] = useState('');
  const [expandedEvidenceTurnId, setExpandedEvidenceTurnId] = useState<string | null>(null);
  const [executingActionId, setExecutingActionId] = useState<string | null>(null);

  const [telemetry, setTelemetry] = useState<AiUsageTelemetrySnapshot | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);
  const [telemetryError, setTelemetryError] = useState('');

  const activeAbortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const lastSubmitRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const canRunAi = hasPermission(currentRole, 'runAiAnalysis', isAdmin);
  const pendingApprovalCount = useMemo(
    () => proposedActions.filter((a) => a.status === 'pending_approval').length,
    [proposedActions]
  );
  const modulePromptHints = useMemo(() => getModulePromptHints(activeModule), [activeModule]);

  const refreshTelemetry = useCallback(async () => {
    setLoadingTelemetry(true);
    setTelemetryError('');
    try {
      const snap = await fetchAiUsageTelemetry();
      setTelemetry(snap);
    } catch (err) {
      setTelemetryError(err instanceof Error ? err.message : 'Unable to fetch AI status.');
    } finally {
      setLoadingTelemetry(false);
    }
  }, []);

  const refreshSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const list = await fetchAegisOneSessions(user);
      setSessions(list);
    } finally {
      setLoadingSessions(false);
    }
  }, [user]);

  // Load saved sessions & read-only AI status when drawer opens (zero AI generation calls!).
  useEffect(() => {
    if (!open) return;
    void refreshSessions();
    void refreshTelemetry();
  }, [open, refreshSessions, refreshTelemetry]);

  useEffect(() => {
    setStorageMode(user?.emailVerified ? 'firestore' : 'session');
  }, [user]);

  useEffect(() => {
    if (activeTab === 'command') {
      scrollEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
  }, [turns, loading, activeTab]);

  // Cancel any active stream when drawer closes or unmounts
  useEffect(() => {
    if (!open && activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
      setLoading(false);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
    };
  }, []);

  const persistSessionSnapshot = useCallback(
    async (
      nextId: string,
      nextTitle: string,
      nextTurns: DrawerTurn[],
      nextActions: AegisOneProposedAction[]
    ) => {
      const persisted = toPersistedTurns(nextTurns);
      if (persisted.length === 0 && nextActions.length === 0) return;
      const mode = await saveAegisOneSession(user, {
        id: nextId,
        title: nextTitle || persisted[0]?.content.slice(0, 80) || 'AEGIS ONE Session',
        activeModule,
        orgScopeLabel,
        turns: persisted,
        pendingActions: nextActions,
      });
      setStorageMode(mode);
      void refreshSessions();
    },
    [activeModule, orgScopeLabel, refreshSessions, user]
  );

  // Deterministic preview retrieval for read-only roles (e.g., Auditor)
  const auditorSearchPreview = useMemo(() => {
    if (!searchData || canRunAi) return [];
    const pkt = buildAegisOneContextPacket({
      question: input.trim(),
      activeModule,
      orgId: activeOrgId,
      userRole: currentRole,
      isPlatformAdmin: isAdmin,
      data: searchData,
      moduleStatuses,
      fallbackWorkspaceContext: workspaceContext,
    });
    return pkt.retrievedRecords.slice(0, 8);
  }, [activeModule, activeOrgId, canRunAi, currentRole, input, isAdmin, moduleStatuses, searchData, workspaceContext]);

  if (!open) return null;

  function stopActiveStream() {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    setTurns((prev) =>
      prev.map((t) =>
        t.streaming ? { ...t, streaming: false, stopped: true, ackLabel: undefined } : t
      )
    );
    setLoading(false);
  }

  function handleStartNewSession() {
    stopActiveStream();
    setError('');
    setLastFailedQuestion('');
    setSessionId(createSessionId());
    setSessionTitle('');
    setTurns([]);
    setProposedActions([]);
    setActiveTab('command');
  }

  function handleSelectSession(s: AegisOneConversationSession) {
    stopActiveStream();
    setError('');
    setLastFailedQuestion('');
    setSessionId(s.id);
    setSessionTitle(s.title);
    setTurns(
      s.turns.map((t) => ({
        id: t.id,
        role: t.role,
        content: t.content,
        createdAt: t.createdAt,
        ackLabel: undefined,
        streaming: false,
      }))
    );
    setProposedActions(s.pendingActions || []);
    setActiveTab('command');
  }

  async function handleDeleteSession(idToDelete: string) {
    await deleteAegisOneSession(user, idToDelete);
    setSessions((prev) => prev.filter((s) => s.id !== idToDelete));
    if (idToDelete === sessionId) {
      handleStartNewSession();
    }
  }

  async function submitQuestion(text: string) {
    const q = text.trim();
    if (q.length < 2) return;
    if (!canRunAi) {
      setError(
        `Role "${currentRole}" is read-only and cannot trigger AI analysis. Use the cross-module retrieved records below or Global Search.`
      );
      return;
    }

    const now = Date.now();
    if (
      loading ||
      (lastSubmitRef.current.text === q.toLowerCase() && now - lastSubmitRef.current.at < 800)
    ) {
      return;
    }
    lastSubmitRef.current = { text: q.toLowerCase(), at: now };

    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setError('');
    setLastFailedQuestion('');
    setInput('');
    setActiveTab('command');

    const computedTitle = sessionTitle || q.slice(0, 80);
    if (!sessionTitle) setSessionTitle(computedTitle);

    const userTurn: DrawerTurn = {
      id: `u-${now}`,
      role: 'user',
      content: q,
      createdAt: new Date(now).toISOString(),
    };
    const assistantTurnId = `a-${now + 1}`;
    const placeholderTurn: DrawerTurn = {
      id: assistantTurnId,
      role: 'assistant',
      content: '',
      streaming: true,
      ackLabel: multiAgent
        ? 'Coordinating Regulatory, Compliance, Risk & Document agents…'
        : useWebSearch
          ? 'Searching live sources…'
          : 'Routing to fast model…',
      createdAt: new Date(now).toISOString(),
    };

    const historyPayload = [...turns.filter((t) => !t.streaming), userTurn]
      .slice(-6)
      .map((t) => ({ role: t.role, content: t.content }));

    const nextTurnsBase = [...turns, userTurn, placeholderTurn];
    setTurns(nextTurnsBase);
    setLoading(true);

    // Build RBAC-filtered, cross-module context packet
    const contextPacket = searchData
      ? buildAegisOneContextPacket({
          question: q,
          activeModule,
          orgId: activeOrgId,
          userRole: currentRole,
          isPlatformAdmin: isAdmin,
          data: searchData,
          moduleStatuses,
          fallbackWorkspaceContext: workspaceContext,
        })
      : {
          authorizedModules: ['overview'],
          restrictedModules: [],
          retrievedRecords: [],
          verifiedContextUrls: [],
          scopedWorkspaceContext: workspaceContext,
          realRecordsCount: 0,
          demoRecordsCount: 0,
          activeModulePromptHints: [],
        };

    let receivedAnyText = false;

    try {
      if (multiAgent) {
        const res = await orchestrateAegisOne(
          {
            question: q,
            activeModule,
            orgScopeLabel,
            userRole: currentRole,
            isPlatformAdmin: isAdmin,
            workspaceContext: contextPacket.scopedWorkspaceContext,
            verifiedContextUrls: contextPacket.verifiedContextUrls,
            retrievedRecords: contextPacket.retrievedRecords.map((r) => ({
              id: r.id,
              category: r.category,
              title: r.title,
              module: r.module,
              dataOrigin: r.dataOrigin,
              snippet: r.snippet,
            })),
            authorizedModules: contextPacket.authorizedModules,
            restrictedModules: contextPacket.restrictedModules,
            history: historyPayload,
            useWebSearch,
            detailMode,
            multiAgent: true,
          },
          controller.signal
        );

        if (controller.signal.aborted) return;

        const completedTurn: DrawerTurn = {
          id: assistantTurnId,
          role: 'assistant',
          content: res.reply,
          orchestrated: res,
          retrievedRecords: contextPacket.retrievedRecords,
          streaming: false,
          stopped: false,
          createdAt: res.retrievedAt,
        };
        const updatedTurns = [...turns, userTurn, completedTurn];
        const updatedActions = [...proposedActions, ...res.proposedActions].slice(-20);
        setTurns(updatedTurns);
        setProposedActions(updatedActions);
        onLogAiQuery?.(q, res.suggestedModule, res.traceId);
        void persistSessionSnapshot(sessionId, computedTitle, updatedTurns, updatedActions);
        void refreshTelemetry();
      } else {
        const res = await streamCentralAssistantViaServer(
          {
            question: q,
            activeModule,
            orgScopeLabel,
            workspaceContext: contextPacket.scopedWorkspaceContext,
            history: historyPayload,
            useWebSearch,
            detailMode,
          },
          {
            signal: controller.signal,
            onAck: (ack) => {
              if (controller.signal.aborted) return;
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === assistantTurnId
                    ? { ...t, ackLabel: ack.cached ? ack.label : `${ack.label} · Streaming…` }
                    : t
                )
              );
            },
            onDelta: (chunk) => {
              if (controller.signal.aborted) return;
              receivedAnyText = true;
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === assistantTurnId ? { ...t, content: t.content + chunk } : t
                )
              );
            },
          }
        );

        if (controller.signal.aborted) return;
        const completedTurn: DrawerTurn = {
          id: assistantTurnId,
          role: 'assistant',
          content: res.reply,
          explainable: res,
          retrievedRecords: contextPacket.retrievedRecords,
          streaming: false,
          stopped: false,
          createdAt: res.retrievedAt,
        };
        const updatedTurns = [...turns, userTurn, completedTurn];
        setTurns(updatedTurns);
        onLogAiQuery?.(q, res.suggestedModule);
        void persistSessionSnapshot(sessionId, computedTitle, updatedTurns, proposedActions);
        void refreshTelemetry();
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setTurns((prev) =>
          prev
            .map((t) =>
              t.id === assistantTurnId
                ? t.content.trim()
                  ? { ...t, streaming: false, stopped: true, ackLabel: undefined }
                  : null
                : t
            )
            .filter(Boolean) as DrawerTurn[]
        );
        return;
      }

      const message = err instanceof Error ? err.message : 'AEGIS ONE request failed.';
      setError(message);
      setLastFailedQuestion(q);
      setTurns((prev) =>
        prev
          .map((t) => {
            if (t.id !== assistantTurnId) return t;
            if (receivedAnyText && t.content.trim()) {
              return { ...t, streaming: false, stopped: true, ackLabel: undefined };
            }
            return null;
          })
          .filter(Boolean) as DrawerTurn[]
      );
      void refreshTelemetry();
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setLoading(false);
      }
    }
  }

  async function handleApproveAndExecute(action: AegisOneProposedAction) {
    setExecutingActionId(action.id);
    setError('');
    const actor = user?.displayName || user?.email || 'Workspace User';
    const decidedAt = new Date().toISOString();
    try {
      let note = `Opened ${action.targetModule.toUpperCase()}.`;
      if (onExecuteProposedAction) {
        note = await onExecuteProposedAction(action);
      } else {
        onNavigateModule(action.targetModule);
      }
      const nextActions = proposedActions.map((a) =>
        a.id === action.id
          ? { ...a, status: 'executed' as const, decidedBy: actor, decidedAt, resultNote: note }
          : a
      );
      setProposedActions(nextActions);
      onLogApprovalDecision?.(action, 'approved_executed', note);
      void persistSessionSnapshot(sessionId, sessionTitle, turns, nextActions);
      if (action.actionType === 'navigate_module' || action.actionType === 'inspect_case') {
        onClose();
      }
    } catch (err) {
      const note = err instanceof Error ? err.message : 'Execution failed.';
      const nextActions = proposedActions.map((a) =>
        a.id === action.id
          ? { ...a, status: 'failed' as const, decidedBy: actor, decidedAt, resultNote: note }
          : a
      );
      setProposedActions(nextActions);
      onLogApprovalDecision?.(action, 'failed', note);
      setError(`Action failed: ${note}`);
      void persistSessionSnapshot(sessionId, sessionTitle, turns, nextActions);
    } finally {
      setExecutingActionId(null);
    }
  }

  function handleRejectAction(action: AegisOneProposedAction) {
    const actor = user?.displayName || user?.email || 'Workspace User';
    const decidedAt = new Date().toISOString();
    const note = 'Rejected by human reviewer; no changes executed.';
    const nextActions = proposedActions.map((a) =>
      a.id === action.id
        ? { ...a, status: 'rejected' as const, decidedBy: actor, decidedAt, resultNote: note }
        : a
    );
    setProposedActions(nextActions);
    onLogApprovalDecision?.(action, 'rejected', note);
    void persistSessionSnapshot(sessionId, sessionTitle, turns, nextActions);
  }

  const aiHealthy =
    telemetry?.configured &&
    telemetry.circuits.standard.state === 'closed';
  const aiDegraded =
    telemetry &&
    (!telemetry.configured ||
      telemetry.circuits.standard.state === 'open' ||
      telemetry.circuits.google_search.state === 'open');

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        className="w-full max-w-xl bg-[#0c0d12] border-l border-white/15 h-full flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#f0491f]/15 border border-[#f0491f]/35 flex items-center justify-center shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-[#ff8463]" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white tracking-wide truncate">
                  AEGIS ONE
                </h2>
                {telemetry && (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      aiHealthy && !aiDegraded
                        ? 'bg-emerald-400'
                        : aiDegraded
                          ? 'bg-amber-400'
                          : 'bg-zinc-500'
                    }`}
                    title={
                      aiHealthy && !aiDegraded
                        ? 'AI service healthy'
                        : 'AI service degraded or quota paused'
                    }
                  />
                )}
              </div>
              <p className="text-[10px] font-mono text-zinc-400 truncate">
                Context: {activeModule.toUpperCase()} · {currentRole.replace(/_/g, ' ')} · {orgScopeLabel}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleStartNewSession}
              className="p-1.5 text-zinc-400 hover:text-white rounded-md cursor-pointer"
              title="New conversation"
              aria-label="New conversation"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {turns.length > 0 && activeTab === 'command' && (
              <button
                type="button"
                onClick={handleStartNewSession}
                className="p-1.5 text-zinc-400 hover:text-white rounded-md cursor-pointer"
                title="Clear current view"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-zinc-400 hover:text-white rounded-md cursor-pointer"
              aria-label="Close AEGIS ONE"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-3 py-2 border-b border-white/10 bg-white/[0.02] flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'command', label: 'Command', icon: Bot },
              { id: 'history', label: `History (${sessions.length})`, icon: History },
              {
                id: 'approvals',
                label: pendingApprovalCount > 0 ? `Approvals (${pendingApprovalCount})` : 'Approvals',
                icon: ShieldCheck,
              },
              { id: 'usage', label: 'Usage', icon: Activity },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-white/15 text-white border border-white/20'
                    : 'text-zinc-400 hover:text-white border border-transparent'
                }`}
              >
                <Icon className="w-3 h-3 shrink-0" />
                {tab.label}
              </button>
            );
          })}
          <span className="ml-auto text-[10px] font-mono text-zinc-500 inline-flex items-center gap-1 whitespace-nowrap px-1">
            <Database className="w-2.5 h-2.5" />
            {storageMode === 'firestore' ? 'Saved' : 'Session'}
          </span>
        </div>

        {/* Main Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {activeTab === 'history' && (
            <AegisOneHistoryPanel
              sessions={sessions}
              activeSessionId={sessionId}
              loading={loadingSessions}
              signedIn={Boolean(user?.emailVerified)}
              query={historyQuery}
              onQueryChange={setHistoryQuery}
              onNewSession={handleStartNewSession}
              onSelectSession={handleSelectSession}
              onDeleteSession={(id) => void handleDeleteSession(id)}
            />
          )}

          {activeTab === 'approvals' && (
            <AegisOneApprovalsPanel
              actions={proposedActions}
              userRole={currentRole}
              isPlatformAdmin={isAdmin}
              executingId={executingActionId}
              onApproveAndExecute={(a) => void handleApproveAndExecute(a)}
              onRejectAction={handleRejectAction}
            />
          )}

          {activeTab === 'usage' && (
            <AegisOneUsagePanel
              telemetry={telemetry}
              loading={loadingTelemetry}
              error={telemetryError}
              onRefresh={() => void refreshTelemetry()}
            />
          )}

          {activeTab === 'command' && (
            <>
              {!canRunAi && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-2">
                  <div className="flex items-center gap-1.5 font-medium">
                    <Lock className="w-3.5 h-3.5" />
                    Read-only Role ({currentRole})
                  </div>
                  <p className="text-[11px] text-amber-100/80">
                    AI orchestration is disabled for this role by RBAC policy. You can still inspect deterministic cross-module records below.
                  </p>
                  {auditorSearchPreview.length > 0 && (
                    <div className="space-y-1 pt-1">
                      {auditorSearchPreview.map((rec) => (
                        <button
                          key={rec.id}
                          type="button"
                          onClick={() => {
                            onNavigateModule(rec.module);
                            onClose();
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg bg-black/30 hover:bg-black/50 text-[11px] text-zinc-200 cursor-pointer flex items-center justify-between gap-2"
                        >
                          <span className="truncate">
                            [{rec.module.toUpperCase()}] {rec.title}
                          </span>
                          <ArrowRight className="w-3 h-3 shrink-0 text-zinc-400" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {turns.length === 0 && (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
                    <div className="text-xs font-medium text-zinc-100">
                      Unified Intelligence across all 12 modules
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">
                      Coordinates specialist <strong className="text-zinc-200">Regulatory</strong>, <strong className="text-zinc-200">Compliance</strong>, <strong className="text-zinc-200">Risk</strong>, and <strong className="text-zinc-200">Document</strong> agents with RBAC-scoped context, verified citations, and human-in-the-loop approval gates.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 px-1">
                      Suggested for {activeModule.toUpperCase()}
                    </div>
                    {modulePromptHints.map((qp) => (
                      <button
                        key={qp}
                        type="button"
                        disabled={!canRunAi}
                        onClick={() => void submitQuestion(qp)}
                        className="w-full text-left px-3 py-2 text-xs text-zinc-300 bg-white/[0.03] hover:bg-white/[0.08] disabled:opacity-50 border border-white/10 rounded-xl transition-colors cursor-pointer"
                      >
                        {qp}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {turns.map((t) => {
                const orch = t.orchestrated;
                const totalLabel = formatLatency(orch?.totalMs ?? t.explainable?.totalMs);
                const ttftLabel = formatLatency(t.explainable?.ttftMs);
                const showRetrieved = expandedEvidenceTurnId === t.id;
                const turnPendingActions =
                  orch?.proposedActions.filter((a) =>
                    proposedActions.some((pa) => pa.id === a.id && pa.status === 'pending_approval')
                  ).length ?? 0;

                return (
                  <div key={t.id} className={t.role === 'user' ? 'flex justify-end' : 'space-y-2.5'}>
                    {t.role === 'user' ? (
                      <div className="max-w-[85%] px-3.5 py-2.5 rounded-2xl bg-sky-600 text-white text-xs leading-relaxed">
                        {t.content}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {/* Main unified reply */}
                        <div className="px-3.5 py-2.5 rounded-2xl bg-white/[0.05] border border-white/10 text-zinc-100 text-xs leading-relaxed whitespace-pre-wrap">
                          {t.content ? (
                            <>
                              {t.content}
                              {t.streaming && (
                                <span
                                  aria-hidden="true"
                                  className="inline-block w-1.5 h-3.5 ml-0.5 bg-emerald-400 align-middle animate-pulse"
                                />
                              )}
                            </>
                          ) : (
                            <div className="flex items-center gap-2 text-zinc-400">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff8463] shrink-0" />
                              <span>{t.ackLabel || 'Preparing response…'}</span>
                            </div>
                          )}
                        </div>

                        {t.streaming && t.content && t.ackLabel && (
                          <div className="flex items-center gap-1.5 px-1 text-[10px] font-mono text-zinc-500">
                            <Loader2 className="w-2.5 h-2.5 animate-spin text-emerald-400" />
                            <span>{t.ackLabel}</span>
                          </div>
                        )}

                        {t.stopped && (
                          <div className="px-1 text-[10px] font-mono text-amber-400/90">
                            Response stopped before completion.
                          </div>
                        )}

                        {/* Performance + Traceability strip */}
                        {!t.streaming && (orch || t.explainable) && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[10px] font-mono text-zinc-400">
                            <span className="inline-flex items-center gap-1 text-emerald-400/90">
                              <Zap className="w-2.5 h-2.5" />
                              {orch?.cached || t.explainable?.cached
                                ? `Cached${totalLabel ? ` · ${totalLabel}` : ''}`
                                : `${ttftLabel ? `First text ${ttftLabel} · ` : ''}${totalLabel || ''}`}
                            </span>
                            {(orch?.model || t.explainable?.model) && (
                              <span className="text-zinc-500">
                                · {orch?.model || t.explainable?.model}
                              </span>
                            )}
                            {orch?.intent && (
                              <span className="text-sky-300/90">
                                · {orch.intent.replace(/_/g, ' ')}
                              </span>
                            )}
                            {orch?.traceId && (
                              <span className="text-zinc-500">· {orch.traceId}</span>
                            )}
                          </div>
                        )}

                        {orch?.rbacNotice && (
                          <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[10px] text-amber-200 flex items-center gap-1.5">
                            <Lock className="w-3 h-3 shrink-0" />
                            {orch.rbacNotice}
                          </div>
                        )}

                        {/* Cross-module retrieved context toggle */}
                        {t.retrievedRecords && t.retrievedRecords.length > 0 && !t.streaming && (
                          <div className="rounded-xl bg-white/[0.02] border border-white/10 overflow-hidden">
                            <button
                              type="button"
                              onClick={() => setExpandedEvidenceTurnId(showRetrieved ? null : t.id)}
                              className="w-full px-3 py-2 text-[11px] text-zinc-300 flex items-center justify-between gap-2 hover:bg-white/[0.04] cursor-pointer"
                            >
                              <span className="inline-flex items-center gap-1.5">
                                <Layers className="w-3 h-3 text-sky-400" />
                                Retrieved Context ({t.retrievedRecords.length} cross-module records)
                              </span>
                              {showRetrieved ? (
                                <ChevronUp className="w-3 h-3 text-zinc-400" />
                              ) : (
                                <ChevronDown className="w-3 h-3 text-zinc-400" />
                              )}
                            </button>
                            {showRetrieved && (
                              <div className="px-3 pb-2.5 space-y-1.5 border-t border-white/10 pt-2">
                                {t.retrievedRecords.map((rec) => (
                                  <div
                                    key={rec.id}
                                    className="text-[10px] flex items-center justify-between gap-2 text-zinc-400"
                                  >
                                    <span className="truncate">
                                      <span className="font-mono text-zinc-300 uppercase">
                                        {rec.module}
                                      </span>{' '}
                                      · {rec.title}
                                      {rec.dataOrigin ? ` [${rec.dataOrigin}]` : ''}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onNavigateModule(rec.module);
                                        onClose();
                                      }}
                                      className="text-sky-400 hover:text-sky-300 shrink-0 cursor-pointer"
                                    >
                                      Open
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Specialist Agents Grid */}
                        {orch && orch.activatedAgents.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {orch.activatedAgents.map((ag) => (
                              <div
                                key={ag.agentId}
                                className={`p-2.5 rounded-xl border space-y-1 ${
                                  ag.status === 'restricted'
                                    ? 'bg-zinc-900/60 border-white/10 opacity-75'
                                    : 'bg-white/[0.03] border-white/10'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="text-[11px] font-semibold text-zinc-100 truncate">
                                    {ag.name}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono shrink-0 ${
                                      ag.status === 'restricted'
                                        ? 'bg-zinc-800 text-zinc-400'
                                        : ag.sourceOrigin === 'verified_record'
                                          ? 'bg-emerald-500/15 text-emerald-300'
                                          : ag.sourceOrigin === 'web_grounded'
                                            ? 'bg-sky-500/15 text-sky-300'
                                            : 'bg-amber-500/15 text-amber-200'
                                    }`}
                                  >
                                    {ag.status === 'restricted'
                                      ? 'RBAC'
                                      : ag.sourceOrigin === 'verified_record'
                                        ? 'Verified'
                                        : ag.sourceOrigin === 'web_grounded'
                                          ? 'Web'
                                          : 'AI'}
                                  </span>
                                </div>
                                <p className="text-[10px] text-zinc-400 leading-relaxed">
                                  {ag.summary}
                                </p>
                                {ag.findings.length > 0 && (
                                  <ul className="text-[10px] text-zinc-300 list-disc list-inside space-y-0.5">
                                    {ag.findings.slice(0, 2).map((f, idx) => (
                                      <li key={idx}>{f}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Evidence-linked Recommendations */}
                        {orch && orch.recommendations.length > 0 && (
                          <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-2">
                            <div className="text-[11px] font-semibold text-zinc-200">
                              Evidence-Linked Recommendations
                            </div>
                            {orch.recommendations.map((rec) => (
                              <div key={rec.id} className="text-[11px] space-y-0.5 border-b border-white/5 pb-1.5 last:border-b-0 last:pb-0">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium text-zinc-100">{rec.title}</span>
                                  <span className="text-[9px] font-mono uppercase text-zinc-400 shrink-0">
                                    {rec.priority} · {rec.module}
                                  </span>
                                </div>
                                <div className="text-zinc-400 text-[10px] leading-relaxed">
                                  {rec.rationale}
                                </div>
                                {rec.evidenceRefs.length > 0 && (
                                  <div className="text-[10px] font-mono text-emerald-300/80">
                                    Evidence: {rec.evidenceRefs.join(', ')}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Queued proposed actions notice */}
                        {turnPendingActions > 0 && (
                          <ProposedActionsNotice
                            count={turnPendingActions}
                            onOpenApprovals={() => setActiveTab('approvals')}
                          />
                        )}

                        {/* Explainable AI & Verified Citations */}
                        {orch && !t.streaming && (
                          <ExplainableAiCard
                            theme="dark"
                            compact
                            finding={{
                              explanation: `Multi-agent orchestration (${orch.activatedAgents.filter((a) => a.status === 'active').length} active specialist agents) synthesizing RBAC-scoped workspace records.`,
                              supportingEvidence: (t.retrievedRecords || [])
                                .slice(0, 4)
                                .map((r) => `[${r.module.toUpperCase()}] ${r.title}`),
                              sourceReferences: orch.sourceReferences
                                .filter((s) => !s.url || Boolean(sanitizeHttpUrl(s.url)))
                                .map((s) => ({
                                  label: s.label,
                                  url: s.url ? sanitizeHttpUrl(s.url) : '',
                                  module: s.module,
                                })),
                              confidence: orch.confidence,
                              uncertaintyNote:
                                orch.missingData.length > 0
                                  ? `Missing data: ${orch.missingData.join('; ')}`
                                  : 'Verify statutory filings and dates against official government portals.',
                              modelUsed: orch.model,
                              sourceTypeLabel: useWebSearch
                                ? 'Web + Workspace Grounded'
                                : 'Workspace Grounded (Verified)',
                              limitations: orch.limitations,
                              humanVerificationStatus: orch.humanVerificationStatus,
                              retrievedAt: orch.retrievedAt,
                            }}
                          />
                        )}

                        {orch && orch.sourceReferences.some((s) => s.url) && (
                          <div className="flex flex-wrap gap-1.5 px-1">
                            {orch.sourceReferences
                              .filter((s) => Boolean(sanitizeHttpUrl(s.url)))
                              .slice(0, 4)
                              .map((s, idx) => (
                                <a
                                  key={`${s.url}-${idx}`}
                                  href={sanitizeHttpUrl(s.url)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 text-[10px] text-sky-300"
                                >
                                  <span className="max-w-[160px] truncate">{s.label}</span>
                                  <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                </a>
                              ))}
                          </div>
                        )}

                        {t.explainable && !orch && !t.streaming && (
                          <ExplainableAiCard
                            theme="dark"
                            compact
                            finding={{
                              explanation: t.explainable.explanation,
                              supportingEvidence: t.explainable.supportingEvidence,
                              sourceReferences: t.explainable.sourceReferences,
                              confidence: t.explainable.confidence,
                              uncertaintyNote: t.explainable.uncertaintyNote,
                              modelUsed: t.explainable.model || undefined,
                              sourceTypeLabel: useWebSearch ? 'Web Grounded' : 'Workspace Grounded',
                              limitations: [
                                'Outputs synthesize workspace records and model reasoning — not formal legal advice.',
                              ],
                              humanVerificationStatus: t.explainable.humanVerificationStatus,
                              retrievedAt: t.explainable.retrievedAt,
                            }}
                          />
                        )}

                        {/* Follow-up suggestions */}
                        {orch && orch.followUpSuggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {orch.followUpSuggestions.map((f) => (
                              <button
                                key={f}
                                type="button"
                                disabled={loading || !canRunAi}
                                onClick={() => void submitQuestion(f)}
                                className="px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-[10px] text-zinc-300 cursor-pointer disabled:opacity-50"
                              >
                                {f}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {error && (
                <div className="px-3 py-2.5 text-xs text-red-200 bg-red-500/10 border border-red-500/30 rounded-lg space-y-2">
                  <div>{error}</div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {lastFailedQuestion && canRunAi && (
                      <button
                        type="button"
                        onClick={() => void submitQuestion(lastFailedQuestion)}
                        className="px-2.5 py-1 text-[10px] font-medium bg-white/10 hover:bg-white/20 text-white rounded inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-2.5 h-2.5" />
                        Retry Query
                      </button>
                    )}
                    {useWebSearch && (error.toLowerCase().includes('quota') || error.includes('429')) && (
                      <button
                        type="button"
                        onClick={() => {
                          setUseWebSearch(false);
                          setError('');
                        }}
                        className="px-2.5 py-1 text-[10px] font-medium bg-white/10 hover:bg-white/20 text-white rounded cursor-pointer"
                      >
                        Disable Live Web Search
                      </button>
                    )}
                  </div>
                </div>
              )}
              <div ref={scrollEndRef} />
            </>
          )}
        </div>

        {/* Footer Composer (always visible on Command tab) */}
        {activeTab === 'command' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitQuestion(input);
            }}
            className="p-3 border-t border-white/10 bg-white/[0.02] space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 px-1 flex-wrap">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 cursor-pointer" title="Coordinate Regulatory, Compliance, Risk & Document specialist agents">
                  <input
                    type="checkbox"
                    checked={multiAgent}
                    onChange={(e) => setMultiAgent(e.target.checked)}
                  />
                  <Bot className="w-3 h-3 text-[#ff8463]" />
                  Multi-agent
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useWebSearch}
                    onChange={(e) => setUseWebSearch(e.target.checked)}
                  />
                  <Globe className="w-3 h-3" />
                  Live search
                </label>
              </div>
              <div className="inline-flex items-center rounded-md border border-white/10 bg-zinc-900/80 p-0.5 text-[10px] font-mono">
                <button
                  type="button"
                  onClick={() => setDetailMode('concise')}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    detailMode === 'concise'
                      ? 'bg-sky-600/80 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Concise
                </button>
                <button
                  type="button"
                  onClick={() => setDetailMode('detailed')}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    detailMode === 'detailed'
                      ? 'bg-sky-600/80 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Detailed
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  canRunAi
                    ? `Ask AEGIS ONE (${activeModule.toUpperCase()} context)...`
                    : 'Filter retrieved records (read-only role)...'
                }
                className="flex-1 px-3 py-2 text-xs bg-zinc-900 border border-white/15 rounded-xl text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
              />
              {loading ? (
                <button
                  type="button"
                  onClick={stopActiveStream}
                  className="p-2 bg-red-600/90 hover:bg-red-500 text-white rounded-xl cursor-pointer"
                  aria-label="Stop response"
                  title="Stop generating"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!canRunAi || input.trim().length < 2}
                  className="p-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white rounded-xl cursor-pointer"
                  aria-label="Send command"
                >
                  <Send className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>
        )}
      </aside>
    </div>
  );
}
