import { useRef, useState } from 'react';
import {
  CheckCircle2,
  DatabaseBackup,
  Download,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  BackupManifest,
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  ResearchRecord,
  SystemAuditEvent,
  VeritasCase,
} from '../types/aegis';
import {
  buildBackupEnvelope,
  computeBackupDiff,
  downloadBackupFile,
  verifyBackupEnvelope,
  type AegisBackupEnvelope,
  type BackupDiffSummary,
  type BackupVerificationResult,
} from '../lib/backupManager';
import { formatTimestamp, type RestoreOutcome } from '../lib/veritasStore';

interface BackupRecoveryPanelProps {
  user: User | null;
  orgScope: string;
  organisations: Organisation[];
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  deadlines: ComplianceDeadline[];
  researchRecords: ResearchRecord[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  systemAuditLogs: SystemAuditEvent[];
  backupManifests: BackupManifest[];
  onRecordManifest: (envelope: AegisBackupEnvelope) => Promise<void>;
  onExecuteRestore: (envelope: AegisBackupEnvelope) => Promise<RestoreOutcome>;
  onRequireAuth: () => void;
}

export function BackupRecoveryPanel({
  user,
  orgScope,
  organisations,
  cases,
  policies,
  deadlines,
  researchRecords,
  regulatoryUpdates,
  systemAuditLogs,
  backupManifests,
  onRecordManifest,
  onExecuteRestore,
  onRequireAuth,
}: BackupRecoveryPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [creating, setCreating] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [verifiedBackup, setVerifiedBackup] = useState<BackupVerificationResult | null>(null);
  const [diffSummary, setDiffSummary] = useState<BackupDiffSummary | null>(null);
  const [restoreOutcome, setRestoreOutcome] = useState<RestoreOutcome | null>(null);

  async function handleExportBackup() {
    setError('');
    setMessage('');
    setCreating(true);
    try {
      const envelope = await buildBackupEnvelope(
        {
          organisations,
          veritasCases: cases,
          regulusPolicies: policies,
          complianceDeadlines: deadlines,
          researchRecords,
          regulatoryUpdates,
          systemAuditLogs,
        },
        orgScope
      );
      downloadBackupFile(envelope);
      if (user) {
        await onRecordManifest(envelope);
      }
      setMessage(
        `Backup exported (${envelope.counts.total} real records) with SHA-256 ${envelope.sha256.slice(0, 16)}….`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setCreating(false);
    }
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setMessage('');
    setRestoreOutcome(null);
    setVerifying(true);
    try {
      const raw = await file.text();
      const result = await verifyBackupEnvelope(raw);
      setVerifiedBackup(result);
      if (result.valid && result.envelope) {
        const diff = computeBackupDiff(result.envelope.payload, {
          orgIds: new Set(organisations.map((o) => o.id)),
          policyIds: new Set(policies.map((p) => p.id)),
          deadlineIds: new Set(deadlines.map((d) => d.id)),
          regulatoryUpdateIds: new Set(regulatoryUpdates.map((u) => u.id)),
        });
        setDiffSummary(diff);
        setMessage('SHA-256 integrity checksum verified. Review dry-run diff before restoring.');
      } else {
        setDiffSummary(null);
        setError(result.error || 'Backup verification failed.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify backup file.');
    } finally {
      setVerifying(false);
    }
  }

  async function handleRestore() {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!verifiedBackup?.valid || !verifiedBackup.envelope) return;
    setError('');
    setRestoring(true);
    try {
      const outcome = await onExecuteRestore(verifiedBackup.envelope);
      setRestoreOutcome(outcome);
      setMessage(
        `Non-destructive restore completed: ${outcome.restoredOrgs} org(s), ${outcome.restoredPolicies} policy(ies), ${outcome.restoredDeadlines} deadline(s), ${outcome.restoredUpdates} update(s) restored; ${outcome.skippedExisting} skipped.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setRestoring(false);
    }
  }

  return (
    <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <DatabaseBackup className="w-5 h-5 text-zinc-300 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-[#f5f5f2]">
              Backup, Recovery & Integrity Protection
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Exports real Firestore records with a SHA-256 checksum manifest, detects tampering on import, previews changes, and restores missing items non-destructively (immutable audit trails are never overwritten). Raw binary files are not stored in Firestore.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleExportBackup()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            Create & Download Backup
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleFileSelected(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={verifying}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg cursor-pointer"
          >
            {verifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Verify / Restore File
          </button>
        </div>
      </div>

      {error && (
        <div className="px-3 py-2 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg">
          {error}
        </div>
      )}
      {message && (
        <div className="px-3 py-2 text-xs text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 rounded-lg">
          {message}
        </div>
      )}

      {verifiedBackup && verifiedBackup.valid && diffSummary && (
        <div className="p-4 bg-[#090b10] border border-white/10 rounded-xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
              <ShieldCheck className="w-4 h-4" />
              Checksum Verified ({verifiedBackup.computedSha256.slice(0, 24)}…)
            </div>
            <button
              type="button"
              disabled={restoring}
              onClick={() => void handleRestore()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {restoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
              Execute Safe Restore
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div className="bg-[#0b0e15] border border-white/10 rounded-lg p-2.5">
              <div className="text-zinc-400">New Orgs</div>
              <div className="font-mono font-semibold text-[#f5f5f2]">{diffSummary.newOrgs}</div>
            </div>
            <div className="bg-[#0b0e15] border border-white/10 rounded-lg p-2.5">
              <div className="text-zinc-400">New Policies</div>
              <div className="font-mono font-semibold text-[#f5f5f2]">{diffSummary.newPolicies}</div>
            </div>
            <div className="bg-[#0b0e15] border border-white/10 rounded-lg p-2.5">
              <div className="text-zinc-400">New Deadlines</div>
              <div className="font-mono font-semibold text-[#f5f5f2]">{diffSummary.newDeadlines}</div>
            </div>
            <div className="bg-[#0b0e15] border border-white/10 rounded-lg p-2.5">
              <div className="text-zinc-400">New Reg Updates</div>
              <div className="font-mono font-semibold text-[#f5f5f2]">{diffSummary.newRegulatoryUpdates}</div>
            </div>
            <div className="bg-[#0b0e15] border border-white/10 rounded-lg p-2.5">
              <div className="text-zinc-400">Already Exists</div>
              <div className="font-mono font-semibold text-zinc-400">{diffSummary.skippedExisting}</div>
            </div>
          </div>
          {restoreOutcome && restoreOutcome.errors.length > 0 && (
            <div className="text-xs text-red-300 space-y-1">
              <div className="font-semibold">Some records could not be restored:</div>
              <ul className="list-disc list-inside">
                {restoreOutcome.errors.slice(0, 5).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Backup Manifest Ledger */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          Backup Integrity Ledger ({backupManifests.length})
        </div>
        <div className="overflow-x-auto border border-white/10 rounded-lg">
          <table className="w-full text-left border-collapse min-w-[600px]">
            <thead>
              <tr className="border-b border-white/10 bg-[#090b10] text-[11px] font-medium text-zinc-400">
                <th className="px-3.5 py-2">Exported (UTC)</th>
                <th className="px-3.5 py-2">Scope</th>
                <th className="px-3.5 py-2">Records</th>
                <th className="px-3.5 py-2">SHA-256 Digest</th>
                <th className="px-3.5 py-2">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.09] text-xs">
              {backupManifests.map((m) => (
                <tr key={m.id}>
                  <td className="px-3.5 py-2 font-mono text-zinc-400 whitespace-nowrap">{formatTimestamp(m.createdAt)}</td>
                  <td className="px-3.5 py-2 text-zinc-300">{m.orgScope}</td>
                  <td className="px-3.5 py-2 font-mono text-[#f5f5f2]">{m.totalRecords}</td>
                  <td className="px-3.5 py-2 font-mono text-zinc-400">{m.sha256.slice(0, 18)}…</td>
                  <td className="px-3.5 py-2 text-zinc-400">{m.summaryText}</td>
                </tr>
              ))}
              {backupManifests.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3.5 py-6 text-center text-xs text-zinc-400">
                    No backup manifests recorded yet. Export a backup above to record its SHA-256 integrity checksum.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
