import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  Download,
  FileText,
  History,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  extractDocumentViaServer,
  generateScribeDraftViaServer,
  type ScribeDraftResponse,
} from '../lib/aegisApi';
import { INDIAN_STATES, type ExtractedDocumentPayload, type Organisation } from '../types/aegis';
import type { ModuleSlug } from '../lib/modules';

interface SavedDraftEntry {
  id: string;
  draftType: string;
  entityName: string;
  primaryState: string;
  generatedAt: string;
  draftMarkdown: string;
}

const DRAFT_HISTORY_KEY = 'aegis_scribe_draft_history_v1';

interface ScribeViewProps {
  organisations: Organisation[];
  onOpenModule?: (slug: ModuleSlug) => void;
  onDraftCountChange?: (count: number) => void;
}

const DRAFT_TYPES = [
  'GST Additional Place of Business Cover Letter',
  'Commercial Lease Location Clarification Addendum',
  'Expired Statutory Document Renewal Request',
  'Shops & Establishments Registration Application Cover Note',
  'Regulatory Compliance Audit Summary Letter',
];

export function ScribeView({ organisations, onOpenModule, onDraftCountChange }: ScribeViewProps) {
  const [extracting, setExtracting] = useState(false);
  const [extracted, setExtracted] = useState<ExtractedDocumentPayload | null>(null);
  const [extractError, setExtractError] = useState('');

  const [draftType, setDraftType] = useState(DRAFT_TYPES[0]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [entityName, setEntityName] = useState(organisations[0]?.name || '');
  const [primaryState, setPrimaryState] = useState(organisations[0]?.state || 'Karnataka');
  const [additionalContext, setAdditionalContext] = useState('');
  const [generating, setGenerating] = useState(false);
  const [draftResult, setDraftResult] = useState<ScribeDraftResponse | null>(null);
  const [draftError, setDraftError] = useState('');

  const [draftHistory, setDraftHistory] = useState<SavedDraftEntry[]>(() => {
    try {
      const raw = localStorage.getItem(DRAFT_HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedDraftEntry[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_HISTORY_KEY, JSON.stringify(draftHistory.slice(0, 10)));
    } catch {
      // ignore storage errors
    }
    onDraftCountChange?.(Math.min(draftHistory.length, 10));
  }, [draftHistory, onDraftCountChange]);

  function handleOrgSelect(orgId: string) {
    setSelectedOrgId(orgId);
    const org = organisations.find((o) => o.id === orgId);
    if (!org) return;
    setEntityName(org.name);
    if (org.state && INDIAN_STATES.includes(org.state as (typeof INDIAN_STATES)[number])) {
      setPrimaryState(org.state);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setExtractError('');
    setExtracting(true);
    try {
      const payload = await extractDocumentViaServer(file, 'auto');
      setExtracted(payload);
      if (payload.entityName && !entityName) setEntityName(payload.entityName);
      if (payload.detectedLocation) {
        const matchedState = INDIAN_STATES.find(
          (s) => s.toLowerCase() === payload.detectedLocation.toLowerCase()
        );
        if (matchedState) setPrimaryState(matchedState);
      }
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Document extraction failed.');
    } finally {
      setExtracting(false);
      e.target.value = '';
    }
  }

  async function handleGenerateDraft(e: React.FormEvent) {
    e.preventDefault();
    setDraftError('');
    setDraftResult(null);
    setGenerating(true);
    try {
      const extractedSummary = extracted
        ? [
            `Document Type: ${extracted.documentType}`,
            extracted.entityName ? `Entity: ${extracted.entityName}` : '',
            extracted.detectedLocation ? `Location: ${extracted.detectedLocation}` : '',
            extracted.expiryDate ? `Expiry Date: ${extracted.expiryDate}` : '',
            extracted.issueDate ? `Issue Date: ${extracted.issueDate}` : '',
            extracted.summaryExcerpt ? `Excerpt: ${extracted.summaryExcerpt}` : '',
            extracted.missingFields?.length
              ? `Missing Fields: ${extracted.missingFields.join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n')
        : '';

      const res = await generateScribeDraftViaServer({
        draftType,
        entityName,
        primaryState,
        extractedSummary,
        additionalContext,
      });
      setDraftResult(res);
      setDraftHistory((prev) =>
        [
          {
            id: `draft-${Date.now()}`,
            draftType: res.draftType,
            entityName: entityName || 'Unspecified Entity',
            primaryState,
            generatedAt: res.generatedAt,
            draftMarkdown: res.draftMarkdown,
          },
          ...prev,
        ].slice(0, 10)
      );
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : 'Draft generation failed.');
    } finally {
      setGenerating(false);
    }
  }

  function handleGenerateLocalTemplate() {
    setDraftError('');
    const nowIso = new Date().toISOString();
    const safeEntity = entityName.trim() || '[REQUIRED: Legal Entity Name]';
    const safeState = primaryState || '[REQUIRED: State / Jurisdiction]';
    const factsBlock = extracted
      ? [
          `- Source Classification: ${extracted.documentType}`,
          `- Detected Entity: ${extracted.entityName || '[REQUIRED: Verify entity name]'}`,
          `- Detected Location: ${extracted.detectedLocation || '[REQUIRED: Verify premises state]'}`,
          `- Issue Date (UTC): ${extracted.issueDate || '[REQUIRED: Issue date]'}`,
          `- Expiry Date (UTC): ${extracted.expiryDate || '[REQUIRED: Expiry date]'}`,
          extracted.missingFields?.length
            ? `- Missing Source Fields: ${extracted.missingFields.join(', ')}`
            : '',
          extracted.summaryExcerpt ? `\n> ${extracted.summaryExcerpt}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : '- [REQUIRED: Attach or extract source document facts before filing]';

    const templateMarkdown = `# ${draftType}\n\n**Date:** [REQUIRED: Filing date]\n**Jurisdiction:** ${safeState}, India\n**To:** [REQUIRED: Issuing Authority / Department Name & Address]\n**From:** ${safeEntity}\n**Reference / Registration ID:** [REQUIRED: GSTIN / CIN / License Number]\n\n## Subject\n${draftType} — ${safeEntity}\n\n## Verified Source Facts\n${factsBlock}\n\n## Additional Submitted Context\n${additionalContext.trim() || '[REQUIRED: Insert verified factual background only]'}\n\n## Statement & Request\nWe submit the above verified information for review and processing in accordance with applicable requirements in ${safeState}. Please contact the authorized signatory below for any supporting clarifications.\n\n**Authorized Signatory:** [REQUIRED: Full Name & Designation]\n**Signature / Seal:** [REQUIRED]\n\n---\n### Pre-Submission Checklist\n- [ ] Replace every \`[REQUIRED: ...]\` placeholder with verified records\n- [ ] Attach valid, unexpired supporting PDFs/copies\n- [ ] Confirm cross-document consistency in VERITAS before submission`;

    const res: ScribeDraftResponse = {
      draftType: `${draftType} (Local Template)`,
      draftMarkdown: templateMarkdown,
      generatedAt: nowIso,
      disclaimer:
        'Generated locally using a deterministic template (no AI call). Contains only your supplied inputs and explicit [REQUIRED] placeholders.',
    };
    setDraftResult(res);
    setDraftHistory((prev) =>
      [
        {
          id: `draft-local-${Date.now()}`,
          draftType: res.draftType,
          entityName: entityName.trim() || 'Unspecified Entity',
          primaryState: safeState,
          generatedAt: nowIso,
          draftMarkdown: templateMarkdown,
        },
        ...prev,
      ].slice(0, 10)
    );
  }

  function downloadMarkdown(filename: string, content: string) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const checklistItems = [
    { label: 'Legal entity name provided', done: entityName.trim().length >= 2 },
    { label: 'State / jurisdiction selected', done: Boolean(primaryState) },
    { label: 'Source document extracted', done: Boolean(extracted) },
    { label: 'Document expiry date verified', done: Boolean(extracted?.expiryDate) },
    { label: 'Additional factual context added', done: additionalContext.trim().length >= 10 },
  ];

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
          SCRIBE Document Intelligence
        </h1>
        <p className="mt-1 text-sm text-zinc-400 max-w-2xl">
          Upload and classify compliance documents, extract grounded fields verbatim, and prepare traceable application drafts without inventing missing facts. Recent drafts are saved locally in your browser.
        </p>
      </div>

      {/* Step 1: Document Classification & Extraction */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#f5f5f2]">
              1. Upload & Extract Source Document
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Supports PDF, PNG, JPG, TXT, CSV, MD, and JSON (max 10 MB). Uses server-side extraction.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer">
            {extracting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {extracting ? 'Extracting...' : 'Upload Document'}
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.txt,.csv,.md,.json,.log"
              onChange={(e) => void handleFileSelect(e)}
              disabled={extracting}
              className="sr-only"
            />
          </label>
        </div>

        {extractError && (
          <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
            {extractError}
          </div>
        )}

        {extracted && (
          <div className="border-t border-white/10 pt-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <div className="text-zinc-400">Classification</div>
              <div className="font-semibold text-[#f5f5f2] mt-0.5">{extracted.documentType}</div>
              <div className="font-mono text-zinc-400 mt-0.5">Method: {extracted.extractionMethod}</div>
            </div>
            <div>
              <div className="text-zinc-400">Entity / Location</div>
              <div className="font-medium text-[#f5f5f2] mt-0.5">{extracted.entityName || 'Not detected'}</div>
              <div className="text-zinc-400 mt-0.5">{extracted.detectedLocation || 'Location not detected'}</div>
            </div>
            <div>
              <div className="text-zinc-400">Dates (UTC ISO)</div>
              <div className="font-mono text-[#f5f5f2] mt-0.5">
                Issue: {extracted.issueDate || 'Missing'} · Expiry: {extracted.expiryDate || 'Missing'}
              </div>
              {extracted.missingFields && extracted.missingFields.length > 0 && (
                <div className="text-amber-300 mt-0.5">
                  Missing: {extracted.missingFields.join(', ')}
                </div>
              )}
            </div>
            {extracted.summaryExcerpt && (
              <div className="md:col-span-3 bg-[#090b10] border border-white/10 rounded-lg p-3 text-zinc-300">
                <div className="flex items-center gap-1.5 font-medium text-[#f5f5f2] mb-1">
                  <FileText className="w-3.5 h-3.5" />
                  Extracted Source Excerpt
                </div>
                {extracted.summaryExcerpt}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Step 2: Generate Traceable Draft */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#f5f5f2]">
              2. Prepare Traceable Application Draft
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Missing legal numbers, addresses, or dates are marked with <span className="font-mono">[REQUIRED: ...]</span> placeholders instead of guessed values.
            </p>
          </div>
          {organisations.length > 0 && (
            <select
              aria-label="Pre-fill entity from workspace"
              value={selectedOrgId}
              onChange={(e) => handleOrgSelect(e.target.value)}
              className="text-xs bg-[#0b0e15] border border-white/10 rounded-lg px-2.5 py-1.5 text-zinc-300"
            >
              <option value="">Load workspace entity…</option>
              {organisations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.state || o.jurisdiction})
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Required-field validation checklist */}
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 bg-[#090b10] border border-white/10 rounded-lg px-3.5 py-2.5 text-xs">
          {checklistItems.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              {item.done ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              ) : (
                <CircleDashed className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              )}
              <span className={item.done ? 'text-[#f5f5f2]' : 'text-zinc-400'}>
                {item.label}
              </span>
            </span>
          ))}
        </div>

        <form onSubmit={(e) => void handleGenerateDraft(e)} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Draft Template</span>
              <select
                value={draftType}
                onChange={(e) => setDraftType(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              >
                {DRAFT_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Entity Name</span>
              <input
                type="text"
                value={entityName}
                onChange={(e) => setEntityName(e.target.value)}
                placeholder="e.g., Horizon Meridian Pvt Ltd"
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>State / Jurisdiction</span>
              <select
                value={primaryState}
                onChange={(e) => setPrimaryState(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              >
                {INDIAN_STATES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Additional Factual Context (optional)</span>
            <textarea
              rows={3}
              value={additionalContext}
              onChange={(e) => setAdditionalContext(e.target.value)}
              placeholder="List only verified facts (lease start date, branch purpose, authorized signatory title)."
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
            />
          </label>

          {draftError && (
            <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
              {draftError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={generating}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {generating ? 'Drafting...' : 'Generate Grounded Draft'}
            </button>
            <button
              type="button"
              onClick={handleGenerateLocalTemplate}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              Build Local Template (No AI)
            </button>
            {onOpenModule && (
              <button
                type="button"
                onClick={() => onOpenModule('veritas')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#7da8ff] hover:underline cursor-pointer"
              >
                Open VERITAS to verify source conflicts
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </form>

        {draftResult && (
          <div className="border-t border-white/10 pt-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-zinc-400">
              <span className="font-mono">Generated: {draftResult.generatedAt}</span>
              <button
                type="button"
                onClick={() =>
                  downloadMarkdown(
                    `scribe-draft-${new Date().toISOString().slice(0, 10)}.md`,
                    draftResult.draftMarkdown
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#7da8ff] bg-[#1d4fd6]/15 hover:bg-[#1d4fd6]/30 rounded-md cursor-pointer self-start"
              >
                <Download className="w-3.5 h-3.5" />
                Download Draft (.md)
              </button>
            </div>
            <div className="text-xs text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg p-3">
              {draftResult.disclaimer}
            </div>
            <pre className="whitespace-pre-wrap font-sans text-sm text-zinc-200 leading-relaxed bg-[#090b10] border border-white/10 rounded-lg p-4">
              {draftResult.draftMarkdown}
            </pre>
          </div>
        )}
      </section>

      {/* Local Draft History */}
      {draftHistory.length > 0 && (
        <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-zinc-400" />
              <h2 className="text-sm font-semibold text-[#f5f5f2]">
                Recent Drafts (Browser-Local History)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setDraftHistory([])}
              className="text-xs text-zinc-400 hover:text-red-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          </div>
          <div className="divide-y divide-white/[0.09] text-xs">
            {draftHistory.map((d) => (
              <div key={d.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[#f5f5f2]">{d.draftType}</div>
                  <div className="text-zinc-400 font-mono">
                    {d.entityName} · {d.primaryState} · {d.generatedAt.slice(0, 16).replace('T', ' ')} UTC
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDraftResult({
                        draftType: d.draftType,
                        draftMarkdown: d.draftMarkdown,
                        generatedAt: d.generatedAt,
                        disclaimer: 'Loaded from browser-local draft history. Verify placeholders before filing.',
                      })
                    }
                    className="text-[#7da8ff] font-medium hover:underline cursor-pointer"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadMarkdown(`scribe-${d.id}.md`, d.draftMarkdown)
                    }
                    className="text-zinc-400 hover:text-white cursor-pointer"
                  >
                    .md
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete draft ${d.draftType}`}
                    onClick={() =>
                      setDraftHistory((prev) => prev.filter((item) => item.id !== d.id))
                    }
                    className="text-zinc-500 hover:text-red-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
