import type {
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  ResearchRecord,
  SystemAuditEvent,
  VeritasCase,
} from '../types/aegis';

export const BACKUP_SCHEMA_VERSION = 'aegis-backup-v1';

export interface BackupPayload {
  organisations: Organisation[];
  veritasCases: VeritasCase[];
  regulusPolicies: RegulusPolicy[];
  complianceDeadlines: ComplianceDeadline[];
  researchRecords: ResearchRecord[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  systemAuditLogs: SystemAuditEvent[];
}

export interface AegisBackupEnvelope {
  schemaVersion: string;
  exportedAtUtc: string;
  orgScope: string;
  counts: {
    organisations: number;
    veritasCases: number;
    regulusPolicies: number;
    complianceDeadlines: number;
    researchRecords: number;
    regulatoryUpdates: number;
    systemAuditLogs: number;
    total: number;
  };
  sha256: string;
  payload: BackupPayload;
  integrityNote: string;
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback for older runtimes without SubtleCrypto (never used in Node 20+/modern browsers)
  throw new Error('SHA-256 Web Crypto API is unavailable in this environment.');
}

function serializeForChecksum(payload: BackupPayload): string {
  return JSON.stringify(payload);
}

export async function buildBackupEnvelope(
  payload: BackupPayload,
  orgScope = 'all'
): Promise<AegisBackupEnvelope> {
  const realPayload: BackupPayload = {
    organisations: payload.organisations,
    veritasCases: payload.veritasCases.filter((c) => c.dataOrigin === 'real'),
    regulusPolicies: payload.regulusPolicies.filter((p) => p.dataOrigin === 'real'),
    complianceDeadlines: payload.complianceDeadlines.filter((d) => d.dataOrigin === 'real'),
    researchRecords: payload.researchRecords,
    regulatoryUpdates: payload.regulatoryUpdates.filter((u) => u.dataOrigin === 'real'),
    systemAuditLogs: payload.systemAuditLogs,
  };

  const counts = {
    organisations: realPayload.organisations.length,
    veritasCases: realPayload.veritasCases.length,
    regulusPolicies: realPayload.regulusPolicies.length,
    complianceDeadlines: realPayload.complianceDeadlines.length,
    researchRecords: realPayload.researchRecords.length,
    regulatoryUpdates: realPayload.regulatoryUpdates.length,
    systemAuditLogs: realPayload.systemAuditLogs.length,
    total: 0,
  };
  counts.total =
    counts.organisations +
    counts.veritasCases +
    counts.regulusPolicies +
    counts.complianceDeadlines +
    counts.researchRecords +
    counts.regulatoryUpdates +
    counts.systemAuditLogs;

  const checksum = await sha256Hex(serializeForChecksum(realPayload));

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAtUtc: new Date().toISOString(),
    orgScope,
    counts,
    sha256: checksum,
    payload: realPayload,
    integrityNote:
      'SHA-256 checksum covers the exact exported JSON payload. Raw binary files are not stored in Firestore and are excluded from this backup.',
  };
}

export interface BackupVerificationResult {
  valid: boolean;
  checksumMatch: boolean;
  computedSha256: string;
  expectedSha256: string;
  error?: string;
  envelope?: AegisBackupEnvelope;
}

export async function verifyBackupEnvelope(rawJson: string): Promise<BackupVerificationResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      valid: false,
      checksumMatch: false,
      computedSha256: '',
      expectedSha256: '',
      error: 'Invalid JSON file. Could not parse backup contents.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      valid: false,
      checksumMatch: false,
      computedSha256: '',
      expectedSha256: '',
      error: 'Backup file structure is not an object.',
    };
  }

  const candidate = parsed as Partial<AegisBackupEnvelope>;
  if (candidate.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return {
      valid: false,
      checksumMatch: false,
      computedSha256: '',
      expectedSha256: candidate.sha256 || '',
      error: `Unsupported backup schema version: ${String(candidate.schemaVersion || 'missing')}. Expected ${BACKUP_SCHEMA_VERSION}.`,
    };
  }

  if (!candidate.payload || typeof candidate.payload !== 'object' || !candidate.sha256) {
    return {
      valid: false,
      checksumMatch: false,
      computedSha256: '',
      expectedSha256: candidate.sha256 || '',
      error: 'Backup envelope is missing required payload or SHA-256 checksum.',
    };
  }

  const payload = candidate.payload as BackupPayload;
  const requiredArrays: (keyof BackupPayload)[] = [
    'organisations',
    'veritasCases',
    'regulusPolicies',
    'complianceDeadlines',
    'researchRecords',
    'regulatoryUpdates',
    'systemAuditLogs',
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(payload[key])) {
      return {
        valid: false,
        checksumMatch: false,
        computedSha256: '',
        expectedSha256: candidate.sha256,
        error: `Backup payload is missing array "${key}".`,
      };
    }
  }

  const computed = await sha256Hex(serializeForChecksum(payload));
  const match = computed === candidate.sha256;

  return {
    valid: match,
    checksumMatch: match,
    computedSha256: computed,
    expectedSha256: candidate.sha256,
    error: match
      ? undefined
      : 'Checksum mismatch! This backup file appears modified or corrupted after export.',
    envelope: candidate as AegisBackupEnvelope,
  };
}

export interface BackupDiffSummary {
  newOrgs: number;
  newPolicies: number;
  newDeadlines: number;
  newRegulatoryUpdates: number;
  skippedExisting: number;
}

export function computeBackupDiff(
  incoming: BackupPayload,
  existing: {
    orgIds: Set<string>;
    policyIds: Set<string>;
    deadlineIds: Set<string>;
    regulatoryUpdateIds: Set<string>;
  }
): BackupDiffSummary {
  let skippedExisting = 0;
  let newOrgs = 0;
  let newPolicies = 0;
  let newDeadlines = 0;
  let newRegulatoryUpdates = 0;

  for (const o of incoming.organisations) {
    if (existing.orgIds.has(o.id)) skippedExisting += 1;
    else newOrgs += 1;
  }
  for (const p of incoming.regulusPolicies) {
    if (existing.policyIds.has(p.id)) skippedExisting += 1;
    else newPolicies += 1;
  }
  for (const d of incoming.complianceDeadlines) {
    if (existing.deadlineIds.has(d.id)) skippedExisting += 1;
    else newDeadlines += 1;
  }
  for (const u of incoming.regulatoryUpdates) {
    if (existing.regulatoryUpdateIds.has(u.id)) skippedExisting += 1;
    else newRegulatoryUpdates += 1;
  }

  return { newOrgs, newPolicies, newDeadlines, newRegulatoryUpdates, skippedExisting };
}

export function downloadBackupFile(envelope: AegisBackupEnvelope): void {
  const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = envelope.exportedAtUtc.replace(/[:.]/g, '-');
  a.href = url;
  a.download = `aegis-backup-${stamp}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
