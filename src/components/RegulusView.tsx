import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileCheck2,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  RegulusStatus,
  ResearchRecord,
  VerificationStatus,
  VeritasCase,
} from '../types/aegis';
import type { ModuleSlug } from '../lib/modules';
import { RegulusStatusLabel } from './StatusIndicator';
import {
  formatUtcDateDisplay,
  getTodayUtcIso,
  isPolicyPotentiallyOutdated,
} from '../lib/veritasEngine';
import {
  createRegulusPolicy,
  saveResearchRecord,
  updateRegulusPolicyStatus,
} from '../lib/veritasStore';
import {
  runRegulusResearch,
  type MonitoredUpdateCandidate,
  type RegulusResearchResponse,
} from '../lib/aegisApi';
import { exportRegulusReport } from '../lib/reportExport';
import {
  classifyPolicyDisposition,
  getPolicyRequirements,
} from '../lib/alertPlaybooks';
import { OracleEligibilityPanel } from './OracleEligibilityPanel';
import { AtlasComparisonPanel } from './AtlasComparisonPanel';
import { ChronosDeadlinesPanel } from './ChronosDeadlinesPanel';
import { LiveRegulatoryMonitorPanel } from './LiveRegulatoryMonitorPanel';

type RegulusTab = 'policies' | 'monitor' | 'oracle' | 'atlas' | 'chronos';

interface RegulusViewProps {
  policies: RegulusPolicy[];
  researchRecords: ResearchRecord[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  deadlines: ComplianceDeadline[];
  organisations: Organisation[];
  documentsByCase?: Record<string, CaseDocument[]>;
  cases?: VeritasCase[];
  focusedPolicyId?: string | null;
  user: User | null;
  onSaveRegulatoryUpdate: (candidate: MonitoredUpdateCandidate, affectedOrgIds: string[]) => Promise<void>;
  onVerifyRegulatoryUpdate: (updateId: string, status: VerificationStatus) => Promise<void>;
  onScheduleDeadline?: (upd: RegulatoryChangeRecord) => Promise<void>;
  onOpenModule?: (slug: ModuleSlug) => void;
  onInspectCase?: (caseId: string) => void;
  onAuditEvent?: (event: {
    category: 'document_upload' | 'approval_decision' | 'data_modification' | 'regulatory_update';
    module: string;
    action: string;
    entityRef: string;
    details: string;
  }) => void;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
}

export function RegulusView({
  policies,
  researchRecords,
  regulatoryUpdates,
  deadlines,
  organisations,
  documentsByCase = {},
  cases = [],
  focusedPolicyId = null,
  user,
  onSaveRegulatoryUpdate,
  onVerifyRegulatoryUpdate,
  onScheduleDeadline,
  onOpenModule,
  onInspectCase,
  onAuditEvent,
  onRefresh,
  onRequireAuth,
}: RegulusViewProps) {
  const [activeTab, setActiveTab] = useState<RegulusTab>('policies');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | RegulusStatus>('All');
  const [countryFilter, setCountryFilter] = useState('All');
  const [originFilter, setOriginFilter] = useState<'all' | 'real' | 'demo'>('all');
  const [expandedSnapshotId, setExpandedSnapshotId] = useState<string | null>(null);
  const [expandedPolicyId, setExpandedPolicyId] = useState<string | null>(focusedPolicyId);
  const [reviewOutcomeStatus, setReviewOutcomeStatus] = useState<RegulusStatus>('Under Review');
  const [reviewOutcomeDate, setReviewOutcomeDate] = useState('');
  const [reviewOutcomeNote, setReviewOutcomeNote] = useState('');
  const [savingReviewOutcome, setSavingReviewOutcome] = useState(false);
  const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
  const [editReviewDate, setEditReviewDate] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [savingPolicyEdit, setSavingPolicyEdit] = useState(false);

  useEffect(() => {
    if (focusedPolicyId) {
      setActiveTab('policies');
      setExpandedPolicyId(focusedPolicyId);
      setStatusFilter('All');
      const hit = policies.find((p) => p.id === focusedPolicyId);
      if (hit) {
        setReviewOutcomeStatus(hit.status);
        setReviewOutcomeDate(hit.nextReviewDate);
        setReviewOutcomeNote('');
      }
    }
  }, [focusedPolicyId, policies]);
  const [showAdd, setShowAdd] = useState(false);

  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [jurisdiction, setJurisdiction] = useState('India (MCA / GST)');
  const [country, setCountry] = useState('India');
  const [stateRegion, setStateRegion] = useState('');
  const [industry, setIndustry] = useState('General');
  const [requirementType, setRequirementType] = useState<'mandatory' | 'recommendation'>('mandatory');
  const [sourceUrl, setSourceUrl] = useState('');
  const [category, setCategory] = useState('Corporate Governance');
  const [nextReviewDate, setNextReviewDate] = useState(getTodayUtcIso());
  const [summary, setSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Grounded research state
  const [researchQuery, setResearchQuery] = useState('');
  const [researchCountry, setResearchCountry] = useState('India');
  const [researchState, setResearchState] = useState('Karnataka');
  const [researchIndustry, setResearchIndustry] = useState('Commercial Real Estate / Retail');
  const [researching, setResearching] = useState(false);
  const [researchResult, setResearchResult] = useState<RegulusResearchResponse | null>(null);
  const [savingResearch, setSavingResearch] = useState(false);

  const availableCountries = Array.from(
    new Set(policies.map((p) => p.country || 'India').filter(Boolean))
  );

  const filtered = policies.filter((p) => {
    const matchesStatus = statusFilter === 'All' || p.status === statusFilter;
    const matchesCountry =
      countryFilter === 'All' || (p.country || 'India') === countryFilter;
    const matchesOrigin = originFilter === 'all' || p.dataOrigin === originFilter;
    const q = search.trim().toLowerCase();
    const matchesQuery =
      !q ||
      p.code.toLowerCase().includes(q) ||
      p.title.toLowerCase().includes(q) ||
      p.jurisdiction.toLowerCase().includes(q) ||
      (p.state || '').toLowerCase().includes(q) ||
      (p.industry || '').toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q);
    return matchesStatus && matchesCountry && matchesOrigin && matchesQuery;
  });

  function startPolicyEdit(policy: RegulusPolicy) {
    setEditingPolicyId(policy.id);
    setEditReviewDate(policy.nextReviewDate);
    setEditSummary(policy.summary);
  }

  async function savePolicyEdit(policy: RegulusPolicy) {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (editSummary.trim().length < 5) {
      setError('Policy summary must be at least 5 characters.');
      return;
    }
    setSavingPolicyEdit(true);
    setError('');
    setSuccess('');
    try {
      await updateRegulusPolicyStatus(user, policy, policy.status, editReviewDate, editSummary.trim());
      onAuditEvent?.({
        category: 'data_modification',
        module: 'REGULUS',
        action: 'policy_updated',
        entityRef: policy.code,
        details: `Updated policy ${policy.code} review date to ${editReviewDate}.`,
      });
      setEditingPolicyId(null);
      await onRefresh();
      setSuccess(`Updated ${policy.code} review date and summary with audit log entry.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update policy.');
    } finally {
      setSavingPolicyEdit(false);
    }
  }

  function togglePolicyReview(policy: RegulusPolicy) {
    if (expandedPolicyId === policy.id) {
      setExpandedPolicyId(null);
      return;
    }
    setExpandedPolicyId(policy.id);
    setReviewOutcomeStatus(policy.status);
    setReviewOutcomeDate(policy.nextReviewDate);
    setReviewOutcomeNote('');
  }

  async function handleRecordPolicyReview(policy: RegulusPolicy) {
    if (policy.dataOrigin === 'demo') {
      setError('Demo policies are read-only reference fixtures. Create a real policy to persist a completed review.');
      return;
    }
    if (!user) {
      onRequireAuth();
      return;
    }
    const note = reviewOutcomeNote.trim();
    if (note.length < 10) {
      setError('Enter a review outcome note of at least 10 characters explaining verified evidence.');
      return;
    }
    if (!reviewOutcomeDate) {
      setError('Select the next scheduled review date (UTC).');
      return;
    }
    setSavingReviewOutcome(true);
    setError('');
    setSuccess('');
    const todayIso = getTodayUtcIso();
    const stamp = `[REVIEW ${todayIso} UTC · ${reviewOutcomeStatus}] ${note}`;
    const updatedSummary =
      `${policy.summary.trim()}\n${stamp}`.length <= 800
        ? `${policy.summary.trim()}\n${stamp}`
        : `${policy.summary.trim().slice(0, Math.max(0, 800 - stamp.length - 4))}…\n${stamp}`.slice(0, 800);
    try {
      await updateRegulusPolicyStatus(
        user,
        policy,
        reviewOutcomeStatus,
        reviewOutcomeDate,
        updatedSummary
      );
      onAuditEvent?.({
        category: 'approval_decision',
        module: 'REGULUS',
        action: 'policy_review_recorded',
        entityRef: policy.code,
        details: `Recorded review outcome ${reviewOutcomeStatus} for ${policy.code} (next review ${reviewOutcomeDate}): ${note}`,
      });
      setReviewOutcomeNote('');
      await onRefresh();
      setSuccess(`Recorded review outcome (${reviewOutcomeStatus}) for ${policy.code}. SENTINEL and PRISM updated.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record policy review.');
    } finally {
      setSavingReviewOutcome(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    setSuccess('');
    if (code.trim().length < 2 || title.trim().length < 3 || summary.trim().length < 5) {
      setError('Code, title, and policy summary are required.');
      return;
    }
    setSaving(true);
    try {
      const policyId = await createRegulusPolicy(user, {
        code,
        title,
        jurisdiction,
        country,
        state: stateRegion,
        industry,
        requirementType,
        sourceUrl,
        category,
        status: 'Under Review',
        nextReviewDate,
        summary,
      });
      onAuditEvent?.({
        category: 'data_modification',
        module: 'REGULUS',
        action: 'policy_created',
        entityRef: code.toUpperCase(),
        details: `Created policy ${code.toUpperCase()} (${policyId}) in ${jurisdiction}.`,
      });
      await onRefresh();
      setCode('');
      setTitle('');
      setSourceUrl('');
      setSummary('');
      setShowAdd(false);
      setSuccess('Policy and immutable audit log entry saved to Firestore.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save policy.');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(policy: RegulusPolicy, nextStatus: RegulusStatus) {
    if (policy.dataOrigin === 'demo') {
      setError(
        'Demo policies are read-only reference records. Create a real policy to persist status updates.'
      );
      return;
    }
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    setSuccess('');
    try {
      await updateRegulusPolicyStatus(
        user,
        policy,
        nextStatus,
        policy.nextReviewDate,
        policy.summary
      );
      onAuditEvent?.({
        category: 'data_modification',
        module: 'REGULUS',
        action: 'policy_status_updated',
        entityRef: policy.code,
        details: `Changed ${policy.code} status from ${policy.status} to ${nextStatus}.`,
      });
      await onRefresh();
      setSuccess(`Updated ${policy.code} status to ${nextStatus} and recorded audit log.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    }
  }

  async function handleResearch(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (researchQuery.trim().length < 5) {
      setError('Enter a regulatory question of at least 5 characters.');
      return;
    }
    setResearching(true);
    setResearchResult(null);
    try {
      const res = await runRegulusResearch({
        query: researchQuery,
        country: researchCountry,
        state: researchState,
        industry: researchIndustry,
      });
      setResearchResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Regulatory research failed.');
    } finally {
      setResearching(false);
    }
  }

  async function handleSaveResearch() {
    if (!researchResult) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    setSavingResearch(true);
    setError('');
    try {
      const recId = await saveResearchRecord(user, {
        query: researchResult.query,
        country: researchResult.country,
        state: researchResult.state,
        industry: researchResult.industry,
        summaryMarkdown: researchResult.summaryMarkdown,
        citationUrls: researchResult.citations.map((c) => c.url),
        retrievedAt: researchResult.retrievedAt,
      });
      onAuditEvent?.({
        category: 'regulatory_update',
        module: 'REGULUS',
        action: 'research_snapshot_saved',
        entityRef: recId,
        details: `Saved research snapshot "${researchResult.query.slice(0, 120)}" (${researchResult.citations.length} citations).`,
      });
      await onRefresh();
      setSuccess('Research snapshot saved to Firestore.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save research record.');
    } finally {
      setSavingResearch(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
            REGULUS Regulatory Intelligence
          </h1>
          <p className="text-sm text-zinc-400">
            Grounded regulatory research, official source tracking, outdated-review alerts, and mandatory vs. recommendation controls.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => exportRegulusReport(policies, researchRecords)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Report
          </button>
          <button
            type="button"
            onClick={() => (user ? setShowAdd(true) : onRequireAuth())}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Policy
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 text-sm text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
          {error}
        </div>
      )}
      {success && (
        <div className="px-4 py-3 text-sm text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">
          {success}
        </div>
      )}

      {/* In-module navigation tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg overflow-x-auto max-w-full">
        {(
          [
            { id: 'policies', label: 'Policies & Research' },
            { id: 'monitor', label: `Live Monitor${regulatoryUpdates.length ? ` · ${regulatoryUpdates.length}` : ''}` },
            { id: 'oracle', label: 'Eligibility (ORACLE)' },
            { id: 'atlas', label: 'State Comparison (ATLAS)' },
            { id: 'chronos', label: `Deadlines (CHRONOS)${deadlines.length ? ` · ${deadlines.length}` : ''}` },
          ] as Array<{ id: RegulusTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'monitor' && (
        <LiveRegulatoryMonitorPanel
          user={user}
          organisations={organisations}
          regulatoryUpdates={regulatoryUpdates}
          onSaveUpdate={onSaveRegulatoryUpdate}
          onVerifyUpdate={onVerifyRegulatoryUpdate}
          onScheduleDeadline={onScheduleDeadline}
          onRequireAuth={onRequireAuth}
        />
      )}
      {activeTab === 'oracle' && (
        <OracleEligibilityPanel
          organisations={organisations}
          documentsByCase={documentsByCase}
          deadlines={deadlines}
          user={user}
          onRefresh={onRefresh}
          onRequireAuth={onRequireAuth}
          onOpenModule={onOpenModule}
          onInspectCase={onInspectCase}
          onAuditEvent={onAuditEvent}
        />
      )}
      {activeTab === 'atlas' && (
        <AtlasComparisonPanel
          organisations={organisations}
          user={user}
          onSavedSnapshot={onRefresh}
          onOpenModule={onOpenModule}
          onAuditEvent={onAuditEvent}
          onRequireAuth={onRequireAuth}
        />
      )}
      {activeTab === 'chronos' && (
        <ChronosDeadlinesPanel
          deadlines={deadlines}
          documentsByCase={documentsByCase}
          cases={cases}
          user={user}
          onRefresh={onRefresh}
          onInspectCase={onInspectCase}
          onOpenVault={onOpenModule ? () => onOpenModule('vault') : undefined}
          onAuditEvent={onAuditEvent}
          onRequireAuth={onRequireAuth}
        />
      )}

      {activeTab === 'policies' && (
      <>
      {/* Grounded Regulatory Research */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[#f5f5f2]">
            Grounded Regulatory Research
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Prefers official government sources and displays retrieval dates and citations. Never guarantees legal compliance or official approval.
          </p>
        </div>

        <form onSubmit={handleResearch} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1 text-xs font-medium text-zinc-400">
              <span>Country</span>
              <input
                value={researchCountry}
                onChange={(e) => setResearchCountry(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-white/10 rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-400">
              <span>State / Region</span>
              <input
                value={researchState}
                onChange={(e) => setResearchState(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-white/10 rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-400">
              <span>Industry</span>
              <input
                value={researchIndustry}
                onChange={(e) => setResearchIndustry(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-white/10 rounded-lg"
              />
            </label>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={researchQuery}
              onChange={(e) => setResearchQuery(e.target.value)}
              placeholder="e.g., GST additional place of business registration requirements for cross-state leases"
              className="flex-1 px-3 py-2 text-sm border border-white/10 rounded-lg"
            />
            <button
              type="submit"
              disabled={researching}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {researching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {researching ? 'Researching...' : 'Run Research'}
            </button>
          </div>
        </form>

        {researchResult && (
          <div className="border-t border-white/10 pt-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-zinc-400">
              <span className="font-mono">
                Retrieved: {researchResult.retrievedAt} · Scope: {[researchResult.country, researchResult.state, researchResult.industry].filter(Boolean).join(' / ')}
              </span>
              <button
                type="button"
                disabled={savingResearch}
                onClick={() => void handleSaveResearch()}
                className="px-3 py-1.5 text-xs font-medium text-[#7da8ff] bg-[#1d4fd6]/15 hover:bg-[#1d4fd6]/30 rounded-md cursor-pointer self-start sm:self-auto"
              >
                {savingResearch ? 'Saving...' : 'Save Snapshot'}
              </button>
            </div>
            <div className="text-xs text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg p-3">
              {researchResult.disclaimer}
            </div>
            <pre className="whitespace-pre-wrap font-sans text-sm text-zinc-200 leading-relaxed bg-[#090b10] border border-white/10 rounded-lg p-4">
              {researchResult.summaryMarkdown}
            </pre>
            {researchResult.citations.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-zinc-300">Retrieved Source References</div>
                <ul className="space-y-1 text-xs">
                  {researchResult.citations.map((c) => (
                    <li key={c.url}>
                      <a
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#7da8ff] hover:underline break-all"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        {c.title || c.url}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="text-xs text-zinc-400">
                No external web citations were returned for this query. Treat statements carefully until verified against official portals.
              </div>
            )}
          </div>
        )}
      </section>

      {/* Policy Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg overflow-x-auto">
            {(['All', 'Compliant', 'Attention Needed', 'Under Review'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <select
            aria-label="Filter by country"
            value={countryFilter}
            onChange={(e) => setCountryFilter(e.target.value)}
            className="text-xs font-medium bg-[#0b0e15] border border-white/10 rounded-lg px-2.5 py-2 text-zinc-300"
          >
            <option value="All">All Countries</option>
            {availableCountries.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select
            aria-label="Filter by source origin"
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value as 'all' | 'real' | 'demo')}
            className="text-xs font-medium bg-[#0b0e15] border border-white/10 rounded-lg px-2.5 py-2 text-zinc-300"
          >
            <option value="all">All Sources</option>
            <option value="real">Real Only</option>
            <option value="demo">Demo Only</option>
          </select>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search policies, states, industries"
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#0b0e15] border border-white/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>
      </div>

      {/* Policies Table */}
      <div className="bg-[#0b0e15] border border-white/10 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[880px]">
          <thead>
            <tr className="border-b border-white/10 text-xs font-medium text-zinc-400">
              <th className="px-5 py-3">Code / Type</th>
              <th className="px-5 py-3">Policy Control</th>
              <th className="px-5 py-3">Scope</th>
              <th className="px-5 py-3">Review / Checked</th>
              <th className="px-5 py-3">Origin</th>
              <th className="px-5 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.09] text-sm">
            {filtered.map((pol) => {
              const outdated = isPolicyPotentiallyOutdated(pol.nextReviewDate);
              const isEditing = editingPolicyId === pol.id;
              const isExpanded = expandedPolicyId === pol.id;
              const isFocused = focusedPolicyId === pol.id;
              const reviewInfo = getPolicyRequirements(pol, documentsByCase, cases);
              const matchedDocsCount = reviewInfo.requirements.filter((r) => r.matched).length;
              const disposition = classifyPolicyDisposition(pol, documentsByCase, cases);
              const dispClass =
                disposition === 'RESOLVED'
                  ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/35'
                  : disposition === 'AWAITING HUMAN APPROVAL'
                    ? 'bg-[#1d4fd6]/15 text-[#7da8ff] border-[#60a5fa]/35'
                    : 'bg-amber-500/12 text-amber-200 border-amber-500/35';
              return (
                <PolicyExpandableRow
                  key={pol.id}
                  isFocused={isFocused}
                  isExpanded={isExpanded}
                  colSpan={6}
                  main={
                    <>
                      <td className="px-5 py-3.5 whitespace-nowrap align-top">
                        <div className="font-mono text-xs text-zinc-200">{pol.code}</div>
                        <div className="text-xs text-zinc-400 mt-0.5 capitalize">
                          {pol.requirementType || 'mandatory'}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 max-w-md align-top">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-[#f5f5f2]">{pol.title}</span>
                          <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${dispClass}`}>
                            {disposition}
                          </span>
                        </div>
                        {isEditing ? (
                          <textarea
                            rows={2}
                            value={editSummary}
                            onChange={(e) => setEditSummary(e.target.value)}
                            className="mt-1 w-full px-2 py-1 text-xs border border-white/20 rounded-md"
                          />
                        ) : (
                          <div className="text-xs text-zinc-400 mt-0.5 line-clamp-2 whitespace-pre-line">{pol.summary}</div>
                        )}
                        <div className="flex flex-wrap items-center gap-3 mt-1.5">
                          <button
                            type="button"
                            onClick={() => togglePolicyReview(pol)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 hover:text-[#9ec0ff] cursor-pointer"
                          >
                            <FileCheck2 className="w-3.5 h-3.5" />
                            Review &amp; Evidence ({matchedDocsCount}/{reviewInfo.requirements.length})
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                          {pol.sourceUrl && (
                            <a
                              href={pol.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-[#7da8ff] hover:underline"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Official Source
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-zinc-400 align-top">
                        <div>{pol.jurisdiction}</div>
                        <div className="text-zinc-500 mt-0.5">
                          {[pol.country, pol.state, pol.industry].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs tabular-nums whitespace-nowrap align-top">
                        {isEditing ? (
                          <input
                            type="date"
                            value={editReviewDate}
                            onChange={(e) => setEditReviewDate(e.target.value)}
                            className="px-2 py-1 text-xs font-mono border border-white/20 rounded-md"
                          />
                        ) : (
                          <div className={outdated ? 'text-red-300 font-semibold flex items-center gap-1' : 'text-zinc-300'}>
                            {outdated && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                            {formatUtcDateDisplay(pol.nextReviewDate)}
                            {outdated && <span className="font-sans text-[10px]">(Overdue)</span>}
                          </div>
                        )}
                        <div className="text-zinc-500 mt-0.5">
                          Checked: {pol.lastCheckedDate ? formatUtcDateDisplay(pol.lastCheckedDate) : 'Unknown'}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-zinc-400 whitespace-nowrap align-top">
                        {pol.dataOrigin === 'demo' ? (
                          <span className="font-mono font-semibold text-amber-300">DEMO</span>
                        ) : (
                          <span className="font-mono font-semibold text-[#7da8ff]">Real</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap align-top">
                        {pol.dataOrigin === 'real' ? (
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={`Update status for ${pol.code}`}
                              value={pol.status}
                              onChange={(e) => void handleStatusChange(pol, e.target.value as RegulusStatus)}
                              className="text-xs font-medium bg-[#0b0e15] border border-white/10 rounded-md px-2 py-1 text-zinc-200"
                            >
                              <option value="Compliant">Compliant</option>
                              <option value="Under Review">Under Review</option>
                              <option value="Attention Needed">Attention Needed</option>
                            </select>
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  disabled={savingPolicyEdit}
                                  onClick={() => void savePolicyEdit(pol)}
                                  aria-label="Save policy edits"
                                  className="p-1 text-emerald-300 hover:bg-emerald-500/18 rounded cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingPolicyId(null)}
                                  aria-label="Cancel policy edits"
                                  className="p-1 text-zinc-400 hover:bg-white/[0.08] rounded cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startPolicyEdit(pol)}
                                aria-label={`Edit ${pol.code}`}
                                className="p-1 text-zinc-400 hover:text-white hover:bg-white/[0.08] rounded cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <RegulusStatusLabel status={pol.status} />
                        )}
                      </td>
                    </>
                  }
                  expanded={
                    <div className="px-5 py-4 bg-[#090b10]/90 border-t border-white/10 space-y-4 text-xs">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <div className="font-semibold text-zinc-200">
                            Statutory Requirements &amp; VAULT Evidence Check
                          </div>
                          <ul className="space-y-1.5">
                            {reviewInfo.requirements.map((req) => (
                              <li
                                key={req.label}
                                className="flex flex-wrap items-center justify-between gap-2 bg-[#0b0e15] border border-white/10 rounded-lg px-3 py-2"
                              >
                                <span className="text-zinc-200">{req.label}</span>
                                {req.matched ? (
                                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-300">
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    {req.matchedDocName}
                                  </span>
                                ) : (
                                  <span className="font-mono text-[11px] text-amber-300">
                                    Missing document
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>

                        <div className="space-y-2">
                          <div className="font-semibold text-zinc-200">
                            Linked VERITAS Findings &amp; Risks
                          </div>
                          {reviewInfo.linkedCases.length > 0 ? (
                            <ul className="space-y-1.5">
                              {reviewInfo.linkedCases.map((lc) => (
                                <li
                                  key={lc.id}
                                  className="flex items-center justify-between gap-2 bg-[#0b0e15] border border-white/10 rounded-lg px-3 py-2"
                                >
                                  <div className="min-w-0">
                                    <div className="font-mono font-semibold text-zinc-200">
                                      {lc.caseNumber}{' '}
                                      <span className="font-normal text-zinc-400">· {lc.status} · {lc.dataOrigin.toUpperCase()}</span>
                                    </div>
                                    <div className="text-zinc-400 truncate">{lc.title}</div>
                                  </div>
                                  {onInspectCase && (
                                    <button
                                      type="button"
                                      onClick={() => onInspectCase(lc.id)}
                                      className="px-2.5 py-1 text-[11px] font-medium text-[#7da8ff] bg-[#1d4fd6]/15 hover:bg-[#1d4fd6]/30 rounded cursor-pointer shrink-0"
                                    >
                                      Inspect Case
                                    </button>
                                  )}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <div className="bg-[#0b0e15] border border-white/10 rounded-lg px-3 py-2.5 text-zinc-400">
                              No open VERITAS cases directly linked to {pol.code}.
                            </div>
                          )}
                        </div>
                      </div>

                      {pol.dataOrigin === 'real' ? (
                        <div className="bg-[#0b0e15] border border-white/10 rounded-lg p-3.5 space-y-3">
                          <div className="font-semibold text-[#f5f5f2]">Record Policy Review Outcome</div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="block space-y-1 font-medium text-zinc-300">
                              <span>Outcome Status</span>
                              <select
                                value={reviewOutcomeStatus}
                                onChange={(e) => setReviewOutcomeStatus(e.target.value as RegulusStatus)}
                                className="w-full px-2.5 py-1.5 bg-[#0b0e15] border border-white/10 rounded-md"
                              >
                                <option value="Compliant">Compliant (Evidence Verified)</option>
                                <option value="Under Review">Under Review</option>
                                <option value="Attention Needed">Attention Needed</option>
                              </select>
                            </label>
                            <label className="block space-y-1 font-medium text-zinc-300">
                              <span>Next Review Date (UTC)</span>
                              <input
                                type="date"
                                value={reviewOutcomeDate}
                                onChange={(e) => setReviewOutcomeDate(e.target.value)}
                                className="w-full px-2.5 py-1.5 font-mono border border-white/10 rounded-md"
                              />
                            </label>
                          </div>
                          <label className="block space-y-1 font-medium text-zinc-300">
                            <span>Verified Findings &amp; Evidence Rationale *</span>
                            <textarea
                              rows={2}
                              value={reviewOutcomeNote}
                              onChange={(e) => setReviewOutcomeNote(e.target.value)}
                              placeholder="Document verified statutory source URL, missing items, or approval rationale."
                              className="w-full px-2.5 py-1.5 border border-white/10 rounded-md"
                            />
                          </label>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={savingReviewOutcome}
                              onClick={() => void handleRecordPolicyReview(pol)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
                            >
                              {savingReviewOutcome && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              Save Review &amp; Update SENTINEL
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="px-3 py-2 text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg">
                          <strong>DEMO FIXTURE (Read-Only):</strong> {pol.code} stays <strong>{pol.status}</strong> ({disposition}) to preserve baseline audit reference data. To complete and close a policy review end-to-end, create a real policy via <strong>Add Policy</strong>.
                        </div>
                      )}
                    </div>
                  }
                />
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-sm text-zinc-400">
                  No matching policies found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Saved Research Snapshots */}
      {researchRecords.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#f5f5f2]">
              Saved Research Snapshots ({researchRecords.length})
            </h2>
            <span className="text-xs text-zinc-400">
              Click any snapshot to expand full findings and source URLs
            </span>
          </div>
          <div className="bg-[#0b0e15] border border-white/10 rounded-xl divide-y divide-white/[0.09]">
            {researchRecords.map((rec) => {
              const expanded = expandedSnapshotId === rec.id;
              const sameScopePrior = researchRecords.filter(
                (other) => other.id !== rec.id && other.state && other.state === rec.state
              ).length;
              return (
                <div key={rec.id} className="p-4 space-y-2">
                  <button
                    type="button"
                    onClick={() => setExpandedSnapshotId(expanded ? null : rec.id)}
                    className="w-full text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <span className="text-xs font-semibold text-[#f5f5f2]">{rec.query}</span>
                      <div className="text-xs text-zinc-400 mt-0.5">
                        {[rec.country, rec.state, rec.industry].filter(Boolean).join(' · ')}
                        {sameScopePrior > 0 && (
                          <span className="ml-2 text-amber-300 font-medium">
                            · {sameScopePrior + 1} snapshots in this scope
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-xs text-zinc-400 shrink-0">
                      <span>{rec.retrievedAt.slice(0, 10)} · {rec.citationsCount} sources</span>
                      {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </button>
                  {expanded ? (
                    <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                      <pre className="whitespace-pre-wrap font-sans text-xs text-zinc-300 leading-relaxed bg-[#090b10] border border-white/10 rounded-lg p-3">
                        {rec.summaryMarkdown}
                      </pre>
                      {rec.citationUrls.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-zinc-300">Saved Citations</div>
                          <ul className="space-y-1 text-xs">
                            {rec.citationUrls.map((url) => (
                              <li key={url}>
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#7da8ff] hover:underline break-all"
                                >
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                  {url}
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-400 line-clamp-2 whitespace-pre-wrap">
                      {rec.summaryMarkdown}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
      </>
      )}

      {showAdd && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#0b0e15] border border-white/10 rounded-xl w-full max-w-lg p-6 space-y-5 my-8">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#f5f5f2]">Add REGULUS Policy</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-1 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Policy Code</span>
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="REG-IN-501"
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg font-mono"
                    required
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Next Review Date (UTC)</span>
                  <input
                    type="date"
                    value={nextReviewDate}
                    onChange={(e) => setNextReviewDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg font-mono"
                    required
                  />
                </label>
              </div>
              <label className="block space-y-1 text-xs font-medium text-zinc-300">
                <span>Title</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Lease Jurisdiction Reconciliation Mandate"
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  required
                />
              </label>
              <div className="grid grid-cols-3 gap-3">
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Country</span>
                  <input
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>State</span>
                  <input
                    value={stateRegion}
                    onChange={(e) => setStateRegion(e.target.value)}
                    placeholder="Karnataka"
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Type</span>
                  <select
                    value={requirementType}
                    onChange={(e) => setRequirementType(e.target.value as 'mandatory' | 'recommendation')}
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg bg-[#0b0e15]"
                  >
                    <option value="mandatory">Mandatory</option>
                    <option value="recommendation">Recommendation</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Jurisdiction Label</span>
                  <input
                    value={jurisdiction}
                    onChange={(e) => setJurisdiction(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Industry</span>
                  <input
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Category</span>
                  <input
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Official Source URL</span>
                  <input
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="https://www.mca.gov.in/"
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  />
                </label>
              </div>
              <label className="block space-y-1 text-xs font-medium text-zinc-300">
                <span>Summary</span>
                <textarea
                  rows={3}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Describe the compliance control requirement."
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  required
                />
              </label>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="px-4 py-2 text-sm font-medium text-zinc-300 hover:bg-white/[0.08] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Policy'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function PolicyExpandableRow({
  isFocused,
  isExpanded,
  colSpan,
  main,
  expanded,
}: {
  isFocused: boolean;
  isExpanded: boolean;
  colSpan: number;
  main: React.ReactNode;
  expanded: React.ReactNode;
}) {
  return (
    <>
      <tr className={`transition-colors ${isFocused ? 'bg-[#1d4fd6]/12' : 'hover:bg-white/[0.04]'}`}>
        {main}
      </tr>
      {isExpanded && (
        <tr>
          <td colSpan={colSpan} className="p-0">
            {expanded}
          </td>
        </tr>
      )}
    </>
  );
}
