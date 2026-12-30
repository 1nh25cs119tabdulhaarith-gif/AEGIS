import { useMemo, useRef, useState } from 'react';
import { FileUp, Loader2, X, AlertCircle, CheckCircle2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  compareLocations,
  evaluateDocumentExpiry,
  formatUtcDateDisplay,
  getTodayUtcIso,
} from '../lib/veritasEngine';
import { computeFileSha256, extractDocumentViaServer } from '../lib/aegisApi';
import { createVeritasCase } from '../lib/veritasStore';
import type { SeverityLevel, VeritasCase, VeritasCategory } from '../types/aegis';

interface NewCaseModalProps {
  user: User;
  activeOrgId?: string;
  onClose: () => void;
  onCreated: (createdCase: VeritasCase) => Promise<void>;
}

export function NewCaseModal({ user, activeOrgId, onClose, onCreated }: NewCaseModalProps) {
  const draftCaseIdRef = useRef(
    `case-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`.replace(/[^a-zA-Z0-9_-]/g, '')
  );
  const draftCaseNumberRef = useRef(
    `VRT-${new Date().getUTCFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`
  );
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<VeritasCategory>('location_mismatch');
  const [severity, setSeverity] = useState<SeverityLevel>('high');
  const [entityName, setEntityName] = useState('');
  const [claimField, setClaimField] = useState('Registered Business State');
  const [claimValue, setClaimValue] = useState('Karnataka');
  const [claimSource, setClaimSource] = useState('Business Profile · Master Entity Registry');
  const [claimExcerpt, setClaimExcerpt] = useState('');
  const [evidenceField, setEvidenceField] = useState('Leased Premises State');
  const [evidenceValue, setEvidenceValue] = useState('');
  const [evidenceSource, setEvidenceSource] = useState('');
  const [evidenceExcerpt, setEvidenceExcerpt] = useState('');
  const [uploadDate, setUploadDate] = useState(getTodayUtcIso());
  const [expiryDate, setExpiryDate] = useState('');
  const [referenceDate, setReferenceDate] = useState('2026-12-24');
  const [documentName, setDocumentName] = useState('');
  const [mimeType, setMimeType] = useState('application/pdf');
  const [fileSize, setFileSize] = useState(0);
  const [sha256, setSha256] = useState('');
  const [extractionMethod, setExtractionMethod] = useState<'gemini_api' | 'deterministic_parser'>('deterministic_parser');

  const [extracting, setExtracting] = useState(false);
  const [extractStatus, setExtractStatus] = useState('');
  const [extractError, setExtractError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const liveLocation = useMemo(
    () =>
      compareLocations({
        profileLocation: claimValue,
        documentLocation: evidenceValue,
        profileSource: claimSource || 'Business Profile',
        documentSource: evidenceSource || documentName || 'Uploaded Document',
      }),
    [claimValue, evidenceValue, claimSource, evidenceSource, documentName]
  );

  const liveExpiry = useMemo(
    () =>
      evaluateDocumentExpiry({
        uploadDate,
        expiryDate,
        referenceDate,
        requiresExpiry: category === 'expired_document',
      }),
    [uploadDate, expiryDate, referenceDate, category]
  );

  function applyCaseAPreset() {
    setCategory('location_mismatch');
    setSeverity('high');
    setTitle('Business Location Mismatch — Karnataka vs Maharashtra');
    setEntityName('Meridian Retail Operations Pvt Ltd');
    setClaimField('Registered Business State');
    setClaimValue('Karnataka');
    setClaimSource('Business Profile · Master Entity Registry');
    setClaimExcerpt('Registered office declared in Bengaluru, Karnataka 560038.');
    setEvidenceField('Leased Premises State');
    setEvidenceValue('Maharashtra');
    setEvidenceSource('Commercial Lease Agreement (lease_mh_2026.pdf)');
    setEvidenceExcerpt('Schedule A Premises: Unit 402, Lower Parel, Mumbai, Maharashtra 400013.');
    setUploadDate('2026-12-24');
    setExpiryDate('2028-06-30');
    setReferenceDate('2026-12-24');
    setDocumentName('lease_mh_2026.pdf');
    setSha256('case-a-preset-check-hash');
    setExtractStatus('Loaded Case A parameters. Review neutral comparison below and save.');
    setExtractError('');
  }

  function applyCaseBPreset() {
    setCategory('expired_document');
    setSeverity('high');
    setTitle('Expired Trade License — Upload 24 Dec 2026 / Expiry 30 Nov 2025');
    setEntityName('Deccan Industrial Supply LLP');
    setClaimField('Document Validity Requirement');
    setClaimValue('Valid active license required on 24 Dec 2026');
    setClaimSource('Compliance Onboarding Policy');
    setClaimExcerpt('Uploaded statutory license must carry an expiry date on or after evaluation date.');
    setEvidenceField('Document Expiry Date');
    setEvidenceValue('2025-11-30');
    setEvidenceSource('Trade License Certificate (license_expired_2025.pdf)');
    setEvidenceExcerpt('Valid Through: 30 November 2025. Uploaded on: 24 December 2026.');
    setUploadDate('2026-12-24');
    setExpiryDate('2025-11-30');
    setReferenceDate('2026-12-24');
    setDocumentName('license_expired_2025.pdf');
    setSha256('case-b-preset-check-hash');
    setExtractStatus('Loaded Case B parameters. Validity evaluated strictly from expiry date in UTC.');
    setExtractError('');
  }

  async function handleFileUpload(file: File, mode: 'auto' | 'deterministic') {
    setExtracting(true);
    setExtractError('');
    setExtractStatus('');
    try {
      const [hash, extracted] = await Promise.all([
        computeFileSha256(file),
        extractDocumentViaServer(file, mode),
      ]);
      setDocumentName(file.name);
      setMimeType(file.type || 'application/octet-stream');
      setFileSize(file.size);
      setSha256(hash);
      setExtractionMethod(extracted.extractionMethod);
      setEvidenceSource(`${extracted.documentType} (${file.name})`);
      if (extracted.entityName && !entityName) setEntityName(extracted.entityName);
      if (extracted.detectedLocation) {
        setEvidenceValue(extracted.detectedLocation);
      }
      if (extracted.expiryDate) {
        setExpiryDate(extracted.expiryDate);
        if (category === 'expired_document') {
          setEvidenceValue(extracted.expiryDate);
        }
      }
      setEvidenceExcerpt(
        [extracted.locationExcerpt, extracted.expiryExcerpt, extracted.summaryExcerpt]
          .filter(Boolean)
          .join(' — ')
          .slice(0, 750)
      );
      setExtractStatus(
        `Extracted via ${extracted.extractionMethod === 'gemini_api' ? 'server document analyzer' : 'deterministic text parser'}.`
      );
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Document extraction failed.');
    } finally {
      setExtracting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaveError('');
    if (title.trim().length < 3 || !entityName.trim() || !claimValue.trim() || !evidenceValue.trim()) {
      setSaveError('Title (min 3 characters), entity name, profile claim, and evidence value are required.');
      return;
    }
    setSaving(true);
    try {
      const createdCase = await createVeritasCase(user, {
        caseId: draftCaseIdRef.current,
        caseNumber: draftCaseNumberRef.current,
        title,
        category,
        severity,
        entityName,
        claimField,
        claimValue,
        claimSource,
        claimExcerpt,
        evidenceField,
        evidenceValue,
        evidenceSource: evidenceSource || documentName || 'Uploaded Document',
        evidenceExcerpt,
        uploadDate,
        expiryDate,
        referenceDate,
        documentName: documentName || 'uploaded_evidence.pdf',
        mimeType,
        fileSize,
        sha256: sha256 || `manual-${Date.now().toString(16)}`,
        extractionMethod,
        requiresExpiry: category === 'expired_document',
        ...(activeOrgId && activeOrgId !== 'all' ? { orgId: activeOrgId } : {}),
      });
      await onCreated(createdCase);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save verification case.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-[#0f1116] border border-white/12 rounded-xl w-full max-w-3xl my-8 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2 className="text-lg font-semibold text-[#f5f5f2]">New VERITAS Verification Check</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Saved as a real Firestore record starting in Pending status with full audit log.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-zinc-400 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6 max-h-[78vh] overflow-y-auto">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-zinc-400 mr-1">Load test scenario:</span>
            <button
              type="button"
              onClick={applyCaseAPreset}
              className="px-3 py-1.5 text-xs font-medium text-zinc-200 bg-[#161922] border border-white/10 hover:bg-white/10 rounded-md transition-colors cursor-pointer"
            >
              Case A: Karnataka vs Maharashtra
            </button>
            <button
              type="button"
              onClick={applyCaseBPreset}
              className="px-3 py-1.5 text-xs font-medium text-zinc-200 bg-[#161922] border border-white/10 hover:bg-white/10 rounded-md transition-colors cursor-pointer"
            >
              Case B: Upload 24 Dec 2026 / Expiry 30 Nov 2025
            </button>
          </div>

          <div className="border border-dashed border-white/20 rounded-xl p-4 bg-[#090b10] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-[#f5f5f2]">Extract Evidence From File</div>
                <div className="text-xs text-zinc-400">
                  Upload PDF/image/text to extract location and expiry date via server analyzer, or parse plain text locally.
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] rounded-lg cursor-pointer whitespace-nowrap">
                  <FileUp className="w-3.5 h-3.5" />
                  Extract File
                  <input
                    type="file"
                    className="hidden"
                    accept=".pdf,.png,.jpg,.jpeg,.txt,.csv,.md,.json"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileUpload(file, 'auto');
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
                      const file = e.target.files?.[0];
                      if (file) void handleFileUpload(file, 'deterministic');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>
            {extracting && (
              <div className="flex items-center gap-2 text-xs text-[#7da8ff]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Extracting fields and computing SHA-256 checksum...
              </div>
            )}
            {extractStatus && !extracting && (
              <div className="flex items-center gap-2 text-xs text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                {extractStatus}
              </div>
            )}
            {extractError && !extracting && (
              <div className="flex items-start gap-2 text-xs text-red-300">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{extractError}</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1 text-xs font-medium text-zinc-300 sm:col-span-2">
              <span>Case Title</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Registered state discrepancy on lease agreement"
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                required
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as VeritasCategory)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg bg-[#0b0e15]"
              >
                <option value="location_mismatch">Location Mismatch</option>
                <option value="expired_document">Expired Document</option>
                <option value="registration_gap">Registration Gap</option>
                <option value="identity_conflict">Identity Conflict</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Entity Name</span>
              <input
                value={entityName}
                onChange={(e) => setEntityName(e.target.value)}
                placeholder="Horizon Meridian Logistics Pvt Ltd"
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                required
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Severity</span>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg bg-[#0b0e15]"
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-white/10">
            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#f5f5f2]">Source A — Profile / Expected Claim</div>
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Claim Field</span>
                <input
                  value={claimField}
                  onChange={(e) => setClaimField(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Claim Value</span>
                <input
                  value={claimValue}
                  onChange={(e) => setClaimValue(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  required
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Claim Source</span>
                <input
                  value={claimSource}
                  onChange={(e) => setClaimSource(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Source Excerpt</span>
                <textarea
                  rows={2}
                  value={claimExcerpt}
                  onChange={(e) => setClaimExcerpt(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                />
              </label>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#f5f5f2]">Source B — Document Evidence</div>
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Evidence Field</span>
                <input
                  value={evidenceField}
                  onChange={(e) => setEvidenceField(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Extracted Value</span>
                <input
                  value={evidenceValue}
                  onChange={(e) => setEvidenceValue(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                  required
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Evidence Source</span>
                <input
                  value={evidenceSource}
                  onChange={(e) => setEvidenceSource(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-zinc-400">
                <span>Exact Quote / Excerpt</span>
                <textarea
                  rows={2}
                  value={evidenceExcerpt}
                  onChange={(e) => setEvidenceExcerpt(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-white/10">
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Upload Date (UTC)</span>
              <input
                type="date"
                value={uploadDate}
                onChange={(e) => setUploadDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg font-mono"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Document Expiry Date (UTC)</span>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg font-mono"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-zinc-300">
              <span>Evaluation Date (UTC)</span>
              <input
                type="date"
                value={referenceDate}
                onChange={(e) => setReferenceDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-white/10 rounded-lg font-mono"
              />
            </label>
          </div>

          <div className="rounded-lg bg-[#090b10] border border-white/10 p-4 space-y-2 text-xs text-zinc-300">
            <div className="font-semibold text-[#f5f5f2]">Live Engine Evaluation Preview</div>
            {category === 'location_mismatch' ? (
              <div>
                <span className="font-medium">
                  {liveLocation.hasMismatch ? 'Contradiction detected (neutral): ' : 'Location check: '}
                </span>
                {liveLocation.neutralFinding}
              </div>
            ) : (
              <div>
                <span className="font-medium">Expiry check ({formatUtcDateDisplay(liveExpiry.expiryIso)}): </span>
                {liveExpiry.summary}
              </div>
            )}
          </div>

          {saveError && (
            <div className="px-4 py-3 text-sm text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
              {saveError}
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
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving case...' : 'Save as Pending Case'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
