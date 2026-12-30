import { Fragment, useState } from 'react';
import { ChevronDown, ChevronUp, Download, FileText, Info, Search } from 'lucide-react';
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
import { formatUtcDateDisplay } from '../lib/veritasEngine';
import { compileComplianceRisks, computeReadinessMetrics } from '../lib/complianceEngine';
import { exportRealWorkspaceJson } from '../lib/reportExport';
import { buildDocumentVersionChains } from '../lib/automationEngine';
import { AdvancedReportsPanel } from './AdvancedReportsPanel';

interface ArchiveViewProps {
  cases: VeritasCase[];
  documentsByCase: Record<string, CaseDocument[]>;
  policies: RegulusPolicy[];
  researchRecords: ResearchRecord[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  deadlines: ComplianceDeadline[];
  organisations: Organisation[];
  auditsByCase: Record<string, AuditLog[]>;
  regulusAuditLogs: RegulusAuditLog[];
  systemAuditLogs: SystemAuditEvent[];
  orgScopeLabel: string;
  generatedBy: string;
  onReportExported?: (format: 'pdf' | 'xlsx', includeDemo: boolean) => void;
  onInspectCase: (caseId: string) => void;
}

export function ArchiveView({
  cases,
  documentsByCase,
  policies,
  researchRecords,
  regulatoryUpdates,
  deadlines,
  organisations,
  auditsByCase,
  regulusAuditLogs,
  systemAuditLogs,
  orgScopeLabel,
  generatedBy,
  onReportExported,
  onInspectCase,
}: ArchiveViewProps) {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'primary_evidence' | 'replacement' | 'supporting_resolution'>('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'real' | 'demo'>('all');
  const [versionFilter, setVersionFilter] = useState<'all' | 'latest'>('all');
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState('');

  const caseMap = new Map(cases.map((c) => [c.id, c]));
  const versionChains = buildDocumentVersionChains(documentsByCase);
  const versionMetaById = new Map<string, { isLatest: boolean; versionCount: number; chainLabel: string }>();
  for (const chain of versionChains) {
    for (const [docId, meta] of Object.entries(chain.versionById)) {
      versionMetaById.set(docId, meta);
    }
  }
  const allDocs = Object.entries(documentsByCase).flatMap(([caseId, docs]) =>
    docs.map((doc) => ({ doc, parent: caseMap.get(caseId), versionMeta: versionMetaById.get(doc.id) }))
  );

  const filtered = allDocs.filter(({ doc, parent, versionMeta }) => {
    const matchesRole = roleFilter === 'all' || doc.docRole === roleFilter;
    const itemOrigin = parent?.dataOrigin || (doc.caseId.startsWith('demo-') ? 'demo' : 'real');
    const matchesOrigin = originFilter === 'all' || itemOrigin === originFilter;
    const matchesVersion = versionFilter === 'all' || (versionMeta?.isLatest ?? true);
    const q = search.trim().toLowerCase();
    const matchesQuery =
      !q ||
      doc.fileName.toLowerCase().includes(q) ||
      doc.extractedLocation.toLowerCase().includes(q) ||
      doc.sha256.toLowerCase().includes(q) ||
      (parent?.caseNumber.toLowerCase().includes(q) ?? false);
    return matchesRole && matchesOrigin && matchesVersion && matchesQuery;
  });

  const multiVersionChainsCount = versionChains.filter((c) => c.versionCount > 1).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
            Evidence Vault
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Versioned metadata index of primary documents, replacements, and supporting resolution files with SHA-256 integrity hashes, version chains ({multiVersionChainsCount} multi-version chain{multiVersionChainsCount === 1 ? '' : 's'}), and extracted excerpts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const stats = exportRealWorkspaceJson({
              cases,
              policies,
              researchRecords,
              documentsByCase,
              deadlines,
              organisations,
            });
            setExportNotice(
              `Exported ${stats.realCasesCount} real case${stats.realCasesCount === 1 ? '' : 's'} (excluded ${stats.excludedDemoCasesCount} demo fixture${stats.excludedDemoCasesCount === 1 ? '' : 's'}).`
            );
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Export Real Workspace (.json)
        </button>
      </div>

      {/* Transparent storage note */}
      <div className="px-4 py-3 text-xs text-zinc-300 bg-[#090b10] border border-white/10 rounded-xl flex items-start gap-2">
        <Info className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
        <span>
          <strong>Storage Scope:</strong> VAULT stores document metadata, extracted excerpts, version numbers, and SHA-256 content hashes in Cloud Firestore. Raw binary PDF/image bytes are not persisted because object storage (e.g., Firebase Storage) is not provisioned in this workspace.
        </span>
      </div>

      {exportNotice && (
        <div className="px-3.5 py-2 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">
          {exportNotice}
        </div>
      )}

      <AdvancedReportsPanel
        compact
        data={{
          orgScopeLabel,
          generatedBy,
          readiness: computeReadinessMetrics({
            cases,
            policies,
            documentsByCase,
            deadlines,
            realOnly: cases.some((c) => c.dataOrigin === 'real'),
          }),
          organisations,
          cases,
          documentsByCase,
          auditsByCase,
          policies,
          regulusAuditLogs,
          regulatoryUpdates,
          deadlines,
          risks: compileComplianceRisks(cases, policies, deadlines),
          systemAuditLogs,
        }}
        onExported={onReportExported}
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg overflow-x-auto">
            {[
              { id: 'all', label: 'All Files' },
              { id: 'primary_evidence', label: 'Primary' },
              { id: 'replacement', label: 'Replacements' },
              { id: 'supporting_resolution', label: 'Supporting' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRoleFilter(tab.id as typeof roleFilter)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  roleFilter === tab.id ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg">
            {[
              { id: 'all', label: 'All Sources' },
              { id: 'real', label: 'Real' },
              { id: 'demo', label: 'Demo' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOriginFilter(tab.id as typeof originFilter)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  originFilter === tab.id ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-[#12151f] rounded-lg">
            {[
              { id: 'all', label: 'All Versions' },
              { id: 'latest', label: 'Latest Only' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setVersionFilter(tab.id as typeof versionFilter)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  versionFilter === tab.id ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search filename, case ID, hash"
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#0b0e15] border border-white/10 rounded-lg"
          />
        </div>
      </div>

      <div className="bg-[#0b0e15] border border-white/10 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[840px]">
          <thead>
            <tr className="border-b border-white/10 text-xs font-medium text-zinc-400">
              <th className="px-5 py-3">Document</th>
              <th className="px-5 py-3">Case</th>
              <th className="px-5 py-3">Origin</th>
              <th className="px-5 py-3">Role / Version</th>
              <th className="px-5 py-3">Upload Date</th>
              <th className="px-5 py-3">Expiry Date</th>
              <th className="px-5 py-3">SHA-256 Prefix</th>
              <th className="px-5 py-3 text-right">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.09] text-sm">
            {filtered.map(({ doc, parent, versionMeta }) => {
              const itemOrigin = parent?.dataOrigin || (doc.caseId.startsWith('demo-') ? 'demo' : 'real');
              const isExpanded = expandedDocId === doc.id;
              return (
                <Fragment key={doc.id}>
                  <tr className="hover:bg-white/[0.04] transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-zinc-500 shrink-0" />
                        <span className="font-medium text-[#f5f5f2] truncate max-w-xs">{doc.fileName}</span>
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      {parent ? (
                        <button
                          type="button"
                          onClick={() => onInspectCase(parent.id)}
                          className="font-mono text-xs text-[#7da8ff] hover:underline cursor-pointer"
                        >
                          {parent.caseNumber}
                        </button>
                      ) : (
                        <span className="text-xs text-zinc-500">{doc.caseId}</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs whitespace-nowrap">
                      {itemOrigin === 'demo' ? (
                        <span className="text-amber-300 font-semibold">DEMO</span>
                      ) : (
                        <span className="text-[#7da8ff] font-semibold">Real</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-zinc-400 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{doc.docRole.replace(/_/g, ' ')} · v{doc.version}</span>
                        {versionMeta && versionMeta.versionCount > 1 && (
                          <span
                            className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                              versionMeta.isLatest
                                ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/35'
                                : 'bg-[#151924] text-zinc-400 border border-white/10'
                            }`}
                          >
                            {versionMeta.isLatest ? 'LATEST' : 'SUPERSEDED'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                      {formatUtcDateDisplay(doc.uploadDate)}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                      {doc.expiryDate ? formatUtcDateDisplay(doc.expiryDate) : 'Missing'}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-zinc-400 whitespace-nowrap">
                      {doc.sha256.slice(0, 12)}…
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setExpandedDocId(isExpanded ? null : doc.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        {isExpanded ? 'Hide' : 'Inspect'}
                      </button>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr key={`${doc.id}-detail`} className="bg-[#090b10]">
                      <td colSpan={8} className="px-5 py-3.5 text-xs text-zinc-300 space-y-2">
                        <div className="font-mono break-all">
                          <strong>Full SHA-256:</strong> {doc.sha256}
                        </div>
                        <div className="flex flex-wrap gap-x-5 gap-y-1 text-zinc-400">
                          <span><strong>MIME:</strong> {doc.mimeType || 'unknown'}</span>
                          <span><strong>Size:</strong> {doc.fileSize ? `${(doc.fileSize / 1024).toFixed(1)} KB` : '—'}</span>
                          <span><strong>Method:</strong> {doc.extractionMethod}</span>
                          {versionMeta && (
                            <span><strong>Version Chain:</strong> {versionMeta.chainLabel} ({versionMeta.isLatest ? 'Latest' : 'Superseded'})</span>
                          )}
                          {doc.extractedLocation && <span><strong>Detected Location:</strong> {doc.extractedLocation}</span>}
                        </div>
                        {doc.extractedExcerpt && (
                          <div className="bg-[#0b0e15] border border-white/10 rounded-lg p-3 whitespace-pre-wrap">
                            <div className="font-semibold text-[#f5f5f2] mb-1">Extracted Excerpt</div>
                            {doc.extractedExcerpt}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-10 text-center text-sm text-zinc-400">
                  No documents match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
