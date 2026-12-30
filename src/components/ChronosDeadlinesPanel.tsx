import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileCheck2,
  Loader2,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  CaseDocument,
  ComplianceDeadline,
  DeadlineStatus,
  DeadlineType,
  VeritasCase,
} from '../types/aegis';
import { formatUtcDateDisplay, getTodayUtcIso, parseStrictUtcDate } from '../lib/veritasEngine';
import {
  createComplianceDeadline,
  updateComplianceDeadline,
  updateComplianceDeadlineStatus,
} from '../lib/veritasStore';
import { classifyDeadlineUrgency } from '../lib/complianceEngine';
import {
  classifyDeadlineDisposition,
  getDeadlineRequirements,
} from '../lib/alertPlaybooks';
import { exportDeadlinesIcs } from '../lib/reportExport';

interface ChronosDeadlinesPanelProps {
  deadlines: ComplianceDeadline[];
  documentsByCase?: Record<string, CaseDocument[]>;
  cases?: VeritasCase[];
  focusedDeadlineId?: string | null;
  user: User | null;
  onRefresh: () => Promise<void>;
  onInspectCase?: (caseId: string) => void;
  onOpenVault?: () => void;
  onAuditEvent?: (event: {
    category: 'data_modification';
    module: string;
    action: string;
    entityRef: string;
    details: string;
  }) => void;
  onRequireAuth: () => void;
}

export function ChronosDeadlinesPanel({
  deadlines,
  documentsByCase = {},
  cases = [],
  focusedDeadlineId = null,
  user,
  onRefresh,
  onInspectCase,
  onOpenVault,
  onAuditEvent,
  onRequireAuth,
}: ChronosDeadlinesPanelProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'overdue' | DeadlineStatus>('all');
  const [expandedId, setExpandedId] = useState<string | null>(focusedDeadlineId);
  const [title, setTitle] = useState('');
  const [authority, setAuthority] = useState('GSTN / State Commercial Tax');
  const [jurisdiction, setJurisdiction] = useState('India (Karnataka)');
  const [dueDate, setDueDate] = useState(getTodayUtcIso());
  const [deadlineType, setDeadlineType] = useState<DeadlineType>('target');
  const [sourceUrl, setSourceUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDueDate, setEditDueDate] = useState('');
  const [editType, setEditType] = useState<DeadlineType>('target');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [verifyingDeadline, setVerifyingDeadline] = useState<ComplianceDeadline | null>(null);
  const [verifyMode, setVerifyMode] = useState<'submit' | 'verify'>('verify');
  const [verifyEvidence, setVerifyEvidence] = useState('');
  const [verifySourceUrl, setVerifySourceUrl] = useState('');
  const [verifyConfirmed, setVerifyConfirmed] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [savingVerify, setSavingVerify] = useState(false);

  useEffect(() => {
    if (focusedDeadlineId) {
      setExpandedId(focusedDeadlineId);
      setStatusFilter('all');
    }
  }, [focusedDeadlineId]);

  const todayIso = getTodayUtcIso();
  const todayMs = parseStrictUtcDate(todayIso)?.utcMs ?? 0;
  const urgency = classifyDeadlineUrgency(deadlines, todayIso);

  const filteredDeadlines = deadlines.filter((d) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'overdue') {
      const dueMs = parseStrictUtcDate(d.dueDate)?.utcMs ?? 0;
      return d.status === 'open' && dueMs > 0 && dueMs < todayMs;
    }
    return d.status === statusFilter;
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    setSuccess('');
    if (title.trim().length < 3 || authority.trim().length < 2) {
      setError('Title and authority are required.');
      return;
    }
    setSaving(true);
    try {
      const dlId = await createComplianceDeadline(user, {
        title,
        authority,
        jurisdiction,
        dueDate,
        deadlineType,
        notes,
        sourceUrl,
      });
      onAuditEvent?.({
        category: 'data_modification',
        module: 'CHRONOS',
        action: 'deadline_created',
        entityRef: dlId,
        details: `Created ${deadlineType} deadline "${title}" due ${dueDate}.`,
      });
      await onRefresh();
      setTitle('');
      setNotes('');
      setSourceUrl('');
      setShowAdd(false);
      setSuccess('Compliance deadline persisted to Firestore.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save deadline.');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusUpdate(deadline: ComplianceDeadline, nextStatus: DeadlineStatus) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    setSuccess('');
    if (deadline.dataOrigin === 'demo') {
      setError('Demo deadlines are read-only reference fixtures and cannot be changed.');
      return;
    }
    if (nextStatus === 'completed' && deadline.status !== 'completed') {
      setVerifyMode('verify');
      setVerifyingDeadline(deadline);
      setVerifyEvidence('');
      setVerifySourceUrl(deadline.sourceUrl || '');
      setVerifyConfirmed(false);
      setVerifyError('');
      return;
    }
    try {
      await updateComplianceDeadlineStatus(user, deadline, nextStatus);
      onAuditEvent?.({
        category: 'data_modification',
        module: 'CHRONOS',
        action: 'deadline_status_updated',
        entityRef: deadline.id,
        details: `Updated deadline "${deadline.title}" status from ${deadline.status} to ${nextStatus}.`,
      });
      await onRefresh();
      setSuccess(`Updated "${deadline.title}" to ${nextStatus}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update deadline status.');
    }
  }

  function openEvidenceDialog(deadline: ComplianceDeadline, mode: 'submit' | 'verify') {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (deadline.dataOrigin === 'demo') {
      setError('Demo deadlines are read-only reference fixtures and cannot be changed.');
      return;
    }
    setVerifyMode(mode);
    setVerifyingDeadline(deadline);
    setVerifyEvidence('');
    setVerifySourceUrl(deadline.sourceUrl || '');
    setVerifyConfirmed(false);
    setVerifyError('');
  }

  async function handleConfirmVerifiedCompletion(e: React.FormEvent) {
    e.preventDefault();
    if (!verifyingDeadline || !user) return;
    setVerifyError('');
    const proof = verifyEvidence.trim();
    if (proof.length < 15) {
      setVerifyError('Provide at least 15 characters describing the renewal or filing evidence (e.g., signed addendum date, filing acknowledgement, or receipt reference).');
      return;
    }
    const trimmedUrl = verifySourceUrl.trim();
    if (trimmedUrl && !/^https?:\/\/\S+$/i.test(trimmedUrl)) {
      setVerifyError('Evidence URL must start with http:// or https://.');
      return;
    }
    if (verifyMode === 'verify' && !verifyConfirmed) {
      setVerifyError('Confirm that verified evidence exists before marking this deadline completed.');
      return;
    }

    const tag = verifyMode === 'submit' ? 'SUBMITTED' : 'VERIFIED';
    const stamp = `[${tag} ${todayIso} UTC] ${proof}`;
    const existingNotes = (verifyingDeadline.notes || '').trim();
    const combinedNotes = existingNotes ? `${existingNotes}\n${stamp}` : stamp;
    const boundedNotes =
      combinedNotes.length <= 800
        ? combinedNotes
        : `${existingNotes.slice(0, Math.max(0, 800 - stamp.length - 4)).trim()}…\n${stamp}`.slice(0, 800);

    setSavingVerify(true);
    try {
      await updateComplianceDeadline(user, verifyingDeadline.id, {
        status: verifyMode === 'verify' ? 'completed' : verifyingDeadline.status,
        notes: boundedNotes,
        ...(trimmedUrl ? { sourceUrl: trimmedUrl } : {}),
      });
      onAuditEvent?.({
        category: 'data_modification',
        module: 'CHRONOS',
        action:
          verifyMode === 'verify'
            ? 'deadline_completed_verified'
            : 'deadline_evidence_submitted',
        entityRef: verifyingDeadline.id,
        details:
          verifyMode === 'verify'
            ? `Verified completion of "${verifyingDeadline.title}" (due ${verifyingDeadline.dueDate}) with evidence: ${proof}${trimmedUrl ? ` · URL: ${trimmedUrl}` : ''}`
            : `Submitted renewal evidence for human review on "${verifyingDeadline.title}" (remains open pending verification): ${proof}${trimmedUrl ? ` · URL: ${trimmedUrl}` : ''}`,
      });
      const doneTitle = verifyingDeadline.title;
      setVerifyingDeadline(null);
      await onRefresh();
      setSuccess(
        verifyMode === 'verify'
          ? `Verified and completed "${doneTitle}". Linked alerts and readiness scores updated.`
          : `Submitted evidence for "${doneTitle}". Status remains Open — awaiting human verification.`
      );
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Could not persist evidence record.');
    } finally {
      setSavingVerify(false);
    }
  }

  function startEdit(d: ComplianceDeadline) {
    setEditingId(d.id);
    setEditDueDate(d.dueDate);
    setEditType(d.deadlineType);
    setEditNotes(d.notes || '');
  }

  async function saveEdit(deadline: ComplianceDeadline) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setError('');
    setSuccess('');
    if (!parseStrictUtcDate(editDueDate)) {
      setError('Enter a valid due date in YYYY-MM-DD format.');
      return;
    }
    setSavingEdit(true);
    try {
      await updateComplianceDeadline(user, deadline.id, {
        dueDate: editDueDate,
        deadlineType: editType,
        notes: editNotes,
      });
      onAuditEvent?.({
        category: 'data_modification',
        module: 'CHRONOS',
        action: 'deadline_edited',
        entityRef: deadline.id,
        details: `Edited deadline "${deadline.title}" (due ${editDueDate}, ${editType}).`,
      });
      setEditingId(null);
      await onRefresh();
      setSuccess(`Updated "${deadline.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update deadline details.');
    } finally {
      setSavingEdit(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#f5f5f2]">
            CHRONOS Compliance Deadlines (Asia/Kolkata)
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Track filing obligations distinguished as verified, internal target, or suggested dates. Export RFC 5545 calendar reminders as .ics (external email/SMS alerts require a notification provider).
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={deadlines.length === 0}
            onClick={() => exportDeadlinesIcs(deadlines)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export .ics
          </button>
          <button
            type="button"
            onClick={() => (user ? setShowAdd((v) => !v) : onRequireAuth())}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {showAdd ? 'Close' : 'Add Deadline'}
          </button>
        </div>
      </div>

      {/* In-app reminder summary banner */}
      {(urgency.overdue.length > 0 || urgency.dueWithin7Days.length > 0) && (
        <div className="px-4 py-3 text-xs bg-amber-500/12 border border-amber-500/35 rounded-xl text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span>
              <strong>In-App Reminder:</strong>{' '}
              {urgency.overdue.length > 0 && `${urgency.overdue.length} overdue deadline(s)`}
              {urgency.overdue.length > 0 && urgency.dueWithin7Days.length > 0 && ' and '}
              {urgency.dueWithin7Days.length > 0 && `${urgency.dueWithin7Days.length} deadline(s) due within 7 days`}.
              Export .ics to add reminders to your external calendar app.
            </span>
          </div>
          {urgency.overdue.length > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter('overdue')}
              className="text-xs font-semibold text-amber-100 underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              View overdue
            </button>
          )}
        </div>
      )}

      {/* Summary & filter strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#12151f] rounded-lg">
          {[
            { id: 'all', label: `All (${deadlines.length})` },
            { id: 'open', label: `Open (${urgency.openCount})` },
            { id: 'overdue', label: `Overdue (${urgency.overdue.length})` },
            { id: 'completed', label: `Completed (${urgency.completedCount})` },
            { id: 'dismissed', label: `Dismissed (${urgency.dismissedCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id as typeof statusFilter)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                statusFilter === tab.id ? 'bg-[#0b0e15] text-[#f5f5f2] shadow-sm' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="text-xs font-mono text-zinc-400">
          Next 7d: {urgency.dueWithin7Days.length} · Next 30d: {urgency.dueWithin30Days.length}
        </div>
      </div>

      {error && (
        <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
          {error}
        </div>
      )}
      {success && (
        <div className="px-3 py-2 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">
          {success}
        </div>
      )}

      {showAdd && user && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="block space-y-1 text-xs font-medium text-zinc-300 sm:col-span-2">
              <span>Deadline Title</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Renew Karnataka Commercial Lease Addendum"
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Due Date (IST)</span>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-white/10 rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Date Classification</span>
              <select
                value={deadlineType}
                onChange={(e) => setDeadlineType(e.target.value as DeadlineType)}
                className="w-full px-3 py-2 text-sm bg-[#0b0e15] border border-white/10 rounded-lg"
              >
                <option value="verified">Verified (Official Source)</option>
                <option value="target">Target (Internal)</option>
                <option value="suggested">Suggested (Review)</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Authority</span>
              <input
                type="text"
                required
                value={authority}
                onChange={(e) => setAuthority(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Jurisdiction</span>
              <input
                type="text"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Official Source URL (optional)</span>
              <input
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://www.gst.gov.in/"
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Notes</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Document requirements or responsible owner notes."
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
            />
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Deadline
            </button>
          </div>
        </form>
      )}

      <div className="bg-[#0b0e15] border border-white/10 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[820px]">
          <thead>
            <tr className="border-b border-white/10 text-xs font-medium text-zinc-400">
              <th className="px-5 py-3">Due Date (IST)</th>
              <th className="px-5 py-3">Type</th>
              <th className="px-5 py-3">Obligation</th>
              <th className="px-5 py-3">Authority / Scope</th>
              <th className="px-5 py-3">Origin</th>
              <th className="px-5 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.09] text-sm">
            {filteredDeadlines.map((d) => {
              const dueMs = parseStrictUtcDate(d.dueDate)?.utcMs ?? 0;
              const deltaDays = dueMs > 0 && todayMs > 0 ? Math.round((dueMs - todayMs) / 86_400_000) : 0;
              const isOverdue = d.status === 'open' && dueMs > 0 && dueMs < todayMs;
              const hasVerifiedStamp = d.status === 'completed' && /\[VERIFIED\s+\d{4}-\d{2}-\d{2}/i.test(d.notes || '');
              const isEditing = editingId === d.id;
              const isExpanded = expandedId === d.id;
              const isFocused = focusedDeadlineId === d.id;
              const requirements = getDeadlineRequirements(d, documentsByCase, cases, todayIso);
              const matchedCount = requirements.filter((r) => r.matched).length;
              const disposition = classifyDeadlineDisposition(d, documentsByCase, cases, todayIso);
              const dispClass =
                disposition === 'RESOLVED'
                  ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/35'
                  : disposition === 'AWAITING HUMAN APPROVAL'
                    ? 'bg-[#1d4fd6]/15 text-[#7da8ff] border-[#60a5fa]/35'
                    : 'bg-amber-500/12 text-amber-200 border-amber-500/35';
              return (
                <FragmentRow
                  key={d.id}
                  isFocused={isFocused}
                  isExpanded={isExpanded}
                  colSpan={6}
                  main={
                    <>
                      <td className="px-5 py-3.5 whitespace-nowrap align-top font-mono text-xs tabular-nums">
                        {isEditing ? (
                          <input
                            type="date"
                            value={editDueDate}
                            onChange={(e) => setEditDueDate(e.target.value)}
                            className="px-2 py-1 text-xs font-mono border border-white/20 rounded-md"
                          />
                        ) : (
                          <>
                            <div className={isOverdue ? 'text-red-300 font-semibold' : 'text-zinc-200'}>
                              {formatUtcDateDisplay(d.dueDate)}
                            </div>
                            {isOverdue && (
                              <div className="text-red-300 mt-0.5">
                                {Math.abs(deltaDays)}d overdue
                              </div>
                            )}
                          </>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap align-top font-mono text-xs capitalize text-zinc-400">
                        {isEditing ? (
                          <select
                            value={editType}
                            onChange={(e) => setEditType(e.target.value as DeadlineType)}
                            className="px-2 py-1 text-xs bg-[#0b0e15] border border-white/20 rounded-md"
                          >
                            <option value="verified">verified</option>
                            <option value="target">target</option>
                            <option value="suggested">suggested</option>
                          </select>
                        ) : (
                          d.deadlineType
                        )}
                      </td>
                      <td className="px-5 py-3.5 align-top max-w-md">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-[#f5f5f2]">{d.title}</span>
                          <span className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${dispClass}`}>
                            {disposition}
                          </span>
                          {hasVerifiedStamp && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono rounded bg-emerald-500/12 text-emerald-300 border border-emerald-500/35">
                              <ShieldCheck className="w-3 h-3" />
                              Verified
                            </span>
                          )}
                        </div>
                        {isEditing ? (
                          <textarea
                            rows={2}
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            className="mt-1 w-full px-2 py-1 text-xs border border-white/20 rounded-md"
                          />
                        ) : (
                          d.notes && <div className="text-xs text-zinc-400 mt-0.5 whitespace-pre-line">{d.notes}</div>
                        )}
                        <div className="flex flex-wrap items-center gap-3 mt-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : d.id)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 hover:text-[#9ec0ff] cursor-pointer"
                          >
                            <FileCheck2 className="w-3.5 h-3.5" />
                            Evidence &amp; Requirements ({matchedCount}/{requirements.length})
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                          {d.sourceUrl && (
                            <a
                              href={d.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-[#7da8ff] hover:underline"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Source
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 align-top text-xs text-zinc-400">
                        <div>{d.authority}</div>
                        <div className="text-zinc-500 mt-0.5">{d.jurisdiction}</div>
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap align-top font-mono text-xs">
                        {d.dataOrigin === 'demo' ? (
                          <span className="text-amber-300 font-semibold">DEMO</span>
                        ) : (
                          <span className="text-[#7da8ff] font-semibold">Real</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap align-top">
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`Status for ${d.title}`}
                            value={d.status}
                            onChange={(e) => void handleStatusUpdate(d, e.target.value as DeadlineStatus)}
                            className="text-xs font-medium bg-[#0b0e15] border border-white/10 rounded-md px-2 py-1 text-zinc-200"
                          >
                            <option value="open">Open</option>
                            <option value="completed">Completed</option>
                            <option value="dismissed">Dismissed</option>
                          </select>
                          {user && d.dataOrigin === 'real' && (
                            isEditing ? (
                              <>
                                <button
                                  type="button"
                                  disabled={savingEdit}
                                  onClick={() => void saveEdit(d)}
                                  aria-label="Save deadline edits"
                                  className="p-1 text-emerald-300 hover:bg-emerald-500/18 rounded cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  aria-label="Cancel deadline edits"
                                  className="p-1 text-zinc-400 hover:bg-white/[0.08] rounded cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startEdit(d)}
                                aria-label={`Edit ${d.title}`}
                                className="p-1 text-zinc-400 hover:text-white hover:bg-white/[0.08] rounded cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </>
                  }
                  expanded={
                    <div className="px-5 py-4 bg-[#090b10]/90 border-t border-white/10 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-zinc-200">
                          Filing &amp; Renewal Requirements Checklist — Evaluated {todayIso} UTC
                        </div>
                        <span className={`px-2 py-0.5 font-mono text-[10px] rounded border ${dispClass}`}>
                          {disposition}
                        </span>
                      </div>
                      <ul className="space-y-1.5">
                        {requirements.map((req) => (
                          <li key={req.label} className="flex flex-wrap items-center justify-between gap-2 bg-[#0b0e15] border border-white/10 rounded-lg px-3 py-2">
                            <span className="text-zinc-200">{req.label}</span>
                            {req.matched ? (
                              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-300">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                {req.matchedDocName}
                                {req.matchedCaseId && onInspectCase && (
                                  <button
                                    type="button"
                                    onClick={() => onInspectCase(req.matchedCaseId!)}
                                    className="text-[#7da8ff] underline cursor-pointer"
                                  >
                                    Inspect
                                  </button>
                                )}
                              </span>
                            ) : (
                              <span className="font-mono text-[11px] text-amber-300">
                                Missing in VAULT
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="text-zinc-400">
                          {d.status === 'open'
                            ? 'Deadline stays Open until supporting renewal evidence is submitted and verified by an authorised reviewer.'
                            : `Current status: ${d.status}. Audit trail preserved in notes and system logs.`}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {onOpenVault && (
                            <button
                              type="button"
                              onClick={onOpenVault}
                              className="px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.08] rounded-md cursor-pointer"
                            >
                              Open VAULT
                            </button>
                          )}
                          {d.status === 'open' && d.dataOrigin === 'real' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEvidenceDialog(d, 'submit')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#a9c6ff] bg-[#1d4fd6]/15 border border-[#60a5fa]/35 hover:bg-[#1d4fd6]/30 rounded-md cursor-pointer"
                              >
                                <Send className="w-3.5 h-3.5" />
                                Submit Evidence for Review
                              </button>
                              <button
                                type="button"
                                onClick={() => openEvidenceDialog(d, 'verify')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Verify &amp; Mark Completed
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  }
                />
              );
            })}
            {filteredDeadlines.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center space-y-1.5">
                  <Calendar className="w-5 h-5 text-zinc-500 mx-auto" />
                  <div className="text-sm font-medium text-zinc-300">
                    {deadlines.length === 0
                      ? 'No compliance deadlines recorded yet'
                      : `No ${statusFilter} deadlines match this filter`}
                  </div>
                  <div className="text-xs text-zinc-400">
                    {deadlines.length === 0
                      ? user
                        ? 'Add verified statutory dates, internal targets, or suggested review dates to track them and export .ics reminders.'
                        : 'Sign in with Google to save persistent compliance deadlines to Firestore.'
                      : 'Switch filter tabs above to view other deadlines.'}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Evidence-gated completion verification dialog */}
      {verifyingDeadline && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          onClick={() => !savingVerify && setVerifyingDeadline(null)}
        >
          <form
            onSubmit={(e) => void handleConfirmVerifiedCompletion(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#0b0e15] border border-white/10 rounded-2xl shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-[#7da8ff] uppercase">
                  {verifyMode === 'verify' ? <ShieldCheck className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                  {verifyMode === 'verify' ? 'Evidence-Gated Completion' : 'Submit Evidence for Human Review'}
                </div>
                <h3 className="mt-1 text-base font-semibold text-[#f5f5f2]">
                  {verifyingDeadline.title}
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Due {formatUtcDateDisplay(verifyingDeadline.dueDate)} · {verifyingDeadline.authority} ·{' '}
                  {verifyMode === 'verify'
                    ? 'Do not mark renewed or completed without verified proof.'
                    : 'Status stays Open until an authorised reviewer verifies the submitted evidence.'}
                </p>
              </div>
              <button
                type="button"
                disabled={savingVerify}
                onClick={() => setVerifyingDeadline(null)}
                className="p-1 text-zinc-500 hover:text-zinc-200 rounded cursor-pointer"
                aria-label="Close verification dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {verifyError && (
              <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
                {verifyError}
              </div>
            )}

            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Renewal / Completion Evidence Summary *</span>
              <textarea
                rows={3}
                required
                value={verifyEvidence}
                onChange={(e) => setVerifyEvidence(e.target.value)}
                placeholder="e.g., Signed Karnataka lease addendum executed 2026-12-28 (Ref #LA-2026-14), uploaded to VAULT."
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              />
              <span className="block text-[11px] font-normal text-zinc-400">
                Appended to existing notes as [{verifyMode === 'verify' ? 'VERIFIED' : 'SUBMITTED'} {todayIso} UTC] and logged to system audit history.
              </span>
            </label>

            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Official Document / Portal Reference URL (optional)</span>
              <input
                type="url"
                value={verifySourceUrl}
                onChange={(e) => setVerifySourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              />
            </label>

            {verifyMode === 'verify' && (
              <label className="flex items-start gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifyConfirmed}
                  onChange={(e) => setVerifyConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-white/20"
                />
                <span>
                  I confirm verified renewal or filing evidence exists. This action will clear linked overdue alerts and recalculate PRISM readiness.
                </span>
              </label>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                disabled={savingVerify}
                onClick={() => setVerifyingDeadline(null)}
                className="px-3.5 py-2 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingVerify}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white rounded-lg disabled:opacity-50 cursor-pointer ${
                  verifyMode === 'verify' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-blue-700 hover:bg-blue-800'
                }`}
              >
                {savingVerify && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {verifyMode === 'verify' ? 'Verify & Mark Completed' : 'Submit for Review'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function FragmentRow({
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
