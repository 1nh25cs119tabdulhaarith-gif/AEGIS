import { useMemo, useState } from 'react';
import { BarChart3, CheckCircle2, RotateCcw, ShieldAlert, SlidersHorizontal, Sparkles } from 'lucide-react';
import type {
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  VeritasCase,
} from '../types/aegis';
import {
  classifyDeadlineUrgency,
  compileComplianceRisks,
  computeReadinessMetrics,
} from '../lib/complianceEngine';
import { listReadinessWhatIfBlockers } from '../lib/automationEngine';
import { IntelligenceInsightsPanel } from './IntelligenceInsightsPanel';

interface PrismViewProps {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  documentsByCase: Record<string, CaseDocument[]>;
  deadlines: ComplianceDeadline[];
  organisations?: Organisation[];
  regulatoryUpdates?: RegulatoryChangeRecord[];
  onInspectCase?: (caseId: string) => void;
  onOpenModule?: (slug: string) => void;
}

export function PrismView({
  cases,
  policies,
  documentsByCase,
  deadlines,
  organisations = [],
  regulatoryUpdates = [],
  onInspectCase,
  onOpenModule,
}: PrismViewProps) {
  const [realOnly, setRealOnly] = useState(true);
  const [simulatedIds, setSimulatedIds] = useState<Set<string>>(new Set());

  const { baseline: metrics, blockers } = useMemo(
    () =>
      listReadinessWhatIfBlockers({
        cases,
        policies,
        documentsByCase,
        deadlines,
        realOnly,
      }),
    [cases, deadlines, documentsByCase, policies, realOnly]
  );

  // Compute combined simulated score (read-only preview)
  const projectedMetrics = useMemo(() => {
    if (simulatedIds.size === 0) return metrics;
    const simCaseIds = new Set(
      blockers.filter((b) => simulatedIds.has(b.id) && b.kind === 'case_resolve').map((b) => b.entityId)
    );
    const simPolicyIds = new Set(
      blockers.filter((b) => simulatedIds.has(b.id) && b.kind === 'policy_comply').map((b) => b.entityId)
    );
    const simDeadlineIds = new Set(
      blockers.filter((b) => simulatedIds.has(b.id) && b.kind === 'deadline_complete').map((b) => b.entityId)
    );
    const futureReview = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);

    return computeReadinessMetrics({
      cases: cases.map((c) => (simCaseIds.has(c.id) ? { ...c, status: 'Resolved', isApproved: true } : c)),
      policies: policies.map((p) =>
        simPolicyIds.has(p.id) ? { ...p, status: 'Compliant', nextReviewDate: futureReview } : p
      ),
      documentsByCase,
      deadlines: deadlines.map((d) => (simDeadlineIds.has(d.id) ? { ...d, status: 'completed' } : d)),
      realOnly,
    });
  }, [blockers, cases, deadlines, documentsByCase, metrics, policies, realOnly, simulatedIds]);

  const scopedCases = realOnly ? cases.filter((c) => c.dataOrigin === 'real') : cases;
  const scopedPolicies = realOnly ? policies.filter((p) => p.dataOrigin === 'real') : policies;
  const scopedDeadlines = realOnly ? deadlines.filter((d) => d.dataOrigin === 'real') : deadlines;
  const risks = useMemo(
    () => compileComplianceRisks(scopedCases, scopedPolicies, scopedDeadlines),
    [scopedCases, scopedDeadlines, scopedPolicies]
  );
  const urgency = useMemo(() => classifyDeadlineUrgency(scopedDeadlines), [scopedDeadlines]);

  // Pillar contributions (matching exact complianceEngine formula)
  const caseRatio = metrics.casesTotal > 0 ? metrics.casesResolved / metrics.casesTotal : 1;
  const policyRatio = metrics.policiesTotal > 0 ? metrics.policiesCompliant / metrics.policiesTotal : 1;
  const covRatio = metrics.evidenceCoveragePct / 100;

  const pillars = [
    {
      label: 'VERITAS Resolution',
      earned: Math.round(caseRatio * 45),
      max: 45,
      color: 'bg-blue-600',
    },
    {
      label: 'REGULUS Compliance',
      earned: Math.round(policyRatio * 30),
      max: 30,
      color: 'bg-teal-600',
    },
    {
      label: 'Evidence Coverage',
      earned: Math.round(covRatio * 25),
      max: 25,
      color: 'bg-indigo-600',
    },
  ];

  const penalties = [
    { label: 'Expired Evidence (−8 each)', value: metrics.expiredDocsCount * 8, count: metrics.expiredDocsCount },
    { label: 'Overdue Deadlines (−5 each)', value: metrics.deadlinesOverdueCount * 5, count: metrics.deadlinesOverdueCount },
    { label: 'Overdue Policy Reviews (−3 each)', value: metrics.overduePoliciesCount * 3, count: metrics.overduePoliciesCount },
  ];

  const riskEngines: Array<'VERITAS' | 'REGULUS' | 'CHRONOS'> = ['VERITAS', 'REGULUS', 'CHRONOS'];
  const maxRiskBar = Math.max(
    1,
    ...riskEngines.map((eng) => risks.filter((r) => r.source === eng).length)
  );

  const totalDeadlinesChart = Math.max(1, scopedDeadlines.length);
  const laterOpenCount = Math.max(
    0,
    urgency.openCount - urgency.overdue.length - urgency.dueWithin30Days.length
  );

  const barTone =
    metrics.score === null
      ? 'bg-white/20'
      : metrics.score >= 75
        ? 'bg-emerald-600'
        : metrics.score >= 45
          ? 'bg-amber-500'
          : 'bg-red-600';

  function toggleBlocker(id: string) {
    setSimulatedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
            PRISM Analytical Intelligence
          </h1>
          <p className="mt-1 text-sm text-zinc-400 max-w-2xl">
            Readiness formulas, 30/60/90-day predictive risk intelligence, live cross-module knowledge graph, and Compliance Digital Twin simulation with strict real-vs-demo separation.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => {
              setRealOnly(true);
              setSimulatedIds(new Set());
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              realOnly ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Real Only
          </button>
          <button
            type="button"
            onClick={() => {
              setRealOnly(false);
              setSimulatedIds(new Set());
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              !realOnly ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Include Demo
          </button>
        </div>
      </div>

      {!realOnly && (
        <div className="px-4 py-2.5 text-xs text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg">
          Demo preview fixtures are included in this calculation. Switch back to <strong>Real Only</strong> before citing readiness externally.
        </div>
      )}

      {/* Primary Readiness Gauge Card */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <div className="text-xs font-mono uppercase tracking-wider text-zinc-400">
              {realOnly
                ? `Real-only posture (${metrics.excludedDemoCount} demo records excluded)`
                : 'Combined posture (real + fictional demo)'}
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-4">
              <span className="text-5xl font-semibold font-mono tabular-nums text-[#f5f5f2]">
                {metrics.score === null ? 'N/A' : `${metrics.score} / 100`}
              </span>
              {simulatedIds.size > 0 && projectedMetrics.score !== null && metrics.score !== null && (
                <span className="text-sm font-mono font-semibold text-emerald-300">
                  Projected: {projectedMetrics.score} / 100 ({projectedMetrics.score - metrics.score >= 0 ? '+' : ''}
                  {projectedMetrics.score - metrics.score} pts · simulation only)
                </span>
              )}
            </div>
          </div>
          {metrics.score === null && (
            <div className="text-xs text-zinc-400 max-w-xs">
              Sign in and save at least one real verification case, policy, or deadline to compute a live real-only score.
            </div>
          )}
        </div>

        <div className="relative w-full h-3.5 bg-[#151924] rounded-full overflow-hidden">
          {simulatedIds.size > 0 && projectedMetrics.score !== null && (
            <div
              className="absolute inset-y-0 left-0 bg-emerald-500/28 transition-all"
              style={{ width: `${projectedMetrics.score}%` }}
            />
          )}
          <div
            className={`relative h-full transition-all ${barTone}`}
            style={{ width: `${metrics.score ?? 0}%` }}
          />
        </div>

        <div className="text-xs text-zinc-400 bg-[#090b10] border border-white/10 rounded-lg p-3 font-mono">
          {metrics.formulaNote}
        </div>
      </section>

      <div className="grid grid-cols-2 lg:grid-cols-4 border border-white/10 rounded-xl bg-[#0b0e15] divide-y lg:divide-y-0 lg:divide-x divide-white/[0.09]">
        <div className="p-5">
          <div className="text-xs text-zinc-400">VERITAS Resolution Ratio</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f5f5f2]">
            {metrics.casesResolved} / {metrics.casesTotal}
          </div>
          <div className="mt-1 text-xs text-zinc-400">{metrics.openConflictsCount} unresolved</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-zinc-400">Evidence Coverage</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f5f5f2]">
            {metrics.evidenceCoveragePct}%
          </div>
          <div className="mt-1 text-xs text-zinc-400">Cases with attached docs</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-zinc-400">Active Expired Evidence</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-red-300">
            {metrics.expiredDocsCount}
          </div>
          <div className="mt-1 text-xs text-zinc-400">−8 pts penalty each</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-zinc-400">REGULUS & CHRONOS</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#f5f5f2]">
            {metrics.policiesCompliant} / {metrics.policiesTotal}
          </div>
          <div className="mt-1 text-xs text-zinc-400">
            {metrics.overduePoliciesCount} overdue policies · {metrics.deadlinesOverdueCount} overdue deadlines
          </div>
        </div>
      </div>

      {/* Interactive Analytics Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pillar Score Breakdown & Penalties */}
        <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-zinc-300" />
            <h2 className="text-sm font-semibold text-[#f5f5f2]">Readiness Pillar Breakdown</h2>
          </div>
          {metrics.score === null ? (
            <p className="text-xs text-zinc-400">No records in selected scope yet.</p>
          ) : (
            <div className="space-y-3">
              {pillars.map((p) => (
                <div key={p.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-300">{p.label}</span>
                    <span className="font-mono tabular-nums text-[#f5f5f2]">
                      {p.earned} / {p.max} pts
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-[#151924] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${p.color}`}
                      style={{ width: `${Math.min(100, Math.round((p.earned / p.max) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
              <div className="pt-3 border-t border-white/[0.08] space-y-1.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                  Active Score Deductions
                </div>
                {penalties.map((pen) => (
                  <div key={pen.label} className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">
                      {pen.label} ({pen.count})
                    </span>
                    <span className={`font-mono tabular-nums font-semibold ${pen.value > 0 ? 'text-red-300' : 'text-zinc-500'}`}>
                      {pen.value > 0 ? `−${pen.value} pts` : '0 pts'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Risk Severity Distribution by Source Engine */}
        <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-zinc-300" />
              <h2 className="text-sm font-semibold text-[#f5f5f2]">Risk Exposure by Engine</h2>
            </div>
            <span className="text-xs font-mono text-zinc-400 tabular-nums">{risks.length} total</span>
          </div>
          <div className="space-y-3">
            {riskEngines.map((eng) => {
              const high = risks.filter((r) => r.source === eng && r.severity === 'high').length;
              const med = risks.filter((r) => r.source === eng && r.severity === 'medium').length;
              const low = risks.filter((r) => r.source === eng && r.severity === 'low').length;
              const total = high + med + low;
              return (
                <div key={eng} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-zinc-200">{eng}</span>
                    <span className="font-mono text-zinc-400 tabular-nums">
                      {high}H · {med}M · {low}L ({total})
                    </span>
                  </div>
                  <div className="w-full h-3 bg-[#151924] rounded-full overflow-hidden flex">
                    {high > 0 && (
                      <div
                        className="h-full bg-red-600"
                        style={{ width: `${(high / maxRiskBar) * 100}%` }}
                        title={`${high} high severity`}
                      />
                    )}
                    {med > 0 && (
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${(med / maxRiskBar) * 100}%` }}
                        title={`${med} medium severity`}
                      />
                    )}
                    {low > 0 && (
                      <div
                        className="h-full bg-blue-500"
                        style={{ width: `${(low / maxRiskBar) * 100}%` }}
                        title={`${low} awaiting approval`}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-3 border-t border-white/[0.08] space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-zinc-400">
              <span>CHRONOS Deadline Horizon</span>
              <span>{scopedDeadlines.length} tracked</span>
            </div>
            <div className="w-full h-3 bg-[#151924] rounded-full overflow-hidden flex">
              {urgency.overdue.length > 0 && (
                <div className="h-full bg-red-600" style={{ width: `${(urgency.overdue.length / totalDeadlinesChart) * 100}%` }} />
              )}
              {urgency.dueWithin30Days.length > 0 && (
                <div className="h-full bg-amber-500" style={{ width: `${(urgency.dueWithin30Days.length / totalDeadlinesChart) * 100}%` }} />
              )}
              {laterOpenCount > 0 && (
                <div className="h-full bg-blue-500" style={{ width: `${(laterOpenCount / totalDeadlinesChart) * 100}%` }} />
              )}
              {urgency.completedCount > 0 && (
                <div className="h-full bg-emerald-600" style={{ width: `${(urgency.completedCount / totalDeadlinesChart) * 100}%` }} />
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-400 font-mono tabular-nums">
              <span className="text-red-300">{urgency.overdue.length} overdue</span>
              <span className="text-amber-300">{urgency.dueWithin30Days.length} due ≤30d</span>
              <span className="text-[#7da8ff]">{laterOpenCount} later</span>
              <span className="text-emerald-300">{urgency.completedCount} completed</span>
            </div>
          </div>
        </section>
      </div>

      {/* Compliance Digital Twin (Read-Only Scenario Simulator) */}
      <section className="relative overflow-hidden bg-[#0b0e15] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 right-0 w-64 h-64 rounded-full opacity-15 blur-3xl"
          style={{ background: 'radial-gradient(circle, #1d4fd6 0%, transparent 70%)' }}
        />
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-[#7da8ff] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-[#f5f5f2]">
                Compliance Digital Twin (What-If Remediation Simulator)
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Simulate remediation scenarios to preview exact PRISM readiness score gains before uploading evidence or approving resolutions. Strictly read-only — never mutates Firestore.
              </p>
            </div>
          </div>
          {simulatedIds.size > 0 && (
            <button
              type="button"
              onClick={() => setSimulatedIds(new Set())}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 border border-white/12 hover:bg-white/[0.06] rounded-full cursor-pointer self-start shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Twin
            </button>
          )}
        </div>

        {blockers.length > 0 && (
          <div className="relative flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 mr-1">
              Quick Scenarios:
            </span>
            <button
              type="button"
              onClick={() =>
                setSimulatedIds(
                  new Set(blockers.filter((b) => b.kind === 'case_resolve').map((b) => b.id))
                )
              }
              className="px-3 py-1 rounded-full text-xs font-medium bg-red-500/12 text-red-200 border border-red-500/35 hover:bg-red-500/20 cursor-pointer"
            >
              Resolve Cases ({blockers.filter((b) => b.kind === 'case_resolve').length})
            </button>
            <button
              type="button"
              onClick={() =>
                setSimulatedIds(
                  new Set(blockers.filter((b) => b.kind === 'deadline_complete').map((b) => b.id))
                )
              }
              className="px-3 py-1 rounded-full text-xs font-medium bg-amber-500/12 text-amber-200 border border-amber-500/35 hover:bg-amber-500/20 cursor-pointer"
            >
              Clear Deadlines ({blockers.filter((b) => b.kind === 'deadline_complete').length})
            </button>
            <button
              type="button"
              onClick={() =>
                setSimulatedIds(
                  new Set(blockers.filter((b) => b.kind === 'policy_comply').map((b) => b.id))
                )
              }
              className="px-3 py-1 rounded-full text-xs font-medium bg-sky-500/12 text-sky-200 border border-sky-500/35 hover:bg-sky-500/20 cursor-pointer"
            >
              Align Policies ({blockers.filter((b) => b.kind === 'policy_comply').length})
            </button>
            <button
              type="button"
              onClick={() => setSimulatedIds(new Set(blockers.map((b) => b.id)))}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-[#1d4fd6] hover:bg-[#255be8] text-white border border-white/20 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              Full Remediation
            </button>
          </div>
        )}

        {blockers.length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-400 flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            {metrics.score === null
              ? 'Switch to Include Demo or save real records to model remediation impact.'
              : 'No active readiness blockers remaining in this scope.'}
          </div>
        ) : (
          <div className="divide-y divide-white/[0.09] border border-white/10 rounded-lg">
            {blockers.map((b) => {
              const checked = simulatedIds.has(b.id);
              return (
                <label
                  key={b.id}
                  className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer transition-colors ${
                    checked ? 'bg-emerald-500/10' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleBlocker(b.id)}
                      className="mt-0.5 rounded border-white/20"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#f5f5f2] flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[10px] font-semibold uppercase text-zinc-400">
                          {b.source}
                        </span>
                        <span className={b.dataOrigin === 'demo' ? 'text-[10px] font-mono text-amber-300 font-semibold' : 'text-[10px] font-mono text-[#7da8ff] font-semibold'}>
                          {b.dataOrigin.toUpperCase()}
                        </span>
                        <span className="truncate">{b.label}</span>
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">{b.detail}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 pl-6 sm:pl-0">
                    <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                      +{b.projectedGainPts} pts
                    </span>
                    {b.kind === 'case_resolve' && onInspectCase && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          onInspectCase(b.entityId);
                        }}
                        className="text-xs text-[#7da8ff] font-medium hover:underline cursor-pointer"
                      >
                        Inspect
                      </button>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </section>

      {/* Predictive Risk Intelligence & Cross-Module Knowledge Graph */}
      <IntelligenceInsightsPanel
        organisations={organisations}
        cases={cases}
        documentsByCase={documentsByCase}
        policies={policies}
        deadlines={deadlines}
        regulatoryUpdates={regulatoryUpdates}
        realOnly={realOnly}
        onInspectCase={onInspectCase}
        onOpenModule={onOpenModule}
      />
    </div>
  );
}
