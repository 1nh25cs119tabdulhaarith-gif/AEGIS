import { useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet, Loader2 } from 'lucide-react';
import {
  DEFAULT_REPORT_SECTIONS,
  exportComprehensiveExcelReport,
  exportComprehensivePdfReport,
  type ComprehensiveReportData,
  type ReportSectionSelection,
} from '../lib/advancedReports';

interface AdvancedReportsPanelProps {
  data: Omit<ComprehensiveReportData, 'includeDemo'>;
  onExported?: (format: 'pdf' | 'xlsx', includeDemo: boolean) => void;
  compact?: boolean;
}

const SECTION_LABELS: Array<{ key: keyof ReportSectionSelection; label: string }> = [
  { key: 'summary', label: 'Summary' },
  { key: 'approvalsAndCases', label: 'VERITAS Cases' },
  { key: 'regulations', label: 'Policies & Updates' },
  { key: 'risksAndDeadlines', label: 'Risks & Deadlines' },
  { key: 'moduleMatrix', label: '12-Module Matrix' },
  { key: 'evidenceAndAudit', label: 'Evidence & Audit' },
];

export function AdvancedReportsPanel({
  data,
  onExported,
  compact = false,
}: AdvancedReportsPanelProps) {
  const [includeDemo, setIncludeDemo] = useState(false);
  const [sections, setSections] = useState<ReportSectionSelection>(DEFAULT_REPORT_SECTIONS);
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const [statusState, setStatusState] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);

  const previewCounts = useMemo(() => {
    const pick = <T extends { dataOrigin?: 'real' | 'demo' }>(arr: T[]) =>
      includeDemo ? arr.length : arr.filter((i) => i.dataOrigin !== 'demo').length;
    const auditCount =
      data.systemAuditLogs.length +
      data.regulusAuditLogs.length +
      Object.values(data.auditsByCase).reduce((sum, list) => sum + list.length, 0);
    return {
      cases: pick(data.cases),
      policies: pick(data.policies),
      updates: pick(data.regulatoryUpdates),
      deadlines: pick(data.deadlines),
      risks: pick(data.risks),
      audits: auditCount,
    };
  }, [data, includeDemo]);

  const anySectionSelected = Object.values(sections).some(Boolean);

  function toggleSection(key: keyof ReportSectionSelection) {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function handleExport(format: 'pdf' | 'xlsx') {
    if (!anySectionSelected) {
      setStatusState({ kind: 'error', message: 'Select at least one report section to export.' });
      return;
    }
    setExporting(format);
    setStatusState(null);
    try {
      const payload: ComprehensiveReportData = { ...data, includeDemo, sections };
      if (format === 'pdf') {
        exportComprehensivePdfReport(payload);
        setStatusState({ kind: 'success', message: 'Executive PDF compliance report downloaded.' });
      } else {
        exportComprehensiveExcelReport(payload);
        setStatusState({ kind: 'success', message: 'Multi-sheet Excel workbook (.xlsx) downloaded.' });
      }
      onExported?.(format, includeDemo);
    } catch (err) {
      setStatusState({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Report generation failed.',
      });
    } finally {
      setExporting(null);
    }
  }

  return (
    <section
      className={`bg-[#0b0e15] border border-white/10 rounded-xl ${
        compact ? 'p-4' : 'p-5'
      } space-y-3.5`}
    >
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold text-[#f5f5f2]">
            Executive Intelligence Report Generator (PDF &amp; Excel)
          </h2>
          <p className="text-xs text-zinc-400">
            Scope: <span className="font-medium text-zinc-200">{data.orgScopeLabel}</span>. Exports compliance posture, approvals, regulatory changes, 12-module matrix, evidence SHA-256 hashes, risks, deadlines, and audit trail.
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-zinc-400 tabular-nums">
            <span>{previewCounts.cases} cases</span>
            <span>· {previewCounts.policies} policies</span>
            <span>· {previewCounts.updates} updates</span>
            <span>· {previewCounts.deadlines} deadlines</span>
            <span>· {previewCounts.risks} risks</span>
            <span>· {previewCounts.audits} audit events</span>
          </div>
          {statusState && (
            <p
              className={`text-[11px] font-medium ${
                statusState.kind === 'error' ? 'text-red-300' : 'text-emerald-300'
              }`}
            >
              {statusState.message}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-400 cursor-pointer mr-1">
            <input
              type="checkbox"
              checked={includeDemo}
              onChange={(e) => setIncludeDemo(e.target.checked)}
            />
            Include demo records
          </label>
          <button
            type="button"
            disabled={exporting !== null || !anySectionSelected}
            onClick={() => void handleExport('pdf')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {exporting === 'pdf' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileDown className="w-3.5 h-3.5" />
            )}
            Export PDF Report
          </button>
          <button
            type="button"
            disabled={exporting !== null || !anySectionSelected}
            onClick={() => void handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 hover:bg-emerald-500/25 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {exporting === 'xlsx' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-3.5 h-3.5" />
            )}
            Export Excel (.xlsx)
          </button>
        </div>
      </div>

      {!compact && (
        <div className="pt-2.5 border-t border-white/10 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-400">
          <span className="font-semibold text-zinc-300">Sections:</span>
          {SECTION_LABELS.map(({ key, label }) => (
            <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={sections[key]}
                onChange={() => toggleSection(key)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
