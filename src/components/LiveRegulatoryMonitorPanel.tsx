import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarPlus,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitCompare,
  Loader2,
  PauseCircle,
  Radar,
  Save,
  Search,
  XCircle,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  INDIAN_STATES,
  type Organisation,
  type RegulatoryChangeRecord,
  type VerificationStatus,
} from '../types/aegis';
import {
  AegisApiError,
  fetchRegulusMonitorStatus,
  runRegulatoryMonitorViaServer,
  type MonitoredUpdateCandidate,
  type RegulusMonitorStatusSnapshot,
} from '../lib/aegisApi';
import {
  compareRegulatoryUpdates,
  findClosestPreviousUpdate,
  type ComparableRegulatoryItem,
} from '../lib/regulatoryDiff';
import { matchAffectedOrganisations } from '../lib/notifications';
import { sanitizeHttpUrl } from '../lib/urlSafety';
import { formatTimestamp } from '../lib/veritasStore';
import { ExplainableAiCard } from './ExplainableAiCard';

interface LiveRegulatoryMonitorPanelProps {
  user: User | null;
  organisations: Organisation[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  onSaveUpdate: (candidate: MonitoredUpdateCandidate, affectedOrgIds: string[]) => Promise<void>;
  onVerifyUpdate: (updateId: string, status: VerificationStatus) => Promise<void>;
  onScheduleDeadline?: (upd: RegulatoryChangeRecord) => Promise<void>;
  onRequireAuth: () => void;
}

const LAST_SCAN_KEY = 'aegis_regulus_last_scan_v1';

interface StoredLastScan {
  retrievedAt: string;
  scopeLabel: string;
  updateCount: number;
}

function readStoredLastScan(): StoredLastScan | null {
  try {
    const raw = localStorage.getItem(LAST_SCAN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredLastScan;
    if (parsed && typeof parsed.retrievedAt === 'string') return parsed;
  } catch {
    // ignore storage errors
  }
  return null;
}

const REGULUS_QUOTA_MESSAGE =
  'REGULUS AI monitoring is temporarily unavailable because the configured AI service quota has been exceeded. Previously verified regulatory records remain accessible.';

function formatUtcShort(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

function formatFailureReason(reason?: RegulusMonitorStatusSnapshot['failureReason']): string {
  switch (reason) {
    case 'search_grounding_quota':
      return 'Google Search grounding quota restricted';
    case 'billing_or_plan_quota':
      return 'Billing or plan quota exhausted';
    case 'daily_quota_exhausted':
      return 'Daily quota limit reached';
    case 'temporary_rate_limit':
      return 'Temporary rate limit';
    default:
      return 'Quota paused';
  }
}

export function LiveRegulatoryMonitorPanel({
  user,
  organisations,
  regulatoryUpdates,
  onSaveUpdate,
  onVerifyUpdate,
  onScheduleDeadline,
  onRequireAuth,
}: LiveRegulatoryMonitorPanelProps) {
  const defaultState = organisations[0]?.state || 'Karnataka';
  const defaultIndustry = organisations[0]?.industry || 'General Commercial';

  const [selectedState, setSelectedState] = useState<string>(defaultState);
  const [industry, setIndustry] = useState<string>(defaultIndustry);
  const [focusTopic, setFocusTopic] = useState('');
  const [scanning, setScanning] = useState(false);
  const [probing, setProbing] = useState(false);
  const [scanNotes, setScanNotes] = useState('');
  const [scanError, setScanError] = useState('');
  const [candidates, setCandidates] = useState<MonitoredUpdateCandidate[]>([]);
  const [lastResultCached, setLastResultCached] = useState<{
    cached: boolean;
    retrievedAt: string;
    cacheAgeSeconds: number;
  } | null>(null);
  const [savingIdx, setSavingIdx] = useState<number | null>(null);
  const [savedKeys, setSavedKeys] = useState<Set<string>>(new Set());
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [schedulingId, setSchedulingId] = useState<string | null>(null);
  const [scheduleFeedback, setScheduleFeedback] = useState<{
    id: string;
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  // History filter & interactive comparison state
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | VerificationStatus>('all');
  const [historyAuthorityFilter, setHistoryAuthorityFilter] = useState<string>('all');
  const [comparedKey, setComparedKey] = useState<string | null>(null);
  const [comparedItem, setComparedItem] = useState<ComparableRegulatoryItem | null>(null);
  const [baselineId, setBaselineId] = useState<string>('auto');

  const [monitorStatus, setMonitorStatus] = useState<RegulusMonitorStatusSnapshot | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [storedLastScan, setStoredLastScan] = useState<StoredLastScan | null>(() => readStoredLastScan());

  // Lightweight status fetch once on mount — ZERO AI API calls triggered on render.
  useEffect(() => {
    let active = true;
    void fetchRegulusMonitorStatus()
      .then((snap) => {
        if (!active) return;
        setMonitorStatus(snap);
        setCooldownSec(snap.cooldownRemainingSeconds || 0);
        if ((snap.status === 'quota_paused' || snap.aiAnalysisStatus === 'quota_paused') && snap.lastErrorMessage) {
          setScanError(snap.lastErrorMessage);
        }
      })
      .catch(() => {
        // Status endpoint is advisory; keep UI usable.
      });
    return () => {
      active = false;
    };
  }, []);

  // Only tick down known temporary cooldowns — NEVER fabricate a countdown for hard quota locks.
  useEffect(() => {
    if (cooldownSec <= 0 || monitorStatus?.requiresManualProbe) return;
    const timer = setInterval(() => {
      setCooldownSec((prev) => {
        if (prev <= 1) {
          setMonitorStatus((cur) =>
            cur && !cur.requiresManualProbe && cur.status === 'quota_paused'
              ? { ...cur, status: 'idle', cooldownRemainingSeconds: 0, standardCircuitState: 'closed' }
              : cur
          );
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec, monitorStatus?.requiresManualProbe]);

  const effectiveLastSuccessAt =
    monitorStatus?.lastSuccessfulSourceScanAt ||
    monitorStatus?.lastSuccessfulScanAt ||
    storedLastScan?.retrievedAt ||
    null;
  const aiPausedByQuota =
    monitorStatus?.aiAnalysisStatus === 'quota_paused' || monitorStatus?.standardCircuitState === 'open';
  const groundingPausedByQuota =
    monitorStatus?.searchGroundingStatus === 'quota_paused' || monitorStatus?.searchCircuitState === 'open';
  const hasHardPause = Boolean(monitorStatus?.hardPaused || monitorStatus?.requiresManualProbe);
  const nextRetryKnown = Boolean(monitorStatus?.nextEligibleRetryAt);

  async function handleRunScan(e: React.FormEvent) {
    e.preventDefault();
    if (scanning) return;
    setScanError('');
    setScanNotes('');
    setScanning(true);
    try {
      const statesToCheck = selectedState === 'Central' ? ['Central'] : [selectedState, 'Central'];
      const res = await runRegulatoryMonitorViaServer({
        country: 'India',
        states: statesToCheck,
        industries: industry.trim() ? [industry.trim()] : ['General Commercial'],
        focusTopic: focusTopic.trim() || undefined,
      });
      setCandidates(res.updates);
      setLastResultCached({
        cached: Boolean(res.cached),
        retrievedAt: res.retrievedAt,
        cacheAgeSeconds: res.cacheAgeSeconds ?? 0,
      });
      if (res.monitorStatus) {
        setMonitorStatus(res.monitorStatus);
        setCooldownSec(res.monitorStatus.cooldownRemainingSeconds || 0);
        if (res.monitorStatus.aiAnalysisStatus === 'quota_paused') {
          setScanError(REGULUS_QUOTA_MESSAGE);
        }
      }
      if (!res.cached && res.updates.length > 0) {
        const saved: StoredLastScan = {
          retrievedAt: res.retrievedAt,
          scopeLabel: `${selectedState} · ${industry.trim() || 'General Commercial'}`,
          updateCount: res.updates.length,
        };
        setStoredLastScan(saved);
        try {
          localStorage.setItem(LAST_SCAN_KEY, JSON.stringify(saved));
        } catch {
          // ignore storage errors
        }
      }
      setScanNotes(
        res.scanNotes ||
          (res.updates.length === 0
            ? 'No new verified regulatory updates returned for this scope.'
            : res.cached
              ? `Serving ${res.updates.length} cached update(s) from ${formatUtcShort(res.retrievedAt)} — not newly fetched.`
              : `Retrieved ${res.updates.length} update(s) from official regulatory feeds.`)
      );
    } catch (err) {
      if (err instanceof AegisApiError && err.status === 429) {
        const wait = err.retryAfterSeconds ?? 0;
        setCooldownSec(wait);
        setScanError(REGULUS_QUOTA_MESSAGE);
      } else {
        setScanError(err instanceof Error ? err.message : 'Regulatory monitoring scan failed.');
      }
      void fetchRegulusMonitorStatus()
        .then((snap) => setMonitorStatus(snap))
        .catch(() => {});
    } finally {
      setScanning(false);
    }
  }

  async function handleManualProbe(scope: 'standard' | 'google_search') {
    if (probing) return;
    setProbing(true);
    setScanError('');
    try {
      const res = await fetch('/api/regulus/monitor/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      });
      const data = await res.json();
      if (data.monitorStatus) {
        setMonitorStatus(data.monitorStatus as RegulusMonitorStatusSnapshot);
        setCooldownSec(data.monitorStatus.cooldownRemainingSeconds || 0);
      }
      if (res.ok && data.restored) {
        const processed = data.queueResult?.processed ?? 0;
        setScanNotes(
          processed > 0
            ? `Quota check succeeded for ${scope}. Processed ${processed} queued regulatory item(s).`
            : `Quota check succeeded for ${scope}. Service is available.`
        );
      } else {
        setScanError(data.error || REGULUS_QUOTA_MESSAGE);
      }
    } catch {
      setScanError(REGULUS_QUOTA_MESSAGE);
    } finally {
      setProbing(false);
    }
  }

  async function handleSaveCandidate(candidate: MonitoredUpdateCandidate, idx: number) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSavingIdx(idx);
    setScanError('');
    try {
      const affectedIds = matchAffectedOrganisations(candidate, organisations);
      await onSaveUpdate(candidate, affectedIds);
      setSavedKeys((prev) =>
        new Set(prev).add(`${candidate.title}-${candidate.publicationDate}`.toLowerCase())
      );
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to save regulatory update.');
    } finally {
      setSavingIdx(null);
    }
  }

  async function handleVerify(updateId: string, status: VerificationStatus) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setVerifyingId(updateId);
    setScanError('');
    try {
      await onVerifyUpdate(updateId, status);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to update verification status.');
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleScheduleReview(upd: RegulatoryChangeRecord) {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!onScheduleDeadline) return;
    setSchedulingId(upd.id);
    setScheduleFeedback(null);
    try {
      await onScheduleDeadline(upd);
      setScheduleFeedback({
        id: upd.id,
        kind: 'success',
        message: 'Review deadline added to CHRONOS (suggested).',
      });
    } catch (err) {
      setScheduleFeedback({
        id: upd.id,
        kind: 'error',
        message: err instanceof Error ? err.message : 'Could not schedule review deadline.',
      });
    } finally {
      setSchedulingId(null);
    }
  }

  function toggleCompare(key: string, item: ComparableRegulatoryItem) {
    if (comparedKey === key) {
      setComparedKey(null);
      setComparedItem(null);
      setBaselineId('auto');
      return;
    }
    setComparedKey(key);
    setComparedItem(item);
    setBaselineId('auto');
  }

  const availableAuthorities = Array.from(
    new Set(regulatoryUpdates.map((u) => u.authority).filter(Boolean))
  ).sort();

  const filteredHistory = regulatoryUpdates.filter((upd) => {
    if (historyStatusFilter !== 'all' && upd.humanVerificationStatus !== historyStatusFilter) {
      return false;
    }
    if (historyAuthorityFilter !== 'all' && upd.authority !== historyAuthorityFilter) {
      return false;
    }
    const q = historyQuery.trim().toLowerCase();
    if (q) {
      const hay = `${upd.title} ${upd.authority} ${upd.jurisdiction} ${upd.summary} ${upd.changeType}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  function renderComparisonPanel(current: ComparableRegulatoryItem) {
    const selectableBaselines = regulatoryUpdates.filter((u) => !current.id || u.id !== current.id);
    const chosenPrevious =
      baselineId === 'auto'
        ? findClosestPreviousUpdate(current, regulatoryUpdates)
        : selectableBaselines.find((u) => u.id === baselineId) || null;
    const diff = compareRegulatoryUpdates(chosenPrevious, current);

    return (
      <div className="bg-[#090b10] border border-white/10 rounded-lg p-3.5 space-y-3 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[#f5f5f2]">
            <GitCompare className="w-4 h-4 text-[#7da8ff] shrink-0" />
            <span>Previous vs Current Comparison</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] text-zinc-400 flex items-center gap-1.5">
              <span>Baseline:</span>
              <select
                value={baselineId}
                onChange={(e) => setBaselineId(e.target.value)}
                aria-label="Select baseline regulatory update"
                className="px-2 py-1 text-[11px] bg-[#0b0e15] border border-white/10 rounded-md max-w-[240px]"
              >
                <option value="auto">Auto-match closest prior record</option>
                {selectableBaselines.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.authority} · {u.publicationDate} · {u.title.slice(0, 38)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                setComparedKey(null);
                setComparedItem(null);
              }}
              className="text-[11px] text-zinc-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>

        <p className="text-[11px] text-zinc-400">{diff.note}</p>

        {diff.hasPrevious && (
          <>
            <div className="overflow-x-auto border border-white/10 rounded-md bg-[#0b0e15]">
              <table className="w-full text-left border-collapse text-[11px] min-w-[560px]">
                <thead>
                  <tr className="border-b border-white/10 bg-[#090b10] text-zinc-400 font-medium">
                    <th className="px-3 py-2 w-32">Field</th>
                    <th className="px-3 py-2">Previous ({diff.previousDate})</th>
                    <th className="px-3 py-2">Current ({diff.currentDate})</th>
                    <th className="px-3 py-2 w-20 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.08]">
                  {diff.fieldDiffs.map((row) => (
                    <tr key={row.field} className={row.changed ? 'bg-amber-500/[0.08]' : ''}>
                      <td className="px-3 py-2 font-medium text-zinc-300 align-top">{row.field}</td>
                      <td className="px-3 py-2 text-zinc-400 align-top">{row.previous || '—'}</td>
                      <td className="px-3 py-2 text-[#f5f5f2] align-top">{row.current || '—'}</td>
                      <td className="px-3 py-2 text-right font-mono align-top whitespace-nowrap">
                        {row.changed ? (
                          <span className="text-amber-300 font-semibold">Changed</span>
                        ) : (
                          <span className="text-zinc-500">Same</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {diff.tokens.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-zinc-300">
                  Summary Word-Level Diff
                </div>
                <div className="bg-[#0b0e15] border border-white/10 rounded-md p-2.5 leading-relaxed flex flex-wrap gap-x-1 gap-y-1 text-[11px]">
                  {diff.tokens.map((tok, i) => (
                    <span
                      key={`${tok.kind}-${i}`}
                      className={
                        tok.kind === 'added'
                          ? 'bg-emerald-500/12 text-emerald-200 px-1 rounded font-medium'
                          : tok.kind === 'removed'
                            ? 'bg-red-500/12 text-red-300 line-through px-1 rounded'
                            : 'text-zinc-300'
                      }
                    >
                      {tok.text}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {(diff.evidenceAdded.length > 0 || diff.evidenceRemoved.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                <div className="bg-[#0b0e15] border border-white/10 rounded-md p-2.5 space-y-1">
                  <div className="font-semibold text-emerald-200">
                    Added Evidence Lines ({diff.evidenceAdded.length})
                  </div>
                  {diff.evidenceAdded.length > 0 ? (
                    <ul className="space-y-0.5 text-zinc-300">
                      {diff.evidenceAdded.map((ev, i) => (
                        <li key={i}>+ {ev}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-zinc-500">None added.</p>
                  )}
                </div>
                <div className="bg-[#0b0e15] border border-white/10 rounded-md p-2.5 space-y-1">
                  <div className="font-semibold text-red-300">
                    Removed Evidence Lines ({diff.evidenceRemoved.length})
                  </div>
                  {diff.evidenceRemoved.length > 0 ? (
                    <ul className="space-y-0.5 text-zinc-300">
                      {diff.evidenceRemoved.map((ev, i) => (
                        <li key={i}>− {ev}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-zinc-500">None removed.</p>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        <div className="text-[11px] text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-md px-2.5 py-1.5">
          Deterministic field comparison only — confirm binding legal text directly on the official regulator gazette or portal.
        </div>
      </div>
    );
  }

  const statusBadge = scanning
    ? {
        label: 'Checking official sources',
        classes: 'bg-[#1d4fd6]/15 text-[#a9c6ff] border-[#60a5fa]/35',
        icon: <Loader2 className="w-3 h-3 animate-spin" />,
      }
    : aiPausedByQuota && monitorStatus?.sourceStatus === 'ok'
      ? {
          label: 'Sources active · AI paused',
          classes: 'bg-amber-500/12 text-amber-200 border-amber-500/35',
          icon: <PauseCircle className="w-3 h-3" />,
        }
      : aiPausedByQuota
        ? {
            label: hasHardPause ? 'AI quota paused (manual check)' : cooldownSec > 0 ? `AI paused (${cooldownSec}s)` : 'AI quota paused',
            classes: 'bg-amber-500/12 text-amber-200 border-amber-500/35',
            icon: <PauseCircle className="w-3 h-3" />,
          }
        : lastResultCached?.cached
          ? {
              label: 'Cached snapshot',
              classes: 'bg-[#151924] text-zinc-300 border-white/20',
              icon: <Clock className="w-3 h-3" />,
            }
          : monitorStatus?.status === 'ok'
            ? {
                label: 'Official feeds synced',
                classes: 'bg-emerald-500/12 text-emerald-200 border-emerald-500/35',
                icon: <CheckCircle2 className="w-3 h-3" />,
              }
            : {
                label: 'Ready (on-demand)',
                classes: 'bg-[#090b10] text-zinc-300 border-white/10',
                icon: <Radar className="w-3 h-3" />,
              };

  return (
    <div className="space-y-6">
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <Radar className="w-5 h-5 text-[#7da8ff] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-[#f5f5f2]">
                Live Regulatory Change Monitor
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Decoupled monitoring retrieves official Indian regulator feeds (RBI, SEBI, PIB) independently of Google Search grounding quota, skips unchanged items, and applies Gemini only to new changes.
              </p>
            </div>
          </div>
          <span className={`inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1 rounded-md border whitespace-nowrap self-start ${statusBadge.classes}`}>
            {statusBadge.icon}
            {statusBadge.label}
          </span>
        </div>

        {/* Independent Source Retrieval vs AI Analysis vs Search Grounding Health Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-[11px] font-mono bg-[#090b10] border border-white/10 rounded-lg px-3 py-2 text-zinc-400">
          <div>
            <span className="text-zinc-500 block">Official sources (RBI/SEBI/PIB)</span>
            <span className={`font-semibold ${monitorStatus?.sourceStatus === 'ok' ? 'text-emerald-300' : monitorStatus?.sourceStatus === 'error' ? 'text-red-300' : 'text-zinc-200'}`}>
              {monitorStatus?.sourceStatus === 'ok'
                ? 'Available'
                : monitorStatus?.sourceStatus === 'partial'
                  ? 'Partial'
                  : monitorStatus?.sourceStatus === 'error'
                    ? 'Unreachable'
                    : 'Ready'}
            </span>
          </div>
          <div>
            <span className="text-zinc-500 block">AI change analysis</span>
            <span className={`font-semibold ${aiPausedByQuota ? 'text-amber-300' : 'text-zinc-200'}`}>
              {aiPausedByQuota
                ? 'Paused (quota)'
                : monitorStatus?.aiAnalysisStatus === 'not_configured'
                  ? 'Not configured'
                  : 'Available'}
            </span>
          </div>
          <div>
            <span className="text-zinc-500 block">Google Search grounding</span>
            <span className={`font-semibold ${groundingPausedByQuota ? 'text-amber-300' : 'text-zinc-200'}`}>
              {groundingPausedByQuota ? 'Hard-paused (quota)' : 'Available'}
            </span>
          </div>
          <div>
            <span className="text-zinc-500 block">Last successful scan</span>
            <span className="text-zinc-200 font-semibold">{formatUtcShort(effectiveLastSuccessAt)}</span>
          </div>
        </div>

        <form onSubmit={(e) => void handleRunScan(e)} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">Jurisdiction / State</label>
            <select
              value={selectedState}
              onChange={(e) => setSelectedState(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              <option value="Central">Central (Pan-India)</option>
              {INDIAN_STATES.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">Industry Focus</label>
            <input
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="e.g., Banking, FinTech, SaaS"
              className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">Specific Topic (optional)</label>
            <input
              type="text"
              value={focusTopic}
              onChange={(e) => setFocusTopic(e.target.value)}
              placeholder="e.g., KYC, NBFC, circular"
              className="w-full px-3 py-2 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={scanning}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}
            {scanning ? 'Checking Feeds...' : 'Check Official Sources'}
          </button>
        </form>

        {(scanError || aiPausedByQuota || groundingPausedByQuota) && (
          <div className="px-3 py-2.5 text-xs text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
              <div className="space-y-1">
                <p>{scanError || REGULUS_QUOTA_MESSAGE}</p>
                <p className="text-[11px] text-amber-200">
                  Reason: <strong>{formatFailureReason(monitorStatus?.failureReason)}</strong>.{' '}
                  {nextRetryKnown && monitorStatus?.nextEligibleRetryAt
                    ? `Next eligible retry: ${formatUtcShort(monitorStatus.nextEligibleRetryAt)}.`
                    : 'Next eligible retry time is not specified by the provider — automatic retries are stopped to prevent loops.'}
                  {(monitorStatus?.queuedJobCount ?? 0) > 0
                    ? ` ${monitorStatus?.queuedJobCount} item(s) queued safely for analysis once quota is restored.`
                    : ''}
                </p>
              </div>
            </div>
            {(aiPausedByQuota || groundingPausedByQuota) && (
              <div className="pl-6 flex flex-wrap gap-2">
                {aiPausedByQuota && (
                  <button
                    type="button"
                    disabled={probing}
                    onClick={() => void handleManualProbe('standard')}
                    className="px-2.5 py-1 text-[11px] font-medium bg-[#0b0e15] border border-amber-300 text-amber-100 hover:bg-amber-500/25 rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    {probing ? 'Checking...' : 'Check AI Analysis Quota'}
                  </button>
                )}
                {groundingPausedByQuota && (
                  <button
                    type="button"
                    disabled={probing}
                    onClick={() => void handleManualProbe('google_search')}
                    className="px-2.5 py-1 text-[11px] font-medium bg-[#0b0e15] border border-amber-300 text-amber-100 hover:bg-amber-500/25 rounded-md disabled:opacity-50 cursor-pointer"
                  >
                    {probing ? 'Checking...' : 'Check Search Grounding Quota'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {lastResultCached?.cached && (
          <div className="px-3 py-2 text-xs text-zinc-300 bg-[#151924] border border-white/20 rounded-lg flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
            <span>
              <strong>Cached Snapshot:</strong> Retrieved {formatUtcShort(lastResultCached.retrievedAt)} ({lastResultCached.cacheAgeSeconds}s ago). Reused to avoid redundant requests.
            </span>
          </div>
        )}

        {scanNotes && (
          <div className="px-3 py-2 text-xs text-zinc-300 bg-[#090b10] border border-white/10 rounded-lg">
            {scanNotes}
          </div>
        )}

        {candidates.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-white/10">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
              {lastResultCached?.cached ? 'Cached Scan Results' : 'Latest Monitor Results'} ({candidates.length})
            </h3>
            {candidates.map((cand, idx) => {
              const affectedIds = matchAffectedOrganisations(cand, organisations);
              const affectedNames = organisations
                .filter((o) => affectedIds.includes(o.id))
                .map((o) => o.name);
              const safeUrl = sanitizeHttpUrl(cand.sourceUrl);
              const key = `${cand.title}-${cand.publicationDate}`.toLowerCase();
              const alreadySaved =
                savedKeys.has(key) ||
                regulatoryUpdates.some(
                  (u) => `${u.title}-${u.publicationDate}`.toLowerCase() === key
                );

              return (
                <div key={idx} className="border border-white/10 rounded-xl p-4 space-y-3 bg-[#0b0e15]">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#f5f5f2]">{cand.title}</span>
                        <span className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-[#1d4fd6]/15 text-[#a9c6ff] border border-[#60a5fa]/35">
                          {cand.changeType.replace(/_/g, ' ')}
                        </span>
                        {cand.aiAnalysisStatus === 'pending_quota' && (
                          <span className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-amber-500/12 text-amber-200 border border-amber-500/35">
                            Official source · AI pending
                          </span>
                        )}
                        {cand.aiAnalysisStatus === 'skipped_unchanged' && (
                          <span className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-[#151924] text-zinc-400 border border-white/10">
                            Unchanged v{cand.version ?? 1}
                          </span>
                        )}
                        {cand.aiAnalysisStatus === 'analyzed' && (
                          <span className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-emerald-500/12 text-emerald-200 border border-emerald-500/35">
                            AI analyzed v{cand.version ?? 1}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-zinc-400">
                        {cand.authority} · {cand.jurisdiction} · Published: <span className="font-mono text-zinc-300">{cand.publicationDate}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleCompare(`cand-${idx}`, cand)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <GitCompare className="w-3.5 h-3.5" />
                        Compare
                      </button>
                      <button
                        type="button"
                        disabled={savingIdx === idx || alreadySaved}
                        onClick={() => void handleSaveCandidate(cand, idx)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {savingIdx === idx ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        {alreadySaved ? 'Saved to History' : 'Save & Alert'}
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-zinc-300 leading-relaxed">{cand.summary}</p>

                  {affectedNames.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-amber-200 bg-amber-500/12 border border-amber-500/35 rounded-lg px-2.5 py-1.5">
                      <Building2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="font-medium">Potentially affected orgs:</span>
                      <span>{affectedNames.join(', ')}</span>
                    </div>
                  )}

                  {comparedKey === `cand-${idx}` && comparedItem && renderComparisonPanel(comparedItem)}

                  <ExplainableAiCard
                    compact
                    finding={{
                      explanation: cand.explanation,
                      supportingEvidence: cand.supportingEvidence,
                      sourceReferences: safeUrl
                        ? [{ label: cand.authority || 'Official Source', url: safeUrl, date: cand.publicationDate }]
                        : [],
                      confidence: cand.confidence,
                      sourceTypeLabel:
                        cand.aiAnalysisStatus === 'pending_quota'
                          ? 'Official RSS Feed'
                          : lastResultCached?.cached
                            ? 'Cached Feed Snapshot'
                            : 'Official Feed + AI',
                      uncertaintyNote:
                        lastResultCached?.cached
                          ? 'Cached result. Not newly verified live; verify on the official portal before acting.'
                          : 'Retrieved via monitored official regulatory feeds. Verify official gazette/portal before policy changes.',
                      limitations: [
                        'Automated monitoring summarizes published feed entries and does not constitute legal advice.',
                        ...(cand.aiAnalysisStatus === 'pending_quota'
                          ? ['AI change impact analysis is pending quota restoration; showing raw official source text.']
                          : []),
                        ...(!safeUrl
                          ? ['No verified HTTPS source URL was attached to this entry.']
                          : []),
                      ],
                      humanVerificationStatus: 'pending_human_review',
                      retrievedAt: cand.retrievedAt,
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Persisted Regulatory Change History */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#f5f5f2]">Regulatory Change History</h3>
          <span className="text-xs font-mono text-zinc-400 tabular-nums">
            Showing {filteredHistory.length} of {regulatoryUpdates.length} saved record{regulatoryUpdates.length === 1 ? '' : 's'}
          </span>
        </div>

        {regulatoryUpdates.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
            <div className="relative md:col-span-2">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Filter history by title, authority, jurisdiction, or summary..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
              />
            </div>
            <select
              value={historyStatusFilter}
              onChange={(e) => setHistoryStatusFilter(e.target.value as 'all' | VerificationStatus)}
              aria-label="Filter by verification status"
              className="px-2.5 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              <option value="all">All Verification States</option>
              <option value="pending_human_review">Pending Human Review</option>
              <option value="verified">Verified</option>
              <option value="dismissed">Dismissed</option>
            </select>
            <select
              value={historyAuthorityFilter}
              onChange={(e) => setHistoryAuthorityFilter(e.target.value)}
              aria-label="Filter by regulator authority"
              className="px-2.5 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg"
            >
              <option value="all">All Authorities</option>
              {availableAuthorities.map((auth) => (
                <option key={auth} value={auth}>
                  {auth}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="space-y-3">
          {filteredHistory.map((upd) => {
            const safeUrl = sanitizeHttpUrl(upd.sourceUrl);
            const matchedOrgs = organisations
              .filter((o) => upd.affectedOrgIds.includes(o.id))
              .map((o) => o.name);
            const isComparing = comparedKey === `upd-${upd.id}`;

            return (
              <div key={upd.id} className="bg-[#0b0e15] border border-white/10 rounded-xl p-4 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#f5f5f2]">{upd.title}</span>
                      <span className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-[#151924] text-zinc-300">
                        {upd.changeType.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      {upd.authority} · {upd.jurisdiction} · Published: <span className="font-mono">{upd.publicationDate}</span> · Saved: {formatTimestamp(upd.createdAt)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-[#7da8ff] bg-[#1d4fd6]/15 border border-[#60a5fa]/35 hover:bg-[#1d4fd6]/30 rounded-lg"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Source
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleCompare(`upd-${upd.id}`, upd)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border cursor-pointer ${
                        isComparing
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-[#0b0e15] text-zinc-300 border-white/10 hover:bg-white/[0.04]'
                      }`}
                    >
                      <GitCompare className="w-3 h-3" />
                      Compare
                    </button>
                    {onScheduleDeadline && (
                      <button
                        type="button"
                        disabled={schedulingId === upd.id}
                        onClick={() => void handleScheduleReview(upd)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] disabled:opacity-50 rounded-lg cursor-pointer"
                      >
                        {schedulingId === upd.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <CalendarPlus className="w-3 h-3" />
                        )}
                        Schedule Review
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={verifyingId === upd.id || upd.humanVerificationStatus === 'verified'}
                      onClick={() => void handleVerify(upd.id, 'verified')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 hover:bg-emerald-500/25 disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Verify
                    </button>
                    <button
                      type="button"
                      disabled={verifyingId === upd.id || upd.humanVerificationStatus === 'dismissed'}
                      onClick={() => void handleVerify(upd.id, 'dismissed')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-zinc-300 bg-[#151924] border border-white/10 hover:bg-white/[0.12] disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      <XCircle className="w-3 h-3" />
                      Dismiss
                    </button>
                  </div>
                </div>

                {scheduleFeedback && scheduleFeedback.id === upd.id && (
                  <div
                    className={`text-[11px] px-2.5 py-1.5 rounded border ${
                      scheduleFeedback.kind === 'success'
                        ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
                        : 'bg-red-500/12 border-red-500/35 text-red-200'
                    }`}
                  >
                    {scheduleFeedback.message}
                  </div>
                )}

                <p className="text-xs text-zinc-300">{upd.summary}</p>
                {matchedOrgs.length > 0 && (
                  <div className="text-[11px] text-amber-200">
                    Affected organisations: <span className="font-medium">{matchedOrgs.join(', ')}</span>
                  </div>
                )}

                {isComparing && comparedItem && renderComparisonPanel(comparedItem)}

                <ExplainableAiCard
                  compact
                  finding={{
                    explanation: upd.explanation,
                    supportingEvidence: upd.supportingEvidence,
                    sourceReferences: safeUrl
                      ? [{ label: upd.authority, url: safeUrl, date: upd.publicationDate }]
                      : [],
                    confidence: upd.confidence,
                    sourceTypeLabel: upd.dataOrigin === 'demo' ? 'Demo Fixture' : 'Saved Firestore Record',
                    limitations: [
                      'Verify final statutory deadlines and applicability against the official regulator notification.',
                      ...(upd.humanVerificationStatus !== 'verified'
                        ? ['Awaiting authorised human verification before treating as binding policy change.']
                        : []),
                    ],
                    humanVerificationStatus: upd.humanVerificationStatus,
                    retrievedAt: upd.retrievedAt,
                  }}
                />
              </div>
            );
          })}
          {regulatoryUpdates.length === 0 && (
            <div className="bg-[#0b0e15] border border-white/10 rounded-xl px-5 py-10 text-center text-xs text-zinc-400">
              No regulatory updates saved yet. Run a live scan above and save relevant circulars to track change history and trigger Smart Notifications.
            </div>
          )}
          {regulatoryUpdates.length > 0 && filteredHistory.length === 0 && (
            <div className="bg-[#0b0e15] border border-white/10 rounded-xl px-5 py-8 text-center text-xs text-zinc-400">
              No saved regulatory updates match the active filters.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
