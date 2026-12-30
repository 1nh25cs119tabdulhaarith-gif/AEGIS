import { useState } from 'react';
import { AlertCircle, Plus, RefreshCw, ScanSearch, Search, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AuditLog,
  CaseDocument,
  ResolutionRecord,
  VeritasCase,
  VeritasScanReport,
  VeritasStatus,
} from '../types/aegis';
import { ValidityLabel, VeritasStatusLabel } from './StatusIndicator';
import { filterVeritasCases, formatUtcDateDisplay } from '../lib/veritasEngine';
import { scanVeritasCasesDeterministically } from '../lib/complianceEngine';
import { VeritasCaseDetail } from './VeritasCaseDetail';
import { NewCaseModal } from './NewCaseModal';

interface VeritasModuleProps {
  cases: VeritasCase[];
  loading: boolean;
  error: string;
  secondaryWarning?: string;
  selectedCaseId: string | null;
  documentsByCase: Record<string, CaseDocument[]>;
  resolutionsByCase: Record<string, ResolutionRecord[]>;
  auditsByCase: Record<string, AuditLog[]>;
  loadingDetails: boolean;
  user: User | null;
  activeOrgId?: string;
  onSelectCase: (caseId: string | null) => void;
  onCaseCreated: (createdCase: VeritasCase) => Promise<void>;
  onRefreshCases: () => Promise<void>;
  onRefreshCaseDetails: (caseId: string) => Promise<void>;
  onAuditEvent?: (event: {
    category: 'document_upload' | 'approval_decision' | 'data_modification';
    module: string;
    action: string;
    entityRef: string;
    details: string;
    orgId?: string;
  }) => void;
  onRequireAuth: () => void;
}

export function VeritasModule({
  cases,
  loading,
  error,
  secondaryWarning,
  selectedCaseId,
  documentsByCase,
  resolutionsByCase,
  auditsByCase,
  loadingDetails,
  user,
  activeOrgId,
  onSelectCase,
  onCaseCreated,
  onRefreshCases,
  onRefreshCaseDetails,
  onAuditEvent,
  onRequireAuth,
}: VeritasModuleProps) {
  const [statusFilter, setStatusFilter] = useState<'All' | VeritasStatus>('All');
  const [originFilter, setOriginFilter] = useState<'all' | 'real' | 'demo'>('all');
  const [search, setSearch] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [scanReport, setScanReport] = useState<VeritasScanReport | null>(null);

  const selectedCase = selectedCaseId
    ? cases.find((c) => c.id === selectedCaseId) ?? null
    : null;

  if (selectedCase) {
    return (
      <VeritasCaseDetail
        caseItem={selectedCase}
        documents={documentsByCase[selectedCase.id] || []}
        resolutions={resolutionsByCase[selectedCase.id] || []}
        auditLogs={auditsByCase[selectedCase.id] || []}
        user={user}
        loadingDetails={loadingDetails}
        onBack={() => onSelectCase(null)}
        onRefreshCase={async () => {
          await onRefreshCases();
          await onRefreshCaseDetails(selectedCase.id);
        }}
        onAuditEvent={onAuditEvent}
        onRequireAuth={onRequireAuth}
      />
    );
  }

  const realCount = cases.filter((c) => c.dataOrigin === 'real').length;
  const demoCount = cases.filter((c) => c.dataOrigin === 'demo').length;

  const counts = {
    total: cases.length,
    real: realCount,
    demo: demoCount,
    pending: cases.filter((c) => c.status === 'Pending').length,
    review: cases.filter((c) => c.status === 'Under Review').length,
    resolved: cases.filter((c) => c.status === 'Resolved').length,
    rejected: cases.filter((c) => c.status === 'Rejected').length,
    expired: cases.filter((c) => c.validityStatus === 'expired').length,
  };

  const filtered = filterVeritasCases(cases, {
    status: statusFilter,
    origin: originFilter,
    search,
  });

  const hasActiveFilters =
    statusFilter !== 'All' || originFilter !== 'all' || search.trim().length > 0;
  const showErrorInTable =
    Boolean(error) &&
    !loading &&
    filtered.length === 0 &&
    (originFilter === 'real' || originFilter === 'all' || cases.length === 0);

  function clearFilters() {
    setStatusFilter('All');
    setOriginFilter('all');
    setSearch('');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
            VERITAS Contradiction Registry
          </h1>
          <p className="text-sm text-zinc-400 max-w-2xl">
            Neutral cross-document mismatch detection, strict UTC expiry verification, and gated human-approved resolution workflows.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setScanReport(scanVeritasCasesDeterministically(cases))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-200 bg-[#0f1116] border border-white/12 hover:bg-white/[0.06] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ScanSearch className="w-4 h-4" />
            Run Conflict Scan
          </button>
          <button
            type="button"
            onClick={() => (user ? setShowNewModal(true) : onRequireAuth())}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1d4fd6] hover:bg-[#255be8] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Verification
          </button>
        </div>
      </div>

      {scanReport && (
        <section className="bg-[#0f1116] border border-white/10 rounded-xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[#f5f5f2]">
              Deterministic Cross-Case Conflict Scan ({scanReport.issues.length} advisory findings)
            </div>
            <div className="flex items-center gap-3 text-xs font-mono text-zinc-400">
              <span>
                Scanned {scanReport.realCasesScanned} real · {scanReport.demoCasesScanned} demo
              </span>
              <button
                type="button"
                onClick={() => setScanReport(null)}
                className="p-0.5 text-zinc-500 hover:text-white cursor-pointer"
                aria-label="Close scan report"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {scanReport.issues.length === 0 ? (
            <div className="text-xs text-emerald-300">
              No stale UTC expiry states, approval-gate anomalies, or cross-case jurisdiction drifts detected.
            </div>
          ) : (
            <ul className="divide-y divide-white/10 text-xs">
              {scanReport.issues.map((issue) => (
                <li key={issue.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className={issue.severity === 'high' ? 'font-mono font-semibold text-red-300 uppercase mr-2' : 'font-mono font-semibold text-amber-300 uppercase mr-2'}>
                      {issue.severity}
                    </span>
                    <span className="font-mono text-zinc-200 mr-2">{issue.caseNumber}</span>
                    <span className="text-zinc-400">{issue.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectCase(issue.caseId)}
                    className="text-[#7da8ff] font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                  >
                    Inspect
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Horizontal KPI strip (Total, Real, Demo, Pending, Under Review, Resolved, Rejected, Expired) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 border border-white/10 rounded-xl bg-[#0f1116] overflow-hidden">
        {[
          { label: 'Total Cases', value: counts.total, tone: 'text-[#f5f5f2]' },
          { label: 'Real Cases', value: counts.real, tone: 'text-[#7da8ff]' },
          { label: 'Demo Cases', value: counts.demo, tone: 'text-zinc-400' },
          { label: 'Pending', value: counts.pending, tone: 'text-amber-300' },
          { label: 'Under Review', value: counts.review, tone: 'text-sky-300' },
          { label: 'Resolved', value: counts.resolved, tone: 'text-emerald-300' },
          { label: 'Rejected', value: counts.rejected, tone: 'text-red-300' },
          { label: 'Expired Docs', value: counts.expired, tone: 'text-red-300' },
        ].map((stat, idx) => (
          <div
            key={stat.label}
            className={`px-4 py-3.5 border-white/10 ${idx >= 4 ? 'border-t' : ''} ${idx % 4 !== 0 ? 'sm:border-l' : ''} ${idx % 2 !== 0 ? 'border-l sm:border-l' : ''}`}
          >
            <div className="text-xs text-zinc-400 whitespace-nowrap">{stat.label}</div>
            <div className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${stat.tone}`}>
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {error && (
        <div className="px-4 py-3 text-sm text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span className="break-words">{error}</span>
          </div>
          {user && (
            <button
              type="button"
              onClick={() => void onRefreshCases()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-200 bg-red-500/15 border border-red-500/35 hover:bg-red-500/25 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          )}
        </div>
      )}

      {!error && secondaryWarning && (
        <div className="px-4 py-2.5 text-xs text-amber-200 bg-amber-500/12 border border-amber-500/35 rounded-lg">
          {secondaryWarning}
        </div>
      )}

      {/* Filter & Search bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-[#141720] border border-white/10 rounded-lg overflow-x-auto max-w-full">
            {(
              ['All', 'Pending', 'Under Review', 'Needs More Evidence', 'Resolved', 'Rejected'] as const
            ).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-[#f5f5f2] text-[#050507]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-[#141720] border border-white/10 rounded-lg">
            {[
              { id: 'all', label: 'All Sources' },
              { id: 'real', label: 'Real' },
              { id: 'demo', label: 'Demo' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOriginFilter(tab.id as typeof originFilter)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  originFilter === tab.id
                    ? 'bg-[#f5f5f2] text-[#050507]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full xl:w-72">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            name="veritas-case-search"
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, entity, state, finding, document"
            className="w-full pl-9 pr-8 py-2 text-sm bg-[#0b0d12] border border-white/12 text-[#f5f5f2] placeholder:text-zinc-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1d4fd6]/35 focus:border-[#7da8ff]/60"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="p-1 text-zinc-500 hover:text-white absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Cases Table */}
      <div className="bg-[#0f1116] border border-white/10 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[920px]">
          <thead>
            <tr className="border-b border-white/10 text-xs font-medium text-zinc-400 bg-white/[0.02]">
              <th className="px-5 py-3">Case</th>
              <th className="px-5 py-3">Finding Summary</th>
              <th className="px-5 py-3">Evidence Conflict</th>
              <th className="px-5 py-3">Expiry / Validity (UTC)</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.08] text-sm">
            {loading ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={6} className="px-5 py-4">
                    <div className="h-5 bg-white/[0.06] rounded animate-pulse" />
                  </td>
                </tr>
              ))
            ) : (
              filtered.map((item) => (
                <tr key={item.id} className="hover:bg-white/[0.03] transition-colors">
                  <td className="px-5 py-4 whitespace-nowrap align-top">
                    <div className="font-mono text-xs font-medium text-[#f5f5f2]">
                      {item.caseNumber}
                    </div>
                    <div className="text-xs mt-0.5 font-mono">
                      {item.dataOrigin === 'demo' ? (
                        <span className="font-semibold text-amber-300">DEMO</span>
                      ) : (
                        <span className="font-semibold text-[#7da8ff]">Real</span>
                      )}{' '}
                      <span className="text-zinc-500">· v{item.documentVersion}</span>
                    </div>
                  </td>
                  <td className="px-5 py-4 max-w-sm align-top">
                    <div className="font-medium text-[#f5f5f2]">{item.title}</div>
                    <div className="text-xs text-zinc-400 mt-0.5">{item.entityName}</div>
                  </td>
                  <td className="px-5 py-4 max-w-xs align-top">
                    <div className="text-xs text-zinc-300">
                      <span className="font-medium">{item.claimValue}</span>
                      <span className="text-zinc-500"> vs </span>
                      <span className="font-medium">{item.evidenceValue}</span>
                    </div>
                    <div className="text-xs text-zinc-500 mt-0.5 truncate">
                      {item.documentName}
                    </div>
                  </td>
                  <td className="px-5 py-4 whitespace-nowrap align-top">
                    <ValidityLabel status={item.validityStatus} daysDelta={item.daysDelta} />
                    <div className="text-xs font-mono text-zinc-400 mt-0.5 tabular-nums">
                      Exp: {item.expiryDate ? formatUtcDateDisplay(item.expiryDate) : 'Missing'}
                    </div>
                  </td>
                  <td className="px-5 py-4 whitespace-nowrap align-top">
                    <VeritasStatusLabel status={item.status} />
                  </td>
                  <td className="px-5 py-4 text-right whitespace-nowrap align-top">
                    <button
                      type="button"
                      onClick={() => onSelectCase(item.id)}
                      className="px-3 py-1.5 text-xs font-medium text-[#7da8ff] hover:bg-[#1d4fd6]/20 rounded-md transition-colors cursor-pointer"
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))
            )}
            {!loading && showErrorInTable && (
              <tr>
                <td colSpan={6} className="px-5 py-12 text-center space-y-3">
                  <div className="inline-flex items-center gap-2 text-sm font-semibold text-red-300">
                    <AlertCircle className="w-4 h-4" />
                    Unable to load verification cases from Firestore
                  </div>
                  <div className="text-xs text-zinc-400 max-w-lg mx-auto break-words">
                    {error}
                  </div>
                  {user && (
                    <button
                      type="button"
                      onClick={() => void onRefreshCases()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white rounded-md cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry Loading
                    </button>
                  )}
                </td>
              </tr>
            )}
            {!loading && !showErrorInTable && filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-12 text-center space-y-3">
                  {originFilter === 'real' && realCount === 0 && !search.trim() ? (
                    <>
                      <div className="text-sm font-medium text-zinc-200">
                        No real verification cases saved yet
                      </div>
                      <div className="text-xs text-zinc-400">
                        {user
                          ? 'Click New Verification to run a check and persist a real case to Firestore.'
                          : 'Sign in with Google to create and view your real verification cases.'}
                      </div>
                    </>
                  ) : hasActiveFilters && cases.length > 0 ? (
                    <>
                      <div className="text-sm font-medium text-zinc-200">
                        No cases match your current search or filters
                      </div>
                      <div className="text-xs text-zinc-400">
                        {cases.length} total case{cases.length === 1 ? '' : 's'} available ({realCount} real, {cases.length - realCount} demo).
                      </div>
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="px-3.5 py-1.5 text-xs font-medium text-[#7da8ff] bg-[#1d4fd6]/20 hover:bg-[#1d4fd6]/30 rounded-md cursor-pointer"
                      >
                        Clear search & filters
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="text-sm font-medium text-zinc-200">
                        No verification cases in the database yet
                      </div>
                      <div className="text-xs text-zinc-400">
                        Start a new verification check to create your first persistent case.
                      </div>
                    </>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {showNewModal && user && (
        <NewCaseModal
          user={user}
          activeOrgId={activeOrgId}
          onClose={() => setShowNewModal(false)}
          onCreated={async (createdCase) => {
            setShowNewModal(false);
            clearFilters();
            await onCaseCreated(createdCase);
          }}
        />
      )}
    </div>
  );
}
