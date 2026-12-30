import { useState } from 'react';
import { AlertCircle, CheckCircle2, FileUp, Loader2, ShieldAlert, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  FIELD_LIMITS,
  type CaseDocument,
  type ResolutionAction,
  type VeritasCase,
} from '../types/aegis';
import { computeFileSha256, extractDocumentViaServer, validateUploadFile } from '../lib/aegisApi';
import { detectDuplicateDocument, getTodayUtcIso } from '../lib/veritasEngine';
import { recordCaseResolution } from '../lib/veritasStore';

interface RecordResolutionModalProps {
  caseItem: VeritasCase;
  existingDocs: CaseDocument[];
  user: User;
  onClose: () => void;
  onSubmitted: () => Promise<void>;
}

export function RecordResolutionModal({
  caseItem,
  existingDocs,
  user,
  onClose,
  onSubmitted,
}: RecordResolutionModalProps) {
  const [actionTaken, setActionTaken] = useState<ResolutionAction>(
    caseItem.status === 'Needs More Evidence'
      ? 'provide_clarification'
      : caseItem.category === 'expired_document'
        ? 'replace_document'
        : 'submit_addendum'
  );
  const [explanation, setExplanation] = useState('');
  const [selectedFile, setSelectedFile] = useState<{
    fileName: string;
    mimeType: string;
    fileSize: number;
    uploadDate: string;
    expiryDate: string;
    extractedLocation: string;
    extractedExcerpt: string;
    extractionMethod: 'gemini_api' | 'deterministic_parser';
    sha256: string;
  } | null>(null);
  const [manualExpiry, setManualExpiry] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [duplicateNote, setDuplicateNote] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  async function handleFileSelect(file: File, mode: 'auto' | 'deterministic') {
    const fileErr = validateUploadFile(file);
    if (fileErr) {
      setExtractError(fileErr);
      return;
    }

    setExtracting(true);
    setExtractError('');
    setDuplicateNote('');
    try {
      const hash = await computeFileSha256(file);
      const dup = detectDuplicateDocument(hash, existingDocs);
      if (dup) {
        setDuplicateNote(
          `Notice: identical file content already exists as "${dup.fileName}" (v${dup.version}). Ensure you are attaching new corroborating evidence.`
        );
      }

      let extracted: {
        detectedLocation: string;
        expiryDate: string;
        summaryExcerpt: string;
        locationExcerpt: string;
        expiryExcerpt: string;
        extractionMethod: 'gemini_api' | 'deterministic_parser';
      };

      try {
        extracted = await extractDocumentViaServer(file, mode);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Extraction failed.';
        setExtractError(
          `${msg} You can still attach this document metadata by entering the expiry/location manually below, or use Parse Text for .txt/.csv/.md files.`
        );
        setSelectedFile({
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          fileSize: file.size,
          uploadDate: getTodayUtcIso(),
          expiryDate: manualExpiry,
          extractedLocation: manualLocation,
          extractedExcerpt: `Attached supporting file: ${file.name} (${file.size} bytes). Automated extraction returned an error and requires manual review.`,
          extractionMethod: 'deterministic_parser',
          sha256: hash,
        });
        return;
      }

      setManualExpiry(extracted.expiryDate || '');
      setManualLocation(extracted.detectedLocation || '');
      setSelectedFile({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        uploadDate: getTodayUtcIso(),
        expiryDate: extracted.expiryDate || '',
        extractedLocation: extracted.detectedLocation || '',
        extractedExcerpt:
          [extracted.locationExcerpt, extracted.expiryExcerpt, extracted.summaryExcerpt]
            .filter(Boolean)
            .join(' — ')
            .slice(0, 1200) || `Supporting document uploaded: ${file.name}`,
        extractionMethod: extracted.extractionMethod,
        sha256: hash,
      });
    } finally {
      setExtracting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError('');

    if (explanation.trim().length < FIELD_LIMITS.explanationMin) {
      setSubmitError(
        `Please enter a resolution explanation of at least ${FIELD_LIMITS.explanationMin} characters.`
      );
      return;
    }
    if (!selectedFile) {
      setSubmitError(
        'A supporting evidence document is required before submitting a resolution for review.'
      );
      return;
    }

    setSubmitting(true);
    try {
      await recordCaseResolution({
        user,
        caseItem,
        actionTaken,
        explanation,
        supportingFile: {
          ...selectedFile,
          expiryDate: manualExpiry || selectedFile.expiryDate,
          extractedLocation: manualLocation || selectedFile.extractedLocation,
        },
      });
      await onSubmitted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save resolution.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-[#0f1116] border border-white/12 rounded-xl w-full max-w-2xl my-8 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2 className="text-lg font-semibold text-[#f5f5f2]">Record Resolution</h2>
            <div className="text-xs font-mono text-zinc-400 mt-0.5">
              {caseItem.caseNumber} · Current status: {caseItem.status}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-zinc-400 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#090b10] border border-white/10 rounded-lg p-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-zinc-400">Original Claim</div>
              <div className="text-sm font-medium text-[#f5f5f2]">{caseItem.claimValue}</div>
              <div className="text-xs text-zinc-400">{caseItem.claimSource}</div>
            </div>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-zinc-400">Contradictory Evidence</div>
              <div className="text-sm font-medium text-[#f5f5f2]">{caseItem.evidenceValue}</div>
              <div className="text-xs text-zinc-400">{caseItem.evidenceSource}</div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 text-xs text-[#c4daff] bg-[#1d4fd6]/15 border border-[#60a5fa]/35 rounded-lg p-3">
            <ShieldAlert className="w-4 h-4 text-[#7da8ff] shrink-0 mt-0.5" />
            <span>
              Submitting this form moves the case to <strong>Under Review</strong> and writes an immutable audit log entry. It will not be marked <strong>Resolved</strong> until a human reviewer approves the supporting evidence.
            </span>
          </div>

          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <span>Corrective Action Taken</span>
            <select
              value={actionTaken}
              onChange={(e) => setActionTaken(e.target.value as ResolutionAction)}
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg bg-[#0b0e15]"
            >
              <option value="correct_profile">Correct Business Profile Record</option>
              <option value="replace_document">Replace Conflicting or Expired Document</option>
              <option value="submit_addendum">Submit Official Branch / Lease Addendum</option>
              <option value="provide_clarification">Provide Clarification & Additional Evidence</option>
              <option value="dispute_flag">Escalate / Dispute Flagged Discrepancy</option>
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium text-zinc-300">
            <div className="flex items-center justify-between">
              <span>Resolution Explanation (required)</span>
              <span className="font-mono text-zinc-500">
                {explanation.trim().length} / {FIELD_LIMITS.explanationMax}
              </span>
            </div>
            <textarea
              rows={4}
              maxLength={FIELD_LIMITS.explanationMax}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="Explain the root cause of the discrepancy, which official record applies, and what evidence is attached."
              className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
              required
            />
          </label>

          <div className="space-y-3 border border-white/10 rounded-lg p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#f5f5f2]">
                  Supporting Document Upload (required)
                </div>
                <div className="text-xs text-zinc-400">
                  Max 10 MB · {ALLOWED_UPLOAD_EXTENSIONS.join(', ')}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] rounded-lg cursor-pointer whitespace-nowrap">
                  <FileUp className="w-3.5 h-3.5" />
                  Upload File
                  <input
                    type="file"
                    className="hidden"
                    accept={ALLOWED_UPLOAD_EXTENSIONS.join(',')}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleFileSelect(f, 'auto');
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/20 hover:bg-white/[0.08] rounded-lg cursor-pointer whitespace-nowrap">
                  Parse Text
                  <input
                    type="file"
                    className="hidden"
                    accept=".txt,.csv,.md,.json,.log"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleFileSelect(f, 'deterministic');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {extracting && (
              <div className="flex items-center gap-2 text-xs text-[#7da8ff]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Checking hash, duplicate status, and extracting compliance fields...
              </div>
            )}

            {duplicateNote && (
              <div className="flex items-start gap-2 text-xs text-amber-200 bg-amber-500/12 border border-amber-500/35 rounded-lg p-2.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{duplicateNote}</span>
              </div>
            )}

            {extractError && (
              <div className="flex items-start gap-2 text-xs text-amber-200 bg-amber-500/12 border border-amber-500/35 rounded-lg p-2.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{extractError}</span>
              </div>
            )}

            {selectedFile && !extracting && (
              <div className="space-y-3 pt-2 border-t border-white/10">
                <div className="flex items-center gap-2 text-xs text-emerald-300 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {selectedFile.fileName} · {(selectedFile.fileSize / 1024).toFixed(1)} KB · SHA-256 {selectedFile.sha256.slice(0, 12)}…
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1 text-xs font-medium text-zinc-400">
                    <span>Extracted / Confirmed Location</span>
                    <input
                      value={manualLocation}
                      onChange={(e) => setManualLocation(e.target.value)}
                      placeholder="e.g., Karnataka"
                      className="w-full px-3 py-1.5 text-sm border border-white/10 rounded-lg"
                    />
                  </label>
                  <label className="block space-y-1 text-xs font-medium text-zinc-400">
                    <span>Document Expiry Date (UTC)</span>
                    <input
                      type="date"
                      value={manualExpiry}
                      onChange={(e) => setManualExpiry(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-white/10 rounded-lg font-mono"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {submitError && (
            <div className="px-4 py-3 text-sm text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
              {submitError}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-zinc-300 hover:bg-white/[0.08] rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || extracting}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit for Human Review'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
