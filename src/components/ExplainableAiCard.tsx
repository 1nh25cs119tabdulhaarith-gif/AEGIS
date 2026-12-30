import { AlertCircle, CheckCircle2, Clock, ExternalLink, HelpCircle, Info, XCircle } from 'lucide-react';
import type { ExplainableFinding } from '../types/aegis';
import { sanitizeHttpUrl } from '../lib/urlSafety';

interface ExplainableAiCardProps {
  finding: ExplainableFinding;
  theme?: 'dark' | 'light';
  compact?: boolean;
}

export function ExplainableAiCard({
  finding,
  theme = 'light',
  compact = false,
}: ExplainableAiCardProps) {
  const isDark = theme === 'dark';

  const confidenceColor =
    finding.confidence === 'high'
      ? isDark
        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
        : 'bg-emerald-500/12 text-emerald-200 border-emerald-500/35'
      : finding.confidence === 'low'
        ? isDark
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          : 'bg-amber-500/12 text-amber-200 border-amber-500/35'
        : isDark
          ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
          : 'bg-sky-500/15 text-sky-200 border-sky-500/35';

  const verifyMeta =
    finding.humanVerificationStatus === 'verified'
      ? {
          label: 'Human Verified',
          icon: CheckCircle2,
          cls: isDark
            ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
            : 'text-emerald-200 border-emerald-500/35 bg-emerald-500/12',
        }
      : finding.humanVerificationStatus === 'dismissed'
        ? {
            label: 'Dismissed',
            icon: XCircle,
            cls: isDark
              ? 'text-zinc-500 border-white/15 bg-white/5'
              : 'text-zinc-400 border-white/10 bg-[#151924]',
          }
        : {
            label: 'Pending Human Review',
            icon: Clock,
            cls: isDark
              ? 'text-amber-300 border-amber-500/30 bg-amber-500/10'
              : 'text-amber-200 border-amber-500/35 bg-amber-500/12',
          };

  const VerifyIcon = verifyMeta.icon;
  const retrievedLabel = finding.retrievedAt
    ? finding.retrievedAt.slice(0, 19).replace('T', ' ') + ' UTC'
    : '';
  const limitations = finding.limitations?.filter((l) => l.trim().length > 0) || [];

  return (
    <div
      className={`rounded-xl border ${compact ? 'p-3 space-y-2' : 'p-4 space-y-3'} text-xs ${
        isDark
          ? 'bg-white/[0.03] border-white/10 text-zinc-200'
          : 'bg-[#090b10] border-white/10 text-zinc-300'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold">
          <Info className={`w-3.5 h-3.5 ${isDark ? 'text-sky-400' : 'text-[#7da8ff]'}`} />
          <span className={isDark ? 'text-white' : 'text-[#f5f5f2]'}>Explainable AI Breakdown</span>
          {finding.sourceTypeLabel && (
            <span
              className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${
                isDark
                  ? 'bg-white/5 border-white/10 text-zinc-300'
                  : 'bg-[#0b0e15] border-white/10 text-zinc-400'
              }`}
            >
              {finding.sourceTypeLabel}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`px-2 py-0.5 rounded-full border font-mono uppercase text-[10px] ${confidenceColor}`}>
            {finding.confidence} confidence
          </span>
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-medium ${verifyMeta.cls}`}>
            <VerifyIcon className="w-3 h-3" />
            {verifyMeta.label}
          </span>
        </div>
      </div>

      {finding.explanation && (
        <div>
          <div className={`text-[10px] font-semibold uppercase tracking-wide mb-0.5 ${isDark ? 'text-zinc-400' : 'text-zinc-400'}`}>
            Reasoning
          </div>
          <p className={isDark ? 'text-zinc-300 leading-relaxed' : 'text-zinc-300 leading-relaxed'}>
            {finding.explanation}
          </p>
        </div>
      )}

      {finding.supportingEvidence.length > 0 && (
        <div>
          <div className={`text-[10px] font-semibold uppercase tracking-wide mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-400'}`}>
            Supporting Evidence ({finding.supportingEvidence.length})
          </div>
          <ul className="space-y-1">
            {finding.supportingEvidence.map((ev, idx) => (
              <li key={idx} className="flex items-start gap-1.5">
                <span className={`mt-1.5 w-1 h-1 rounded-full shrink-0 ${isDark ? 'bg-sky-400' : 'bg-blue-600'}`} />
                <span>{ev}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {finding.sourceReferences.length > 0 && (
        <div>
          <div className={`text-[10px] font-semibold uppercase tracking-wide mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-400'}`}>
            Sources & Citations ({finding.sourceReferences.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {finding.sourceReferences.map((ref, idx) => {
              const safeUrl = sanitizeHttpUrl(ref.url);
              if (safeUrl) {
                return (
                  <a
                    key={idx}
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border transition-colors ${
                      isDark
                        ? 'bg-white/5 border-white/10 text-sky-300 hover:bg-white/10'
                        : 'bg-[#0b0e15] border-white/10 text-[#7da8ff] hover:bg-[#1d4fd6]/20'
                    }`}
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="max-w-[200px] truncate">{ref.label}</span>
                  </a>
                );
              }
              return (
                <span
                  key={idx}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border ${
                    isDark
                      ? 'bg-white/5 border-white/10 text-zinc-300'
                      : 'bg-[#0b0e15] border-white/10 text-zinc-300'
                  }`}
                >
                  {ref.module ? <span className="font-mono uppercase text-[10px] opacity-70">{ref.module}:</span> : null}
                  <span>{ref.label}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {limitations.length > 0 && (
        <div
          className={`rounded-lg border px-2.5 py-2 space-y-1 text-[11px] ${
            isDark
              ? 'bg-amber-500/8 border-amber-500/20 text-amber-200'
              : 'bg-amber-500/12 border-amber-500/35 text-amber-100'
          }`}
        >
          <div className="flex items-center gap-1.5 font-semibold text-[10px] uppercase tracking-wide">
            <AlertCircle className="w-3 h-3 shrink-0" />
            Limitations
          </div>
          <ul className="space-y-0.5 pl-4 list-disc">
            {limitations.map((lim, idx) => (
              <li key={idx}>{lim}</li>
            ))}
          </ul>
        </div>
      )}

      {(finding.uncertaintyNote || retrievedLabel || finding.modelUsed) && (
        <div className={`flex flex-col sm:flex-row sm:items-start justify-between gap-1.5 text-[11px] pt-1.5 border-t ${isDark ? 'border-white/10 text-zinc-400' : 'border-white/10 text-zinc-400'}`}>
          <div className="flex items-start gap-1.5 min-w-0">
            <HelpCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              {finding.uncertaintyNote || 'Verify conclusions against official statutory portals before filing.'}
            </span>
          </div>
          {(retrievedLabel || finding.modelUsed) && (
            <div className="font-mono text-[10px] opacity-80 whitespace-nowrap shrink-0">
              {finding.modelUsed ? `${finding.modelUsed}` : ''}
              {finding.modelUsed && retrievedLabel ? ' · ' : ''}
              {retrievedLabel}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
