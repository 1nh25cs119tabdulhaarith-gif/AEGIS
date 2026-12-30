import { useState } from 'react';
import { CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import type {
  ComplianceDeadline,
  RegulusPolicy,
  SeverityLevel,
  VeritasCase,
} from '../types/aegis';
import { compileComplianceRisks } from '../lib/complianceEngine';

interface SentinelViewProps {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  deadlines: ComplianceDeadline[];
  onInspectCase: (caseId: string) => void;
  onOpenModule: (slug: string) => void;
}

export function SentinelView({
  cases,
  policies,
  deadlines,
  onInspectCase,
  onOpenModule,
}: SentinelViewProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | SeverityLevel>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'VERITAS' | 'REGULUS' | 'CHRONOS'>('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'real' | 'demo'>('all');

  const allRisks = compileComplianceRisks(cases, policies, deadlines);
  const filtered = allRisks.filter((r) => {
    if (severityFilter !== 'all' && r.severity !== severityFilter) return false;
    if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
    if (originFilter !== 'all' && r.dataOrigin !== originFilter) return false;
    return true;
  });

  const realCount = allRisks.filter((r) => r.dataOrigin === 'real').length;
  const demoCount = allRisks.filter((r) => r.dataOrigin === 'demo').length;
  const scopedForCards =
    originFilter === 'all' ? allRisks : allRisks.filter((r) => r.dataOrigin === originFilter);
  const highCount = scopedForCards.filter((r) => r.severity === 'high').length;
  const medCount = scopedForCards.filter((r) => r.severity === 'medium').length;
  const lowCount = scopedForCards.filter((r) => r.severity === 'low').length;

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
          SENTINEL Risk Intelligence
        </h1>
        <p className="mt-1 text-sm text-zinc-400 max-w-2xl">
          Live risk register compiled across VERITAS expired documents and location mismatches, REGULUS overdue policy reviews, and CHRONOS compliance deadlines.
        </p>
      </div>

      <div className="px-4 py-3 text-xs text-zinc-300 bg-[#090b10] border border-white/10 rounded-xl flex items-start gap-2">
        <Info className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
        <span>
          Risks are compiled live from source records ({realCount} real · {demoCount} demo). Resolve items directly in VERITAS, REGULUS, or CHRONOS to clear them here. Standalone risk-owner assignment and custom manual risk entries are not stored in a separate Firestore collection yet.
        </span>
      </div>

      <div className="grid grid-cols-3 border border-white/10 rounded-xl bg-[#0b0e15] divide-x divide-white/[0.09]">
        <div className="p-5">
          <div className="text-xs text-zinc-400">High Severity ({originFilter})</div>
          <div className="mt-1 text-3xl font-semibold font-mono tabular-nums text-red-300">{highCount}</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-zinc-400">Medium Severity ({originFilter})</div>
          <div className="mt-1 text-3xl font-semibold font-mono tabular-nums text-amber-300">{medCount}</div>
        </div>
        <div className="p-5">
          <div className="text-xs text-zinc-400">Awaiting Approval ({originFilter})</div>
          <div className="mt-1 text-3xl font-semibold font-mono tabular-nums text-[#7da8ff]">{lowCount}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg">
          {(['all', 'high', 'medium', 'low'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSeverityFilter(s)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer ${
                severityFilter === s ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg">
          {(['all', 'VERITAS', 'REGULUS', 'CHRONOS'] as const).map((src) => (
            <button
              key={src}
              type="button"
              onClick={() => setSourceFilter(src)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                sourceFilter === src ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {src === 'all' ? 'All Engines' : src}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg">
          {(['all', 'real', 'demo'] as const).map((orig) => (
            <button
              key={orig}
              type="button"
              onClick={() => setOriginFilter(orig)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer ${
                originFilter === orig ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {orig}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-[#0b0e15] border border-white/10 rounded-xl divide-y divide-white/[0.09]">
        {filtered.map((risk) => (
          <div key={risk.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <ShieldAlert
                  className={`w-3.5 h-3.5 ${
                    risk.severity === 'high'
                      ? 'text-red-300'
                      : risk.severity === 'medium'
                        ? 'text-amber-300'
                        : 'text-[#7da8ff]'
                  }`}
                />
                <span
                  className={`font-semibold uppercase ${
                    risk.severity === 'high'
                      ? 'text-red-300'
                      : risk.severity === 'medium'
                        ? 'text-amber-300'
                        : 'text-[#7da8ff]'
                  }`}
                >
                  {risk.severity}
                </span>
                <span className="text-zinc-500">·</span>
                <span className="text-zinc-400">{risk.source}</span>
                <span className="text-zinc-500">·</span>
                <span className="text-zinc-400 uppercase">{risk.dataOrigin}</span>
                {risk.linkedPolicyCode && (
                  <>
                    <span className="text-zinc-500">·</span>
                    <span className="text-zinc-300 font-semibold">{risk.linkedPolicyCode}</span>
                  </>
                )}
                {risk.evaluationDate && (
                  <>
                    <span className="text-zinc-500">·</span>
                    <span className="text-zinc-400">Eval {risk.evaluationDate} UTC</span>
                  </>
                )}
              </div>
              <div className="text-sm font-semibold text-[#f5f5f2]">{risk.title}</div>
              <div className="text-xs text-zinc-400">{risk.summary}</div>
              <div className="text-xs text-zinc-400">Escalation path: {risk.escalationPath}</div>
            </div>

            <div className="shrink-0 self-start">
              {risk.linkedCaseId ? (
                <button
                  type="button"
                  onClick={() => onInspectCase(risk.linkedCaseId!)}
                  className="px-3 py-1.5 text-xs font-medium text-[#7da8ff] bg-[#1d4fd6]/15 hover:bg-[#1d4fd6]/30 rounded-md cursor-pointer"
                >
                  Inspect Case
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenModule(risk.source.toLowerCase())}
                  className="px-3 py-1.5 text-xs font-medium text-zinc-300 border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer"
                >
                  {risk.source === 'REGULUS'
                    ? 'Inspect Policy'
                    : risk.source === 'CHRONOS'
                      ? 'Verify in CHRONOS'
                      : `Open ${risk.source}`}
                </button>
              )}
            </div>
          </div>
        ))}
        {filtered.length === 0 && (
          <div className="px-5 py-12 text-center text-sm text-zinc-400 flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-300" />
            No active risk items match your current filters.
          </div>
        )}
      </div>
    </div>
  );
}
