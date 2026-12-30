import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  FileUp,
  HelpCircle,
  History,
  Loader2,
  Lock,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AuditLog,
  CaseDocument,
  ResolutionRecord,
  VeritasCase,
} from '../types/aegis';
import { ValidityLabel, VeritasStatusLabel } from './StatusIndicator';
import {
  buildContradictionAssessment,
  canTransitionVeritasStatus,
  detectDuplicateDocument,
  evaluateDocumentExpiry,
  formatUtcDateDisplay,
  getTodayUtcIso,
} from '../lib/veritasEngine';
import {
  formatTimestamp,
  replaceCasePrimaryDocument,
  reviewCaseResolution,
} from '../lib/veritasStore';
import { computeFileSha256, extractDocumentViaServer } from '../lib/aegisApi';
import { isUserAdmin } from '../lib/firebase';
import { exportVeritasCaseReport } from '../lib/reportExport';
import {
  classifyCaseDisposition,
  getCaseEvidenceChecklist,
} from '../lib/alertPlaybooks';
import { RecordResolutionModal } from './RecordResolutionModal';

interface VeritasCaseDetailProps {
  caseItem: VeritasCase;
  documents: CaseDocument[];
  resolutions: ResolutionRecord[];
  auditLogs: AuditLog[];
  user: User | null;
  loadingDetails: boolean;
  onBack: () => void;
  onRefreshCase: () => Promise<void>;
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

export function VeritasCaseDetail({
  caseItem,
  documents,
  resolutions,
  auditLogs,
  user,
  loadingDetails,
  onBack,
  onRefreshCase,
  onAuditEvent,
  onRequireAuth,
}: VeritasCaseDetailProps) {
  const [showResolutionModal, setShowResolutionModal] = useState(false);
  const [reviewNotes, setReviewNotes] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [duplicateWarning, setDuplicateWarning] = useState('');
  const [replacing, setReplacing] = useState(false);

  const isDemo = caseItem.dataOrigin === 'demo';
  const admin = isUserAdmin(user);
  const pendingResolution = resolutions.find((r) => r.decision === 'submitted');

  const assessment = useMemo(
    () => buildContradictionAssessment(caseItem, documents),
    [caseItem, documents]
  );

  const todayUtcIso = getTodayUtcIso();
  const liveExpiryEval = useMemo(() => {
    if (!caseItem.expiryDate || !caseItem.expiryDate.trim()) return null;
    return evaluateDocumentExpiry({
      uploadDate: caseItem.uploadDate || todayUtcIso,
      expiryDate: caseItem.expiryDate,
      referenceDate: todayUtcIso,
      requiresExpiry: caseItem.category === 'expired_document',
    });
  }, [caseItem.expiryDate, caseItem.uploadDate, caseItem.category, todayUtcIso]);

  const hasExpiryDrift =
    liveExpiryEval !== null &&
    (caseItem.referenceDate !== todayUtcIso ||
      caseItem.daysDelta !== liveExpiryEval.daysDelta ||
      caseItem.validityStatus !== liveExpiryEval.validityStatus);

  const evidenceChecklist = useMemo(
    () => getCaseEvidenceChecklist(caseItem, documents, todayUtcIso),
    [caseItem, documents, todayUtcIso]
  );
  const caseDisposition = useMemo(
    () => classifyCaseDisposition(caseItem, documents, todayUtcIso),
    [caseItem, documents, todayUtcIso]
  );
  const missingDocsCount = evidenceChecklist.filter((r) => !r.matched).length;

  const resolveGate = canTransitionVeritasStatus({
    caseData: caseItem,
    targetStatus: 'Resolved',
    hasReviewerApproval: admin,
  });

  const canRecordResolution =
    caseItem.status === 'Pending' ||
    caseItem.status === 'Rejected' ||
    caseItem.status === 'Needs More Evidence';

  async function handleReplaceFile(file: File, mode: 'auto' | 'deterministic') {
    if (isDemo) {
      setActionError(
        'Demo records are read-only reference examples. Create a real verification case to test live document replacement.'
      );
      return;
    }
    if (!user) {
      onRequireAuth();
      return;
    }
    setReplacing(true);
    setActionError('');
    setActionSuccess('');
    setDuplicateWarning('');
    try {
      const hash = await computeFileSha256(file);
      const duplicate = detectDuplicateDocument(hash, documents);
      if (duplicate) {
        setDuplicateWarning(
          `Duplicate content detected: matches "${duplicate.fileName}" (v${duplicate.version}) with identical SHA-256 hash.`
        );
      }
      const extracted = await extractDocumentViaServer(file, mode);
      await replaceCasePrimaryDocument({
        user,
        caseItem,
        activeSubmittedResolution: pendingResolution,
        replacement: {
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          fileSize: file.size,
          uploadDate: getTodayUtcIso(),
          expiryDate: extracted.expiryDate || '',
          extractedLocation: extracted.detectedLocation || '',
          extractedExcerpt: [
            extracted.locationExcerpt,
            extracted.expiryExcerpt,
            extracted.summaryExcerpt,
          ]
            .filter(Boolean)
            .join(' — ')
            .slice(0, 1200),
          extractionMethod: extracted.extractionMethod,
          sha256: hash,
        },
      });
      onAuditEvent?.({
        category: 'document_upload',
        module: 'VERITAS',
        action: 'document_replaced',
        entityRef: caseItem.caseNumber,
        orgId: caseItem.orgId,
        details: `Replaced primary evidence with "${file.name}" on ${caseItem.caseNumber}.`,
      });
      await onRefreshCase();
      setActionSuccess(
        `Replaced primary evidence with ${file.name}. Validity and contradiction checks were recalculated.${
          pendingResolution ? ' Prior submitted resolution was marked superseded.' : ''
        }`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Document replacement failed.');
    } finally {
      setReplacing(false);
    }
  }

  async function handleReviewDecision(
    decision: 'approved' | 'rejected' | 'needs_more_evidence'
  ) {
    if (isDemo) {
      setActionError('Demo records are read-only. Sign in and review a real submitted case.');
      return;
    }
    if (!user || !pendingResolution) return;
    setActionError('');
    setActionSuccess('');
    setActionBusy(true);
    try {
      await reviewCaseResolution({
        user,
        caseItem,
        latestResolution: pendingResolution,
        decision,
        reviewNotes,
      });
      setReviewNotes('');
      onAuditEvent?.({
        category: 'approval_decision',
        module: 'VERITAS',
        action: `resolution_${decision}`,
        entityRef: caseItem.caseNumber,
        orgId: caseItem.orgId,
        details: `Human review marked ${caseItem.caseNumber} as ${decision.replace(/_/g, ' ')}.`,
      });
      await onRefreshCase();
      setActionSuccess(
        decision === 'approved'
          ? 'Resolution approved. Case status is now Resolved and locked.'
          : decision === 'needs_more_evidence'
            ? 'Requested more evidence. Analyst can now submit clarification and additional documents.'
            : 'Resolution rejected. Case moved to Rejected awaiting revised evidence.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not record review decision.');
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 border-b border-white/10 pb-6">
        <div className="space-y-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to VERITAS Registry
          </button>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-zinc-400">
            <span>{caseItem.caseNumber}</span>
            <span aria-hidden="true">·</span>
            <span>{isDemo ? 'Demo Data (Read-Only Reference)' : 'Real Firestore Record'}</span>
            <span aria-hidden="true">·</span>
            <span>Document v{caseItem.documentVersion}</span>
            <span aria-hidden="true">·</span>
            <VeritasStatusLabel status={caseItem.status} />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-[#f5f5f2]">
            {caseItem.title}
          </h1>
          <div className="text-sm text-zinc-400">{caseItem.entityName}</div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              exportVeritasCaseReport('md', caseItem, documents, resolutions, auditLogs)
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export MD
          </button>
          <button
            type="button"
            onClick={() =>
              exportVeritasCaseReport('json', caseItem, documents, resolutions, auditLogs)
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
          {canRecordResolution && (
            <button
              type="button"
              onClick={() => {
                if (isDemo) {
                  setActionError(
                    'Demo records are preserved read-only so reference cases remain unchanged. Click "New Verification" in VERITAS to create a real case and test resolution submission.'
                  );
                  return;
                }
                if (!user) {
                  onRequireAuth();
                  return;
                }
                setShowResolutionModal(true);
              }}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              Record Resolution
            </button>
          )}
          {caseItem.status === 'Under Review' && (
            <div className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#a9c6ff] bg-[#1d4fd6]/15 border border-[#60a5fa]/35 rounded-lg">
              Awaiting Reviewer Decision
            </div>
          )}
          {caseItem.status === 'Resolved' && (
            <div className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">
              <Lock className="w-3.5 h-3.5" />
              Approved & Locked
            </div>
          )}
        </div>
      </div>

      {actionError && (
        <div className="px-4 py-3 text-sm text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
          {actionError}
        </div>
      )}
      {duplicateWarning && (
        <div className="px-4 py-3 text-sm text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>{duplicateWarning}</span>
        </div>
      )}
      {actionSuccess && (
        <div className="px-4 py-3 text-sm text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">
          {actionSuccess}
        </div>
      )}

      {isDemo && caseItem.status !== 'Resolved' && (
        <div className="px-4 py-3 text-xs text-amber-100 bg-amber-500/12 border border-amber-500/35 rounded-lg flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>
            <strong>Blocked Reason (Preserved Demo Fixture):</strong> This case stays <strong>{caseItem.status}</strong> because demo fixtures are read-only reference examples and cannot be approved or deleted in Firestore. To resolve this scenario end-to-end, create a real case via <strong>New Verification</strong>, attach supporting evidence, and approve it as an authorized reviewer.
          </span>
        </div>
      )}

      {hasExpiryDrift && liveExpiryEval && (
        <div className="px-4 py-3 text-xs text-[#c4daff] bg-[#1d4fd6]/15 border border-[#60a5fa]/35 rounded-lg flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-[#7da8ff] shrink-0 mt-0.5" />
          <span>
            <strong>Live UTC Re-evaluation ({todayUtcIso} UTC):</strong> Stored snapshot recorded{' '}
            <span className="font-mono">{caseItem.referenceDate || 'unknown'}</span> (
            <span className="font-mono">{caseItem.daysDelta} days</span>,{' '}
            <span className="font-mono">{caseItem.validityStatus}</span>). Recomputed against today&apos;s UTC date for expiry{' '}
            <span className="font-mono">{caseItem.expiryDate}</span>:{' '}
            <strong className="font-mono">{liveExpiryEval.daysDelta} days</strong> ({liveExpiryEval.validityStatus}).
          </span>
        </div>
      )}

      {caseItem.status !== 'Resolved' && (liveExpiryEval?.validityStatus === 'expired' || caseItem.validityStatus === 'expired') && (
        <div className="px-4 py-3 text-xs text-red-100 bg-red-500/12 border border-red-500/35 rounded-lg flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
          <span>
            <strong>Renewal Evidence Required:</strong> {caseItem.documentName || 'The primary document'} is expired. Upload a valid renewed certificate with a future expiry date using <strong>Replace Document</strong> below, then click <strong>Record Resolution</strong> for human reviewer approval.
          </span>
        </div>
      )}

      {/* Structured 9-Point Contradiction Brief */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#f5f5f2]">
            Structured Contradiction Brief
          </h2>
          <span className="text-xs font-mono text-zinc-400">
            Confidence: {assessment.confidence} · Severity: {caseItem.severity}
          </span>
        </div>

        <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4 text-sm border-t border-white/[0.08] pt-4">
          <div>
            <dt className="text-xs font-medium text-zinc-400">1. Claim</dt>
            <dd className="mt-1 text-[#f5f5f2]">{assessment.claim}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-zinc-400">2. Supporting Evidence</dt>
            <dd className="mt-1 text-zinc-300">{assessment.supportingEvidence}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-zinc-400">3. Contradictory Evidence</dt>
            <dd className="mt-1 text-[#f5f5f2]">{assessment.contradictoryEvidence}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-zinc-400">4. Source Document</dt>
            <dd className="mt-1 font-mono text-xs text-zinc-200">{assessment.sourceDocument}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-zinc-400">5. Relevant Dates (UTC)</dt>
            <dd className="mt-1 font-mono text-xs text-zinc-300">{assessment.relevantDate}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-zinc-400">9. Resolution Status</dt>
            <dd className="mt-1"><VeritasStatusLabel status={assessment.status} /></dd>
          </div>
          <div className="md:col-span-2">
            <dt className="text-xs font-medium text-zinc-400">6. Explanation (Neutral — never assumes fraud or authenticity)</dt>
            <dd className="mt-1 text-zinc-200">{assessment.explanation}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-zinc-400">7. Confidence & Uncertainty</dt>
            <dd className="mt-1 text-xs text-zinc-400 leading-relaxed">{assessment.uncertaintyNote}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-zinc-400">8. Recommended Next Action</dt>
            <dd className="mt-1 text-xs text-zinc-200 leading-relaxed">{assessment.recommendedAction}</dd>
          </div>
        </dl>

        {assessment.missingEvidence.length > 0 && (
          <div className="border-t border-white/[0.08] pt-3 text-xs text-amber-200 space-y-1">
            <div className="font-semibold">Missing Evidence Detected:</div>
            <ul className="list-disc pl-5 space-y-0.5">
              {assessment.missingEvidence.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Date Validity Audit */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#f5f5f2]">Document Validity & Date Audit (UTC)</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Validity is calculated strictly from the Expiry Date against the live UTC Evaluation Date — Upload Date is ignored.
            </p>
          </div>
          <ValidityLabel
            status={liveExpiryEval ? liveExpiryEval.validityStatus : caseItem.validityStatus}
            daysDelta={liveExpiryEval ? liveExpiryEval.daysDelta : caseItem.daysDelta}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-white/[0.08]">
          <div>
            <div className="text-xs text-zinc-400">Upload Date (ignored for validity)</div>
            <div className="mt-1 text-sm font-mono font-medium text-[#f5f5f2] tabular-nums">
              {formatUtcDateDisplay(caseItem.uploadDate)}
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Document Expiry Date (authoritative)</div>
            <div
              className={`mt-1 text-sm font-mono font-semibold tabular-nums ${
                (liveExpiryEval?.validityStatus ?? caseItem.validityStatus) === 'expired'
                  ? 'text-red-300'
                  : 'text-[#f5f5f2]'
              }`}
            >
              {caseItem.expiryDate ? formatUtcDateDisplay(caseItem.expiryDate) : 'Missing'}
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Live Evaluation Reference Date (UTC)</div>
            <div className="mt-1 text-sm font-mono font-medium text-[#f5f5f2] tabular-nums">
              {formatUtcDateDisplay(liveExpiryEval ? todayUtcIso : caseItem.referenceDate)}
              {hasExpiryDrift && (
                <span className="block text-[11px] text-zinc-400 font-normal">
                  Stored snapshot: {formatUtcDateDisplay(caseItem.referenceDate)} ({caseItem.daysDelta}d)
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Corroborating Evidence Checklist */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#f5f5f2]">Corroborating Evidence Checklist</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Classification: <span className="font-mono font-semibold text-zinc-200">{caseDisposition}</span> · {missingDocsCount} missing requirement{missingDocsCount === 1 ? '' : 's'}
            </p>
          </div>
          {caseItem.status !== 'Resolved' && !isDemo && missingDocsCount > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  onRequireAuth();
                  return;
                }
                const missingLabels = evidenceChecklist
                  .filter((r) => !r.matched)
                  .map((r) => r.label)
                  .join('; ');
                onAuditEvent?.({
                  category: 'data_modification',
                  module: 'VERITAS',
                  action: 'corroborating_evidence_requested',
                  entityRef: caseItem.caseNumber,
                  details: `Requested missing corroborating documents for ${caseItem.caseNumber}: ${missingLabels}.`,
                  orgId: caseItem.orgId,
                });
                setActionSuccess(
                  `Logged documentation request for ${caseItem.caseNumber} in audit history (${missingDocsCount} missing item${missingDocsCount === 1 ? '' : 's'}).`
                );
              }}
              className="px-3 py-1.5 text-xs font-medium text-amber-100 bg-amber-500/12 border border-amber-500/35 hover:bg-amber-500/25 rounded-md cursor-pointer self-start"
            >
              Request Missing Evidence
            </button>
          )}
        </div>
        <ul className="space-y-1.5 text-xs">
          {evidenceChecklist.map((req) => (
            <li
              key={req.label}
              className="flex flex-wrap items-center justify-between gap-2 border border-white/10 rounded-lg px-3 py-2"
            >
              <span className="text-zinc-200">{req.label}</span>
              {req.matched ? (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {req.matchedDocName}
                </span>
              ) : (
                <span className="font-mono text-[11px] text-amber-300">Missing</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      {/* Human Review & Approval Gate */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-zinc-300" />
            <h2 className="text-base font-semibold text-[#f5f5f2]">Human Review & Approval Gate</h2>
          </div>
          <div className="text-xs font-mono text-zinc-400 tabular-nums">
            {caseItem.supportingDocsCount} supporting doc · {caseItem.resolutionCount} resolution
          </div>
        </div>

        {(caseItem.category === 'registration_gap' || caseItem.category === 'location_mismatch') && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="bg-[#090b10] border border-white/10 rounded-lg p-3 space-y-1">
              <div className="font-mono text-[10px] uppercase text-zinc-400">Declared / Profile Record</div>
              <div className="font-semibold text-[#f5f5f2]">{caseItem.claimValue}</div>
              <div className="text-zinc-400">{caseItem.claimSource}</div>
              {caseItem.claimExcerpt && (
                <div className="text-zinc-400 italic">“{caseItem.claimExcerpt}”</div>
              )}
            </div>
            <div className="bg-amber-500/10 border border-amber-500/35 rounded-lg p-3 space-y-1">
              <div className="font-mono text-[10px] uppercase text-amber-200">Conflicting Document Evidence</div>
              <div className="font-semibold text-[#f5f5f2]">{caseItem.evidenceValue}</div>
              <div className="text-zinc-300">{caseItem.evidenceSource}</div>
              {caseItem.evidenceExcerpt && (
                <div className="text-zinc-400 italic">“{caseItem.evidenceExcerpt}”</div>
              )}
            </div>
          </div>
        )}

        {caseItem.isApproved ? (
          <div className="text-sm text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg p-3.5">
            Approved and marked Resolved by <strong>{caseItem.approvedByName || 'Authorized Reviewer'}</strong>.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="text-xs text-zinc-400">
              {resolveGate.allowed
                ? 'All preconditions met. Review the submitted resolution and attached evidence below before deciding.'
                : resolveGate.reason}
            </div>

            {caseItem.status === 'Under Review' && pendingResolution && !isDemo && (
              <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                <label className="block space-y-1 text-xs font-medium text-zinc-300">
                  <span>Reviewer Notes (required for Reject or Needs More Evidence)</span>
                  <textarea
                    rows={2}
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Document verification remarks or specify what additional evidence is required."
                    className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={actionBusy || !resolveGate.allowed}
                    onClick={() => void handleReviewDecision('approved')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-40 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Approve & Mark Resolved
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy || !admin}
                    onClick={() => void handleReviewDecision('needs_more_evidence')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-violet-200 bg-violet-500/15 border border-violet-500/35 hover:bg-violet-500/25 rounded-lg disabled:opacity-40 cursor-pointer"
                  >
                    <HelpCircle className="w-4 h-4" />
                    Request More Evidence
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy || !admin}
                    onClick={() => void handleReviewDecision('rejected')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-red-300 bg-red-500/12 border border-red-500/35 hover:bg-red-500/25 rounded-lg disabled:opacity-40 cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" />
                    Reject Resolution
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* Document Version History & Replacement */}
        <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[#f5f5f2]">Document Versions</h2>
            {caseItem.status !== 'Resolved' && (
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#151924] hover:bg-white/[0.12] rounded-md cursor-pointer whitespace-nowrap">
                  {replacing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                  Replace Document
                  <input
                    type="file"
                    className="hidden"
                    accept=".pdf,.png,.jpg,.jpeg,.txt,.csv,.md,.json"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleReplaceFile(f, 'auto');
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 border border-white/10 hover:bg-white/[0.04] rounded-md cursor-pointer whitespace-nowrap">
                  Replace (.txt)
                  <input
                    type="file"
                    className="hidden"
                    accept=".txt,.csv,.md,.json"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleReplaceFile(f, 'deterministic');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          {loadingDetails ? (
            <div className="text-xs text-zinc-400 py-4">Loading document versions...</div>
          ) : (
            <div className="divide-y divide-white/[0.08]">
              {documents.map((doc) => (
                <div key={doc.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-zinc-500 shrink-0" />
                      <span className="text-sm font-medium text-[#f5f5f2] truncate">{doc.fileName}</span>
                    </div>
                    <span className="text-xs font-mono text-zinc-400 whitespace-nowrap">
                      v{doc.version} · {doc.docRole.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-400 font-mono">
                    Upload {formatUtcDateDisplay(doc.uploadDate)} · Expiry {doc.expiryDate ? formatUtcDateDisplay(doc.expiryDate) : 'missing'} · {doc.extractionMethod}
                  </div>
                  {doc.extractedExcerpt && (
                    <div className="text-xs text-zinc-400 line-clamp-2">{doc.extractedExcerpt}</div>
                  )}
                </div>
              ))}
              {documents.length === 0 && (
                <div className="text-xs text-zinc-400 py-4">No documents recorded yet.</div>
              )}
            </div>
          )}
        </section>

        {/* Resolution Submissions */}
        <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#f5f5f2]">Recorded Resolutions</h2>
          {loadingDetails ? (
            <div className="text-xs text-zinc-400 py-4">Loading resolutions...</div>
          ) : (
            <div className="divide-y divide-white/[0.08]">
              {resolutions.map((res) => (
                <div key={res.id} className="py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#f5f5f2]">{res.submitterName}</span>
                    <span className="font-mono text-zinc-400">
                      {res.decision.replace(/_/g, ' ')} · {formatTimestamp(res.createdAt)}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-400">
                    Action: {res.actionTaken.replace(/_/g, ' ')} · Evidence: {res.supportingDocSummary}
                  </div>
                  <p className="text-sm text-zinc-300 leading-relaxed">{res.explanation}</p>
                  {(res.reviewerName || res.reviewNotes) && (
                    <div className="text-xs text-zinc-400 bg-[#090b10] border border-white/10 rounded-md p-2.5">
                      <span className="font-medium">
                        {res.reviewerName ? `${res.reviewerName} (${res.decision.replace(/_/g, ' ')}): ` : `${res.decision.replace(/_/g, ' ')}: `}
                      </span>
                      {res.reviewNotes || 'No remarks.'}
                    </div>
                  )}
                </div>
              ))}
              {resolutions.length === 0 && (
                <div className="text-xs text-zinc-400 py-4">
                  No resolution recorded yet. Click "Record Resolution" to submit an explanation and supporting document.
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Immutable Audit History */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-zinc-400" />
          <h2 className="text-base font-semibold text-[#f5f5f2]">Immutable Audit History</h2>
        </div>
        {loadingDetails ? (
          <div className="text-xs text-zinc-400 py-4">Loading audit log...</div>
        ) : (
          <div className="divide-y divide-white/[0.08]">
            {auditLogs.map((entry) => (
              <div key={entry.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="text-xs text-[#f5f5f2]">
                    <span className="font-semibold">{entry.actorName}</span>{' '}
                    <span className="text-zinc-400">({entry.actorRole})</span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="font-mono text-zinc-300">{entry.action.replace(/_/g, ' ')}</span>
                    {entry.newStatus && (
                      <>
                        {' '}
                        <span aria-hidden="true">·</span>{' '}
                        <span className="font-mono text-zinc-400">
                          {entry.previousStatus ? `${entry.previousStatus} → ${entry.newStatus}` : entry.newStatus}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="text-xs text-zinc-400 leading-relaxed">{entry.details}</div>
                </div>
                <div className="text-xs font-mono text-zinc-500 whitespace-nowrap tabular-nums">
                  {formatTimestamp(entry.createdAt)}
                </div>
              </div>
            ))}
            {auditLogs.length === 0 && (
              <div className="text-xs text-zinc-400 py-4">No audit events recorded yet.</div>
            )}
          </div>
        )}
      </section>

      {showResolutionModal && user && (
        <RecordResolutionModal
          caseItem={caseItem}
          existingDocs={documents}
          user={user}
          onClose={() => setShowResolutionModal(false)}
          onSubmitted={async () => {
            setShowResolutionModal(false);
            onAuditEvent?.({
              category: 'approval_decision',
              module: 'VERITAS',
              action: 'resolution_submitted',
              entityRef: caseItem.caseNumber,
              orgId: caseItem.orgId,
              details: `Submitted resolution with supporting evidence on ${caseItem.caseNumber}; moved to Under Review.`,
            });
            await onRefreshCase();
            setActionSuccess('Resolution saved and case moved to Under Review pending human approval.');
          }}
        />
      )}
    </div>
  );
}
