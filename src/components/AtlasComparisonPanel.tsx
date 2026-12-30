import { useState } from 'react';
import { BookmarkPlus, Download, ExternalLink, Loader2, Scale } from 'lucide-react';
import type { User } from 'firebase/auth';
import { INDIAN_STATES, type AtlasComparisonResult, type Organisation } from '../types/aegis';
import { compareStatesViaServer } from '../lib/aegisApi';
import { exportAtlasComparisonReport } from '../lib/reportExport';
import { saveResearchRecord } from '../lib/veritasStore';

import type { ModuleSlug } from '../lib/modules';

interface AtlasComparisonPanelProps {
  organisations?: Organisation[];
  user?: User | null;
  onSavedSnapshot?: () => Promise<void>;
  onOpenModule?: (slug: ModuleSlug) => void;
  onAuditEvent?: (event: {
    category: 'regulatory_update';
    module: string;
    action: string;
    entityRef: string;
    details: string;
  }) => void;
  onRequireAuth?: () => void;
}

export function AtlasComparisonPanel({
  organisations = [],
  user = null,
  onSavedSnapshot,
  onOpenModule,
  onAuditEvent,
  onRequireAuth,
}: AtlasComparisonPanelProps) {
  const defaultOrg = organisations[0];
  const initialPrimary =
    defaultOrg?.state && INDIAN_STATES.includes(defaultOrg.state as (typeof INDIAN_STATES)[number])
      ? defaultOrg.state
      : 'Karnataka';
  const [primaryState, setPrimaryState] = useState(initialPrimary);
  const [targetState, setTargetState] = useState(initialPrimary === 'Maharashtra' ? 'Karnataka' : 'Maharashtra');
  const [industry, setIndustry] = useState(defaultOrg?.industry || 'Commercial Real Estate / Retail');
  const [businessActivity, setBusinessActivity] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<AtlasComparisonResult | null>(null);

  function loadFromOrganisation(orgId: string) {
    const org = organisations.find((o) => o.id === orgId);
    if (!org) return;
    if (org.state && INDIAN_STATES.includes(org.state as (typeof INDIAN_STATES)[number])) {
      setPrimaryState(org.state);
      if (targetState === org.state) {
        setTargetState(org.state === 'Maharashtra' ? 'Karnataka' : 'Maharashtra');
      }
    }
    if (org.industry) setIndustry(org.industry);
  }

  async function handleCompare(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSavedNotice('');
    setResult(null);
    if (primaryState === targetState) {
      setError('Please choose two different Indian states to compare.');
      return;
    }
    setLoading(true);
    try {
      const res = await compareStatesViaServer({
        primaryState,
        targetState,
        industry,
        businessActivity,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'State comparison failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveToSnapshots() {
    if (!result) return;
    if (!user) {
      onRequireAuth?.();
      return;
    }
    setSaving(true);
    setError('');
    setSavedNotice('');
    try {
      const recId = await saveResearchRecord(user, {
        query: `[ATLAS] ${result.primaryState} vs ${result.targetState}: ${result.businessActivity || result.industry}`,
        country: 'India',
        state: `${result.primaryState} -> ${result.targetState}`,
        industry: result.industry,
        summaryMarkdown: result.summaryMarkdown,
        citationUrls: result.citations.map((c) => c.url),
        retrievedAt: result.retrievedAt,
      });
      onAuditEvent?.({
        category: 'regulatory_update',
        module: 'ATLAS',
        action: 'state_comparison_saved',
        entityRef: recId,
        details: `Saved state comparison snapshot: ${result.primaryState} vs ${result.targetState} (${result.industry}).`,
      });
      await onSavedSnapshot?.();
      setSavedNotice('Comparison saved to Firestore research snapshots (visible in REGULUS & VAULT).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save comparison snapshot.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#f5f5f2]">
            ATLAS State-to-State Regulatory Comparison
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Compare obligations across two Indian states, highlight reusable documents, and flag lease/address mismatch watchpoints using grounded web search.
          </p>
        </div>
        {organisations.length > 0 && (
          <select
            aria-label="Load workspace profile"
            defaultValue=""
            onChange={(e) => loadFromOrganisation(e.target.value)}
            className="text-xs bg-[#0b0e15] border border-white/10 rounded-lg px-2.5 py-1.5 text-zinc-300 shrink-0"
          >
            <option value="">Pre-fill from workspace...</option>
            {organisations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name} ({org.state || org.jurisdiction})
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
          {error}
        </div>
      )}
      {savedNotice && (
        <div className="px-3 py-2 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg flex flex-wrap items-center justify-between gap-2">
          <span>{savedNotice}</span>
          {onOpenModule && (
            <div className="flex items-center gap-3 font-medium">
              <button
                type="button"
                onClick={() => onOpenModule('regulus')}
                className="underline cursor-pointer"
              >
                Open REGULUS
              </button>
              <button
                type="button"
                onClick={() => onOpenModule('chronos')}
                className="underline cursor-pointer"
              >
                Track Deadline
              </button>
            </div>
          )}
        </div>
      )}

      <form onSubmit={(e) => void handleCompare(e)} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Primary / Registered State</span>
            <select
              value={primaryState}
              onChange={(e) => setPrimaryState(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Comparison / Expansion State</span>
            <select
              value={targetState}
              onChange={(e) => setTargetState(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Industry</span>
            <input
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
            />
          </label>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={businessActivity}
            onChange={(e) => setBusinessActivity(e.target.value)}
            placeholder="Optional activity detail (e.g., warehouse lease + B2B distribution)"
            className="flex-1 px-3 py-2 text-sm border border-white/10 rounded-lg"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Scale className="w-4 h-4" />}
            {loading ? 'Comparing...' : 'Compare States'}
          </button>
        </div>
      </form>

      {result && (
        <div className="border-t border-white/10 pt-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs font-mono text-zinc-400">
              {result.primaryState} vs {result.targetState} · {result.industry} · Retrieved: {result.retrievedAt}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => exportAtlasComparisonReport(result)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export MD
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveToSnapshots()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                Save Snapshot
              </button>
            </div>
          </div>
          <div className="text-xs text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg p-3">
            {result.disclaimer}
          </div>
          <pre className="whitespace-pre-wrap font-sans text-sm text-zinc-200 leading-relaxed bg-[#090b10] border border-white/10 rounded-lg p-4">
            {result.summaryMarkdown}
          </pre>
          {result.citations.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-zinc-300">Retrieved Source References</div>
              <ul className="space-y-1 text-xs">
                {result.citations.map((c) => (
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
              No external web citations were returned. Verify rules directly against official state portals.
            </div>
          )}
        </div>
      )}
    </section>
  );
}
