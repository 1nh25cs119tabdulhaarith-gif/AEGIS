import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  GitBranch,
  Grid3X3,
  List,
  Loader2,
  Mic,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  AuditLog,
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusAuditLog,
  RegulusPolicy,
  ResearchRecord,
  SystemAuditEvent,
  VeritasCase,
} from '../types/aegis';
import { RegulusStatusLabel, VeritasStatusLabel } from './StatusIndicator';
import { formatUtcDateDisplay } from '../lib/veritasEngine';
import {
  classifyDeadlineUrgency,
  compileComplianceRisks,
  computeReadinessMetrics,
} from '../lib/complianceEngine';
import {
  fetchAiServiceStatus,
  fetchRegulusMonitorStatus,
  type RegulusMonitorStatusSnapshot,
} from '../lib/aegisApi';
import { AEGIS_MODULES } from '../lib/modules';
import type { ModuleStatusSummary } from '../lib/moduleStatus';
import { AdvancedReportsPanel } from './AdvancedReportsPanel';
import { ActivityAuditTimeline } from './ActivityAuditTimeline';

interface OverviewViewProps {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  documentsByCase: Record<string, CaseDocument[]>;
  deadlines: ComplianceDeadline[];
  auditsByCase: Record<string, AuditLog[]>;
  regulusAuditLogs: RegulusAuditLog[];
  researchRecords: ResearchRecord[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  systemAuditLogs: SystemAuditEvent[];
  organisations: Organisation[];
  orgScopeLabel: string;
  generatedBy: string;
  signedIn: boolean;
  isAdmin?: boolean;
  unreadNotifCount?: number;
  moduleStatuses?: ModuleStatusSummary[];
  onReportExported?: (format: 'pdf' | 'xlsx', includeDemo: boolean) => void;
  onNavigate: (route: string) => void;
  onInspectCase: (caseId: string) => void;
  onOpenSearch?: () => void;
  onOpenVoice?: () => void;
  onOpenAssistant?: () => void;
}

interface HealthSnapshot {
  loading: boolean;
  backendOk: boolean | null;
  aiConfigured: boolean | null;
  aiStandardState: string;
  searchState: string;
  monitor: RegulusMonitorStatusSnapshot | null;
  checkedAtUtc: string;
  error: string;
}

export function OverviewView({
  cases,
  policies,
  documentsByCase,
  deadlines,
  auditsByCase,
  regulusAuditLogs,
  researchRecords,
  regulatoryUpdates,
  systemAuditLogs,
  organisations,
  orgScopeLabel,
  generatedBy,
  signedIn,
  isAdmin = false,
  unreadNotifCount = 0,
  moduleStatuses = [],
  onReportExported,
  onNavigate,
  onInspectCase,
  onOpenSearch,
  onOpenVoice,
  onOpenAssistant,
}: OverviewViewProps) {
  const realCount = cases.filter((c) => c.dataOrigin === 'real').length;
  const demoCount = cases.filter((c) => c.dataOrigin === 'demo').length;
  const [scopeFilter, setScopeFilter] = useState<'all' | 'real'>(
    signedIn && realCount > 0 ? 'real' : 'all'
  );
  const [moduleLayout, setModuleLayout] = useState<'cards' | 'table'>('cards');

  const visibleCases =
    scopeFilter === 'real' ? cases.filter((c) => c.dataOrigin === 'real') : cases;
  const visiblePolicies =
    scopeFilter === 'real' ? policies.filter((p) => p.dataOrigin === 'real') : policies;
  const visibleDeadlines =
    scopeFilter === 'real' ? deadlines.filter((d) => d.dataOrigin === 'real') : deadlines;

  const pendingCount = visibleCases.filter((c) => c.status === 'Pending').length;
  const needsEvidenceCount = visibleCases.filter((c) => c.status === 'Needs More Evidence').length;
  const reviewCount = visibleCases.filter((c) => c.status === 'Under Review').length;
  const expiredCount = visibleCases.filter(
    (c) => c.validityStatus === 'expired' && c.status !== 'Resolved'
  ).length;
  const attentionPolicies = visiblePolicies.filter((p) => p.status !== 'Compliant');

  const deadlineUrgency = classifyDeadlineUrgency(visibleDeadlines);

  const readiness = computeReadinessMetrics({
    cases,
    policies,
    documentsByCase,
    deadlines,
    realOnly: scopeFilter === 'real',
  });

  const risks = compileComplianceRisks(visibleCases, visiblePolicies, visibleDeadlines);
  const highRisks = risks.filter((r) => r.severity === 'high').length;

  const [health, setHealth] = useState<HealthSnapshot>({
    loading: true,
    backendOk: null,
    aiConfigured: null,
    aiStandardState: 'unknown',
    searchState: 'unknown',
    monitor: null,
    checkedAtUtc: '',
    error: '',
  });

  // Read-only health check — never triggers Gemini AI generation calls.
  const refreshSystemHealth = useCallback(async () => {
    setHealth((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const [aiRes, monitorRes] = await Promise.allSettled([
        fetchAiServiceStatus(),
        fetchRegulusMonitorStatus(),
      ]);
      const aiObj = aiRes.status === 'fulfilled' ? aiRes.value : null;
      const circuits =
        aiObj && typeof aiObj.circuits === 'object' && aiObj.circuits !== null
          ? (aiObj.circuits as Record<string, { state?: string }>)
          : {};
      const monitorObj = monitorRes.status === 'fulfilled' ? monitorRes.value : null;
      const backendOk = aiRes.status === 'fulfilled' || monitorRes.status === 'fulfilled';
      setHealth({
        loading: false,
        backendOk,
        aiConfigured: typeof aiObj?.configured === 'boolean' ? aiObj.configured : null,
        aiStandardState: circuits.standard?.state || 'unknown',
        searchState: circuits.google_search?.state || 'unknown',
        monitor: monitorObj,
        checkedAtUtc: new Date().toISOString().slice(11, 19) + ' UTC',
        error: backendOk ? '' : 'Status endpoints unreachable.',
      });
    } catch (err) {
      setHealth((prev) => ({
        ...prev,
        loading: false,
        backendOk: false,
        checkedAtUtc: new Date().toISOString().slice(11, 19) + ' UTC',
        error: err instanceof Error ? err.message : 'Unable to check service status.',
      }));
    }
  }, []);

  useEffect(() => {
    void refreshSystemHealth();
  }, [refreshSystemHealth]);

  const pendingVeritasApprovals = visibleCases.filter((c) => c.status === 'Under Review');
  const pendingRegulusApprovals = regulatoryUpdates.filter(
    (u) => u.humanVerificationStatus === 'pending_human_review'
  );
  const totalPendingApprovals = pendingVeritasApprovals.length + pendingRegulusApprovals.length;

  const moduleMetaById = new Map(AEGIS_MODULES.map((m) => [m.id, m]));
  const scoreValue = readiness.score ?? 0;
  const ringCircumference = 2 * Math.PI * 36;
  const ringOffset = ringCircumference * (1 - Math.max(0, Math.min(100, scoreValue)) / 100);
  const ringStroke =
    readiness.score === null
      ? '#52525b'
      : readiness.score >= 75
        ? '#34d399'
        : readiness.score >= 45
          ? '#fbbf24'
          : '#f87171';

  return (
    <div className="space-y-8">
      {/* Futuristic AEGIS OneVoice Desktop Command Centre Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-white/12 bg-[#07090f]/88 backdrop-blur-xl p-6 sm:p-8 shadow-[0_30px_90px_-30px_rgba(0,0,0,0.95)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-80 h-80 rounded-full opacity-28 blur-3xl"
          style={{ background: 'radial-gradient(circle, #1d4fd6 0%, transparent 70%)' }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-28 left-1/4 w-72 h-72 rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #dc2626 0%, transparent 70%)' }}
        />

        <div className="relative flex flex-col xl:flex-row xl:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center gap-2 font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.18em] text-zinc-400">
              <span className="w-2 h-2 rounded-sm bg-[#1d4fd6] ring-2 ring-[#f5e72d]/80" />
              AEGIS OneVoice · Unified Command Centre
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] leading-[1.08] text-[#f5f5f2]">
              Compliance Overview
            </h1>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Live command deck unifying VERITAS contradiction verification, REGULUS policy obligations, PRISM readiness, CHRONOS deadlines, and SENTINEL risks inside one obsidian workspace.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs font-mono tabular-nums text-zinc-300">
              <span className="inline-flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-[#f0491f]" />
                <strong className="text-white">{unreadNotifCount}</strong> alerts
              </span>
              <span className="text-zinc-600">·</span>
              <span>
                <strong className="text-white">{totalPendingApprovals}</strong> pending sign-off
              </span>
              <span className="text-zinc-600">·</span>
              <span className={deadlineUrgency.overdue.length > 0 ? 'text-red-300' : 'text-zinc-300'}>
                <strong className={deadlineUrgency.overdue.length > 0 ? 'text-red-200' : 'text-white'}>
                  {deadlineUrgency.overdue.length}
                </strong>{' '}
                overdue
              </span>
              <span className="text-zinc-600">·</span>
              <span className="text-zinc-400">
                {realCount} real · {demoCount} demo
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row xl:flex-col items-start sm:items-center xl:items-end gap-4 shrink-0">
            {/* Circular Glowing AI, Voice & Search Command Orbs */}
            <div className="flex items-center gap-2.5">
              {onOpenSearch && (
                <button
                  type="button"
                  onClick={onOpenSearch}
                  title="Global Intelligence Search (Cmd/Ctrl+K)"
                  className="h-11 w-11 rounded-full bg-white/[0.06] border border-white/15 hover:bg-white/[0.12] hover:border-white/30 text-zinc-200 hover:text-white inline-flex items-center justify-center transition-all cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
              )}
              {onOpenVoice && (
                <button
                  type="button"
                  onClick={onOpenVoice}
                  title="AEGIS Voice Command"
                  className="h-11 w-11 rounded-full bg-red-600/15 border border-red-500/50 hover:bg-red-600/25 text-red-300 shadow-[0_0_26px_-6px_rgba(220,38,38,0.8)] inline-flex items-center justify-center transition-all cursor-pointer"
                >
                  <Mic className="w-4 h-4" />
                </button>
              )}
              {onOpenAssistant && (
                <button
                  type="button"
                  onClick={onOpenAssistant}
                  className="h-11 px-4 rounded-full bg-[#1d4fd6] hover:bg-[#255be8] border border-white/20 text-white text-xs font-semibold shadow-[0_0_28px_-6px_rgba(29,79,214,0.85)] inline-flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  Ask AEGIS ONE
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('/module/nexus')}
                title="Cross-Module Automations"
                className="h-11 w-11 rounded-full bg-white/[0.06] border border-white/15 hover:bg-white/[0.12] text-zinc-200 hover:text-white inline-flex items-center justify-center transition-all cursor-pointer"
              >
                <GitBranch className="w-4 h-4" />
              </button>
            </div>

            {/* Scope Filter Pill Switcher */}
            <div className="inline-flex items-center gap-1 p-1 bg-[#11141e]/90 border border-white/12 rounded-full text-xs">
              <button
                type="button"
                onClick={() => setScopeFilter('all')}
                className={`px-3.5 py-1 rounded-full font-medium cursor-pointer transition-all ${
                  scopeFilter === 'all'
                    ? 'bg-[#f5f5f2] text-[#050507]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                All ({cases.length})
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter('real')}
                className={`px-3.5 py-1 rounded-full font-medium cursor-pointer transition-all ${
                  scopeFilter === 'real'
                    ? 'bg-[#f5f5f2] text-[#050507]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Real only ({realCount})
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Glowing 4-Card KPI Deck */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            label: 'Awaiting Evidence',
            value: pendingCount + needsEvidenceCount,
            sub: `${pendingCount} pending · ${needsEvidenceCount} need evidence`,
            accent: '#f5e72d',
            tone: 'text-[#f5f5f2]',
          },
          {
            label: 'Under Human Review',
            value: reviewCount,
            sub: 'Ready for reviewer approval gate',
            accent: '#1d4fd6',
            tone: 'text-[#9ec0ff]',
          },
          {
            label: 'Expired Documents',
            value: expiredCount,
            sub: 'Evaluated by expiry date (UTC)',
            accent: '#f0491f',
            tone: expiredCount > 0 ? 'text-red-300' : 'text-emerald-300',
          },
          {
            label: 'REGULUS & Research',
            value: visiblePolicies.length,
            sub: `${attentionPolicies.length} attention · ${researchRecords.length} snapshots`,
            accent: '#10b981',
            tone: 'text-[#f5f5f2]',
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0e15]/85 backdrop-blur-md p-5 hover:border-white/20 transition-colors"
          >
            <span
              className="absolute inset-x-0 top-0 h-[2px]"
              style={{ background: `linear-gradient(90deg, ${kpi.accent}, transparent)` }}
            />
            <div className="text-xs font-medium text-zinc-400">{kpi.label}</div>
            <div className={`mt-2.5 text-3xl font-bold font-mono tabular-nums ${kpi.tone}`}>
              {kpi.value}
            </div>
            <div className="mt-1.5 text-xs text-zinc-500">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Desktop 2-Column Intelligence Row: PRISM Readiness Ring + System Health */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <section className="xl:col-span-7 rounded-2xl border border-white/10 bg-[#0b0e15]/85 backdrop-blur-md p-6 flex flex-col sm:flex-row items-start sm:items-center gap-6">
          <div className="relative w-24 h-24 shrink-0">
            <svg viewBox="0 0 88 88" className="w-full h-full -rotate-90">
              <circle
                cx="44"
                cy="44"
                r="36"
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="7"
              />
              <circle
                cx="44"
                cy="44"
                r="36"
                fill="none"
                stroke={ringStroke}
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="transition-all duration-500"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xl font-bold font-mono tabular-nums text-[#f5f5f2]">
                {readiness.score === null ? '—' : readiness.score}
              </span>
              <span className="text-[9px] font-mono uppercase tracking-wider text-zinc-500">
                / 100
              </span>
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#f5f5f2]">
                PRISM Compliance Readiness
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('/module/prism')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#7da8ff] hover:text-white cursor-pointer"
              >
                Open PRISM
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              {readiness.scope === 'real_only'
                ? `Real-only scope (${readiness.excludedDemoCount} fictional demo records excluded)`
                : 'Demo preview scope (sign in and save real records for live organisation readiness)'}
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs font-mono text-zinc-300 tabular-nums">
              <span>VERITAS: {readiness.casesResolved}/{readiness.casesTotal}</span>
              <span>Evidence: {readiness.evidenceCoveragePct}%</span>
              <span>REGULUS: {readiness.policiesCompliant}/{readiness.policiesTotal}</span>
              <span>Overdue: {readiness.deadlinesOverdueCount}/{readiness.deadlinesOpenCount}</span>
            </div>
            <div className="text-[11px] text-zinc-500">{readiness.formulaNote}</div>
            <div className="pt-1 flex flex-wrap gap-2">
              {[
                'Compliance Digital Twin',
                '30/60/90-Day Forecast',
                'Knowledge Graph',
              ].map((label) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => onNavigate('/module/prism')}
                  className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.04] hover:bg-white/[0.1] border border-white/12 text-zinc-200 hover:text-white transition-colors cursor-pointer"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="xl:col-span-5 rounded-2xl border border-white/10 bg-[#0b0e15]/85 backdrop-blur-md p-6 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#7da8ff] shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-[#f5f5f2]">
                  System Health &amp; Services
                </h2>
                <p className="text-[11px] text-zinc-500">
                  Read-only check · {health.checkedAtUtc || 'now'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={health.loading}
              onClick={() => void refreshSystemHealth()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-zinc-300 bg-white/[0.05] border border-white/12 hover:bg-white/[0.1] rounded-full disabled:opacity-50 cursor-pointer"
            >
              {health.loading ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              Refresh
            </button>
          </div>
          {health.error && (
            <div className="text-xs text-amber-200 bg-amber-500/12 border border-amber-500/30 rounded-lg px-3 py-2">
              {health.error} Cached and Firestore records remain accessible.
            </div>
          )}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2.5 space-y-0.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">Backend API</div>
              <div className={`font-mono font-semibold ${health.backendOk === true ? 'text-emerald-300' : health.backendOk === false ? 'text-red-300' : 'text-zinc-400'}`}>
                {health.loading ? 'Checking…' : health.backendOk ? 'Online' : 'Degraded'}
              </div>
            </div>
            <div className="bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2.5 space-y-0.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">AI Quota</div>
              <div className={`font-mono font-semibold ${health.aiStandardState === 'open' ? 'text-amber-300' : health.aiConfigured ? 'text-emerald-300' : 'text-zinc-400'}`}>
                {health.loading
                  ? 'Checking…'
                  : !health.aiConfigured
                    ? 'Not Set'
                    : health.aiStandardState === 'open'
                      ? 'Paused'
                      : 'Available'}
              </div>
            </div>
            <div className="bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2.5 space-y-0.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">RSS Feeds</div>
              <div className={`font-mono font-semibold ${health.monitor?.sourceStatus === 'ok' ? 'text-emerald-300' : health.monitor?.sourceStatus === 'error' ? 'text-red-300' : 'text-zinc-400'}`}>
                {health.loading
                  ? 'Checking…'
                  : health.monitor?.sourceStatus === 'ok'
                    ? 'Synced'
                    : health.monitor?.sourceStatus === 'partial'
                      ? 'Partial'
                      : health.monitor?.sourceStatus === 'error'
                        ? 'Unreachable'
                        : 'Ready'}
              </div>
            </div>
            <div className="bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2.5 space-y-0.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">Firestore</div>
              <div className={`font-mono font-semibold ${signedIn ? 'text-emerald-300' : 'text-amber-300'}`}>
                {signedIn ? `Live (${organisations.length} org${organisations.length === 1 ? '' : 's'})` : 'Demo Mode'}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Floating 12-Module Intelligence Bento Cards (matches OrbitHome dossier system) */}
      {moduleStatuses.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-500">
                Twelve Regulatory Intelligences
              </div>
              <h2 className="text-lg font-semibold text-[#f5f5f2] mt-0.5">
                Live Module Matrix &amp; Blockers
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-full border border-white/12 bg-[#0b0e15]">
                <button
                  type="button"
                  onClick={() => setModuleLayout('cards')}
                  className={`px-3 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    moduleLayout === 'cards' ? 'bg-[#f5f5f2] text-[#050507]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Grid3X3 className="w-3 h-3" />
                  Cards
                </button>
                <button
                  type="button"
                  onClick={() => setModuleLayout('table')}
                  className={`px-3 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                    moduleLayout === 'table' ? 'bg-[#f5f5f2] text-[#050507]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <List className="w-3 h-3" />
                  Table
                </button>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/module/nexus')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#7da8ff] bg-[#1d4fd6]/15 border border-[#1d4fd6]/35 hover:bg-[#1d4fd6]/25 rounded-full cursor-pointer whitespace-nowrap"
              >
                <GitBranch className="w-3.5 h-3.5" />
                Workflows
              </button>
            </div>
          </div>

          {moduleLayout === 'cards' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {moduleStatuses.map((mod) => {
                const meta = moduleMetaById.get(mod.id);
                const cover = meta?.cover || '#1d4fd6';
                const spine = meta?.spine || cover;
                const stateTone =
                  mod.stateLabel === 'Clear'
                    ? 'text-emerald-300'
                    : mod.stateLabel === 'Blocked'
                      ? 'text-red-300'
                      : mod.stateLabel === 'Action Pending'
                        ? 'text-amber-300'
                        : 'text-zinc-400';
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => onNavigate(`/module/${mod.id}`)}
                    className="group relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0e15]/88 backdrop-blur-md pl-5 pr-4 py-4 text-left hover:border-white/30 hover:-translate-y-0.5 transition-all cursor-pointer"
                  >
                    <span
                      className="absolute inset-y-0 left-0 w-2 transition-all group-hover:w-2.5"
                      style={{ backgroundColor: spine, boxShadow: `0 0 20px ${cover}55` }}
                    />
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-mono text-[10px] tracking-[0.14em] text-zinc-400">
                        {mod.number} · {meta?.category || 'Module'}
                      </div>
                      <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white transition-colors shrink-0" />
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-base font-bold tracking-tight text-[#f5f5f2]">
                        {mod.name}
                      </span>
                      <span className={`font-mono text-[10px] font-semibold uppercase ${stateTone}`}>
                        {mod.stateLabel}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-zinc-400 truncate">
                      {meta?.title || mod.name}
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-white/[0.08] flex items-center gap-3 font-mono text-[11px] tabular-nums">
                      <span className="text-emerald-300">{mod.completed} done</span>
                      <span className={mod.pending > 0 ? 'text-amber-300 font-semibold' : 'text-zinc-500'}>
                        {mod.pending} pend
                      </span>
                      {mod.blocked > 0 && (
                        <span className="text-red-300 font-semibold">{mod.blocked} blk</span>
                      )}
                    </div>
                    {(mod.itemBlockers[0] || mod.externalConstraints[0]) && (
                      <div className="mt-1.5 text-[11px] text-zinc-500 line-clamp-1">
                        {mod.itemBlockers[0] || mod.externalConstraints[0]}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="bg-[#0b0e15]/88 border border-white/10 rounded-2xl overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[920px] text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-zinc-400 font-medium bg-white/[0.02]">
                    <th className="px-4 py-3">Module</th>
                    <th className="px-4 py-3">State</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Done</th>
                    <th className="px-4 py-3 text-right">Pending</th>
                    <th className="px-4 py-3 text-right">N/A</th>
                    <th className="px-4 py-3 text-right">Blocked</th>
                    <th className="px-4 py-3">Item Blocker / Dependency</th>
                    <th className="px-4 py-3 text-right">Open</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {moduleStatuses.map((mod) => {
                    const stateTone =
                      mod.stateLabel === 'Clear'
                        ? 'text-emerald-300'
                        : mod.stateLabel === 'Blocked'
                          ? 'text-red-300'
                          : mod.stateLabel === 'Action Pending'
                            ? 'text-amber-300'
                            : 'text-zinc-400';
                    return (
                      <tr key={mod.id} className="hover:bg-white/[0.03]">
                        <td className="px-4 py-3 font-mono font-semibold text-[#f5f5f2] whitespace-nowrap">
                          {mod.number} {mod.name}
                        </td>
                        <td className={`px-4 py-3 font-mono whitespace-nowrap font-medium ${stateTone}`}>
                          {mod.stateLabel}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-300">{mod.total}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-300">{mod.completed}</td>
                        <td className={`px-4 py-3 text-right font-mono tabular-nums ${mod.pending > 0 ? 'text-amber-300 font-semibold' : 'text-zinc-500'}`}>
                          {mod.pending}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-500">{mod.notApplicable}</td>
                        <td className={`px-4 py-3 text-right font-mono tabular-nums ${mod.blocked > 0 ? 'text-red-300 font-semibold' : 'text-zinc-500'}`}>
                          {mod.blocked}
                        </td>
                        <td className="px-4 py-3 text-zinc-400 max-w-md space-y-0.5">
                          {mod.itemBlockers[0] && <div>{mod.itemBlockers[0]}</div>}
                          {mod.externalConstraints[0] && (
                            <div className="text-[11px] text-zinc-500">External: {mod.externalConstraints[0]}</div>
                          )}
                          {mod.itemBlockers.length === 0 && mod.externalConstraints.length === 0 && (
                            <span className="text-emerald-300">No active blockers.</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onNavigate(`/module/${mod.id}`)}
                            className="text-[#7da8ff] font-medium hover:underline cursor-pointer"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Approvals & Deadlines 2-Column Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <section className="xl:col-span-8 rounded-2xl border border-white/10 bg-[#0b0e15]/85 backdrop-blur-md p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-[#f5f5f2]">
                  Pending Human Approvals Queue
                </h2>
                <p className="text-[11px] text-zinc-500">
                  {isAdmin
                    ? 'Reviewer / Admin access active — inspect evidence and record authorised decisions.'
                    : 'Sign in with an authorised Reviewer / Admin account to approve or reject items.'}
                </p>
              </div>
            </div>
            <span className="text-xs font-mono text-zinc-400 tabular-nums">
              {totalPendingApprovals} awaiting sign-off
            </span>
          </div>
          {totalPendingApprovals === 0 ? (
            <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-500/12 border border-emerald-500/30 rounded-xl px-3.5 py-3">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              No VERITAS cases or REGULUS updates are currently awaiting human sign-off.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.08] border border-white/10 rounded-xl overflow-hidden">
              {pendingVeritasApprovals.slice(0, 5).map((item) => (
                <div
                  key={`ap-v-${item.id}`}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-white/[0.03]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-[#f5e72d]/15 text-[#f5e72d] border border-[#f5e72d]/30">
                        VERITAS
                      </span>
                      <span className="text-zinc-300">{item.caseNumber}</span>
                      <span className="text-zinc-600">·</span>
                      <span className="text-zinc-500">{item.dataOrigin === 'demo' ? 'DEMO' : 'Real'}</span>
                    </div>
                    <div className="text-[#f5f5f2] font-medium mt-0.5 truncate">{item.title}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectCase(item.id)}
                    className="text-[#7da8ff] font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                  >
                    Review Case →
                  </button>
                </div>
              ))}
              {pendingRegulusApprovals.slice(0, 5).map((upd) => (
                <div
                  key={`ap-r-${upd.id}`}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-white/[0.03]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-[#1d4fd6]/20 text-[#9ec0ff] border border-[#1d4fd6]/40">
                        REGULUS
                      </span>
                      <span className="text-zinc-300">{upd.authority}</span>
                      <span className="text-zinc-600">·</span>
                      <span className="text-zinc-500">{upd.publicationDate}</span>
                    </div>
                    <div className="text-[#f5f5f2] font-medium mt-0.5 truncate">{upd.title}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('/module/regulus')}
                    className="text-[#7da8ff] font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                  >
                    Verify Update →
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="xl:col-span-4 rounded-2xl border border-white/10 bg-[#0b0e15]/85 backdrop-blur-md p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#c9b8ee]" />
              <h2 className="text-sm font-semibold text-[#f5f5f2]">CHRONOS Deadlines</h2>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
                <div className="text-[10px] font-mono uppercase text-zinc-500">Overdue</div>
                <div className={`mt-1 text-2xl font-bold font-mono tabular-nums ${deadlineUrgency.overdue.length > 0 ? 'text-red-300' : 'text-[#f5f5f2]'}`}>
                  {deadlineUrgency.overdue.length}
                </div>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
                <div className="text-[10px] font-mono uppercase text-zinc-500">Next 7 Days</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-300">
                  {deadlineUrgency.dueWithin7Days.length}
                </div>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
                <div className="text-[10px] font-mono uppercase text-zinc-500">Next 30 Days</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#f5f5f2]">
                  {deadlineUrgency.dueWithin30Days.length}
                </div>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
                <div className="text-[10px] font-mono uppercase text-zinc-500">Open Total</div>
                <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#c9b8ee]">
                  {deadlineUrgency.openCount}
                </div>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/module/chronos')}
            className="w-full py-2.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] text-xs font-medium text-[#f5f5f2] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            Open CHRONOS Calendar
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>
      </div>

      {/* VERITAS & REGULUS Dual Active Queues */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#f5f5f2] flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#f5e72d]" />
              VERITAS Active Queue
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('/module/veritas')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#7da8ff] hover:text-white whitespace-nowrap cursor-pointer"
            >
              Open VERITAS
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="bg-[#0b0e15]/85 border border-white/10 rounded-2xl divide-y divide-white/[0.07] overflow-hidden">
            {visibleCases.slice(0, 5).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onInspectCase(item.id)}
                className="w-full text-left px-5 py-4 hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-xs font-mono text-zinc-400">
                      {item.caseNumber} · {item.dataOrigin === 'demo' ? 'Demo Record' : 'Real Record'}
                    </div>
                    <div className="mt-1 text-sm font-medium text-[#f5f5f2] truncate">
                      {item.title}
                    </div>
                    <div className="mt-1 text-xs text-zinc-500 truncate">
                      {item.entityName} · Expiry {formatUtcDateDisplay(item.expiryDate)}
                    </div>
                  </div>
                  <VeritasStatusLabel status={item.status} />
                </div>
              </button>
            ))}
            {visibleCases.length === 0 && (
              <div className="px-5 py-8 text-center text-xs text-zinc-500">
                No {scopeFilter === 'real' ? 'real ' : ''}VERITAS cases recorded yet.
              </div>
            )}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#f5f5f2] flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#1d4fd6]" />
              REGULUS Policy Watchlist
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('/module/regulus')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#7da8ff] hover:text-white whitespace-nowrap cursor-pointer"
            >
              Open REGULUS
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="bg-[#0b0e15]/85 border border-white/10 rounded-2xl divide-y divide-white/[0.07] overflow-hidden">
            {visiblePolicies.slice(0, 6).map((pol) => (
              <div key={pol.id} className="px-5 py-4 flex items-start justify-between gap-4 hover:bg-white/[0.03]">
                <div className="min-w-0">
                  <div className="text-xs font-mono text-zinc-400">
                    {pol.code} · {pol.dataOrigin === 'demo' ? 'Demo Policy' : 'Real Policy'} · {pol.jurisdiction}
                  </div>
                  <div className="mt-1 text-sm font-medium text-[#f5f5f2] truncate">
                    {pol.title}
                  </div>
                  <div className="mt-1 text-xs text-zinc-500">
                    Next review {formatUtcDateDisplay(pol.nextReviewDate)}
                  </div>
                </div>
                <RegulusStatusLabel status={pol.status} />
              </div>
            ))}
            {visiblePolicies.length === 0 && (
              <div className="px-5 py-8 text-center text-xs text-zinc-500">
                No {scopeFilter === 'real' ? 'real ' : ''}REGULUS policies saved yet.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* SENTINEL Risk Register */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#f0491f]" />
            <h2 className="text-base font-semibold text-[#f5f5f2]">
              SENTINEL Active Risk &amp; Gap Register
            </h2>
          </div>
          <div className="text-xs font-mono text-zinc-400 tabular-nums">
            {risks.length} active items · {highRisks} high severity
          </div>
        </div>
        <div className="bg-[#0b0e15]/85 border border-white/10 rounded-2xl divide-y divide-white/[0.07] overflow-hidden">
          {risks.slice(0, 8).map((risk) => (
            <div key={risk.id} className="px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 hover:bg-white/[0.03]">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                  <span
                    className={
                      risk.severity === 'high'
                        ? 'text-red-300 font-semibold uppercase'
                        : risk.severity === 'medium'
                          ? 'text-amber-300 font-semibold uppercase'
                          : 'text-sky-300 font-semibold uppercase'
                    }
                  >
                    {risk.severity}
                  </span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-zinc-300">{risk.source}</span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-zinc-500">{risk.dataOrigin === 'demo' ? 'DEMO' : 'Real'}</span>
                </div>
                <div className="text-sm font-medium text-[#f5f5f2]">{risk.title}</div>
                <div className="text-xs text-zinc-400">{risk.summary}</div>
                <div className="text-xs text-zinc-500">Escalation: {risk.escalationPath}</div>
              </div>
              {risk.linkedCaseId ? (
                <button
                  type="button"
                  onClick={() => onInspectCase(risk.linkedCaseId!)}
                  className="text-xs font-medium text-[#7da8ff] hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start"
                >
                  Inspect case
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(risk.source === 'REGULUS' ? '/module/regulus' : '/module/chronos')
                  }
                  className="text-xs font-medium text-[#7da8ff] hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start"
                >
                  Open {risk.source}
                </button>
              )}
            </div>
          ))}
          {risks.length === 0 && (
            <div className="px-5 py-8 text-center text-sm text-zinc-400 flex items-center justify-center gap-2">
              <AlertTriangle className="w-4 h-4 text-emerald-300" />
              No active risk gaps compiled across current cases, policies, or deadlines.
            </div>
          )}
        </div>
      </section>

      {/* Executive PDF / Excel Report Generator */}
      <AdvancedReportsPanel
        data={{
          orgScopeLabel,
          generatedBy,
          readiness,
          organisations,
          cases,
          documentsByCase,
          auditsByCase,
          policies,
          regulusAuditLogs,
          regulatoryUpdates,
          deadlines,
          risks,
          systemAuditLogs,
          moduleStatuses,
        }}
        onExported={onReportExported}
      />

      {/* Centralised Activity & Audit Timeline */}
      <ActivityAuditTimeline
        compact
        maxItems={10}
        auditsByCase={auditsByCase}
        regulusAuditLogs={regulusAuditLogs}
        systemAuditLogs={systemAuditLogs}
        onInspectCase={onInspectCase}
        onViewAll={() => onNavigate('/settings/audit')}
      />
    </div>
  );
}
