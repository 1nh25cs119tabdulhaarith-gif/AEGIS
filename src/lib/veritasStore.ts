import {
  collection,
  collectionGroup,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  db,
  handleFirestoreError,
  isUserAdmin,
  OperationType,
} from './firebase';
import {
  compareLocations,
  evaluateDocumentExpiry,
  getTodayUtcIso,
} from './veritasEngine';
import {
  FIELD_LIMITS,
  type AegisRole,
  type AuditLog,
  type BackupManifest,
  type CaseDocument,
  type ComplianceDeadline,
  type ConfidenceLevel,
  type DeadlineStatus,
  type DeadlineType,
  type Organisation,
  type OrgMembership,
  type RegulatoryChangeRecord,
  type RegulatoryChangeType,
  type RegulusAuditLog,
  type RegulusPolicy,
  type RegulusStatus,
  type ResearchRecord,
  type ResolutionAction,
  type ResolutionRecord,
  type SeverityLevel,
  type SystemAuditCategory,
  type SystemAuditEvent,
  type VerificationStatus,
  type VeritasCase,
  type VeritasCategory,
} from '../types/aegis';

function sanitizeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function clamp(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function formatActorName(user: User): string {
  return clamp(user.displayName || user.email?.split('@')[0] || 'Compliance User', 120);
}

export function toEpochMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'string') return Date.parse(ts) || 0;
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'seconds' in ts &&
    typeof (ts as { seconds: number }).seconds === 'number'
  ) {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

export function formatTimestamp(ts: unknown): string {
  const ms = toEpochMs(ts);
  if (!ms) return 'Pending timestamp';
  return (
    new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
    }).format(new Date(ms)) + ' UTC'
  );
}

export async function fetchVeritasCases(user: User): Promise<VeritasCase[]> {
  const path = 'veritas_cases';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(100));
    const snap = await getDocs(q);
    const byId = new Map<string, VeritasCase>();
    for (const d of snap.docs) {
      const raw = d.data() as Partial<VeritasCase>;
      const normalizedOrigin =
        String(raw.dataOrigin || 'real').trim().toLowerCase() === 'demo' ? 'demo' : 'real';
      const normalizedCase: VeritasCase = {
        id: d.id,
        ownerId: raw.ownerId || '',
        ...(raw.orgId ? { orgId: raw.orgId } : {}),
        caseNumber: raw.caseNumber || d.id,
        title: raw.title || 'Untitled Verification Case',
        category: raw.category || 'location_mismatch',
        dataOrigin: normalizedOrigin,
        severity: raw.severity || 'medium',
        status: raw.status || 'Pending',
        entityName: raw.entityName || 'Unknown Entity',
        claimField: raw.claimField || 'Claim',
        claimValue: raw.claimValue || '',
        claimSource: raw.claimSource || 'Profile Record',
        claimExcerpt: raw.claimExcerpt || '',
        evidenceField: raw.evidenceField || 'Evidence',
        evidenceValue: raw.evidenceValue || '',
        evidenceSource: raw.evidenceSource || 'Uploaded Document',
        evidenceExcerpt: raw.evidenceExcerpt || '',
        neutralFinding: raw.neutralFinding || '',
        uploadDate: raw.uploadDate || '',
        expiryDate: raw.expiryDate || '',
        referenceDate: raw.referenceDate || getTodayUtcIso(),
        validityStatus: raw.validityStatus || 'not_applicable',
        daysDelta: typeof raw.daysDelta === 'number' ? raw.daysDelta : 0,
        documentName: raw.documentName || '',
        documentVersion: typeof raw.documentVersion === 'number' ? raw.documentVersion : 1,
        supportingDocsCount:
          typeof raw.supportingDocsCount === 'number' ? raw.supportingDocsCount : 0,
        resolutionCount: typeof raw.resolutionCount === 'number' ? raw.resolutionCount : 0,
        isApproved: Boolean(raw.isApproved),
        approvedByUid: raw.approvedByUid || '',
        approvedByName: raw.approvedByName || '',
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt,
      };
      byId.set(d.id, normalizedCase);
    }
    return Array.from(byId.values()).sort(
      (a, b) => toEpochMs(b.updatedAt || b.createdAt) - toEpochMs(a.updatedAt || a.createdAt)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllUserDocuments(
  user: User
): Promise<Record<string, CaseDocument[]>> {
  const path = 'documents (collectionGroup)';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collectionGroup(db, 'documents'), limit(200))
      : query(collectionGroup(db, 'documents'), where('ownerId', '==', user.uid), limit(200));
    const snap = await getDocs(q);
    const grouped: Record<string, CaseDocument[]> = {};
    for (const d of snap.docs) {
      const item = { id: d.id, ...(d.data() as Omit<CaseDocument, 'id'>) };
      if (!grouped[item.caseId]) grouped[item.caseId] = [];
      grouped[item.caseId].push(item);
    }
    for (const key of Object.keys(grouped)) {
      grouped[key].sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
    }
    return grouped;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllUserAuditLogs(
  user: User
): Promise<Record<string, AuditLog[]>> {
  const path = 'audit_logs (collectionGroup)';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collectionGroup(db, 'audit_logs'), limit(250))
      : query(collectionGroup(db, 'audit_logs'), where('ownerId', '==', user.uid), limit(250));
    const snap = await getDocs(q);
    const grouped: Record<string, AuditLog[]> = {};
    for (const d of snap.docs) {
      const item = { id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) };
      if (!grouped[item.caseId]) grouped[item.caseId] = [];
      grouped[item.caseId].push(item);
    }
    for (const key of Object.keys(grouped)) {
      grouped[key].sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
    }
    return grouped;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchCaseDetails(caseId: string, user: User): Promise<{
  documents: CaseDocument[];
  resolutions: ResolutionRecord[];
  auditLogs: AuditLog[];
}> {
  const admin = isUserAdmin(user);
  const docsPath = `veritas_cases/${caseId}/documents`;
  const resPath = `veritas_cases/${caseId}/resolutions`;
  const auditPath = `veritas_cases/${caseId}/audit_logs`;

  const makeScopedQuery = (p: string) =>
    admin
      ? query(collection(db, p), orderBy('createdAt', 'desc'), limit(50))
      : query(collection(db, p), where('ownerId', '==', user.uid), limit(50));

  try {
    const [docsSnap, resSnap, auditSnap] = await Promise.all([
      getDocs(makeScopedQuery(docsPath)),
      getDocs(makeScopedQuery(resPath)),
      getDocs(makeScopedQuery(auditPath)),
    ]);

    return {
      documents: docsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CaseDocument, 'id'>) }))
        .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt)),
      resolutions: resSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ResolutionRecord, 'id'>) }))
        .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt)),
      auditLogs: auditSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
        .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt)),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, docsPath);
  }
}

export interface CreateVeritasCaseInput {
  caseId?: string;
  caseNumber?: string;
  title: string;
  category: VeritasCategory;
  severity: SeverityLevel;
  entityName: string;
  claimField: string;
  claimValue: string;
  claimSource: string;
  claimExcerpt: string;
  evidenceField: string;
  evidenceValue: string;
  evidenceSource: string;
  evidenceExcerpt: string;
  uploadDate: string;
  expiryDate: string;
  referenceDate?: string;
  documentName: string;
  mimeType?: string;
  fileSize?: number;
  sha256?: string;
  extractionMethod?: 'gemini_api' | 'deterministic_parser';
  requiresExpiry?: boolean;
  orgId?: string;
}

export async function createVeritasCase(
  user: User,
  input: CreateVeritasCaseInput
): Promise<VeritasCase> {
  const caseId = input.caseId ? input.caseId.replace(/[^a-zA-Z0-9_-]/g, '') : sanitizeId('case');
  const docId = input.caseId ? `doc-${caseId}` : sanitizeId('doc');
  const auditId = input.caseId ? `audit-${caseId}` : sanitizeId('audit');
  const caseNumber =
    input.caseNumber ||
    `VRT-${new Date().getUTCFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;
  const referenceDate = input.referenceDate || getTodayUtcIso();

  const expiryEval = evaluateDocumentExpiry({
    uploadDate: input.uploadDate || getTodayUtcIso(),
    expiryDate: input.expiryDate,
    referenceDate,
    requiresExpiry: input.requiresExpiry ?? input.category === 'expired_document',
  });

  const locEval = compareLocations({
    profileLocation: input.claimValue,
    documentLocation: input.evidenceValue,
    profileSource: input.claimSource,
    documentSource: input.evidenceSource,
  });

  const neutralFinding =
    input.category === 'location_mismatch'
      ? locEval.neutralFinding
      : input.category === 'expired_document'
        ? expiryEval.summary
        : `Discrepancy recorded between ${input.claimSource} (${input.claimValue}) and ${input.evidenceSource} (${input.evidenceValue}). VERITAS does not decide which record is authoritative; human review is required.`;

  const batch = writeBatch(db);
  const caseRef = doc(db, 'veritas_cases', caseId);
  const docRef = doc(db, 'veritas_cases', caseId, 'documents', docId);
  const auditRef = doc(db, 'veritas_cases', caseId, 'audit_logs', auditId);

  const casePayload: Record<string, unknown> = {
    ownerId: user.uid,
    caseNumber,
    title: clamp(input.title, FIELD_LIMITS.title),
    category: input.category,
    dataOrigin: 'real',
    severity: input.severity,
    status: 'Pending',
    entityName: clamp(input.entityName, FIELD_LIMITS.entityName),
    claimField: clamp(input.claimField, FIELD_LIMITS.field),
    claimValue: clamp(input.claimValue, FIELD_LIMITS.value),
    claimSource: clamp(input.claimSource, FIELD_LIMITS.source),
    claimExcerpt: clamp(input.claimExcerpt, FIELD_LIMITS.excerpt),
    evidenceField: clamp(input.evidenceField, FIELD_LIMITS.field),
    evidenceValue: clamp(input.evidenceValue, FIELD_LIMITS.value),
    evidenceSource: clamp(input.evidenceSource, FIELD_LIMITS.source),
    evidenceExcerpt: clamp(input.evidenceExcerpt, FIELD_LIMITS.excerpt),
    neutralFinding: clamp(neutralFinding, FIELD_LIMITS.neutralFinding),
    uploadDate: clamp(expiryEval.uploadIso || input.uploadDate, 32),
    expiryDate: clamp(expiryEval.expiryIso || input.expiryDate, 32),
    referenceDate: clamp(expiryEval.referenceIso, 32),
    validityStatus: expiryEval.validityStatus,
    daysDelta: expiryEval.daysDelta,
    documentName: clamp(input.documentName || 'evidence_document', 240),
    documentVersion: 1,
    supportingDocsCount: 0,
    resolutionCount: 0,
    isApproved: false,
    approvedByUid: '',
    approvedByName: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.orgId) casePayload.orgId = clamp(input.orgId, 128);

  batch.set(caseRef, casePayload);

  batch.set(docRef, {
    caseId,
    ownerId: user.uid,
    fileName: clamp(input.documentName || 'evidence_document', 240),
    mimeType: clamp(input.mimeType || 'application/octet-stream', 120),
    fileSize: Math.max(0, Math.round(input.fileSize || 0)),
    docRole: 'primary_evidence',
    version: 1,
    uploadDate: clamp(expiryEval.uploadIso || input.uploadDate, 32),
    expiryDate: clamp(expiryEval.expiryIso || input.expiryDate, 32),
    extractedLocation: clamp(
      input.category === 'location_mismatch' ? input.evidenceValue : '',
      240
    ),
    extractedExcerpt: clamp(input.evidenceExcerpt, FIELD_LIMITS.docExcerptMax),
    extractionMethod: input.extractionMethod || 'deterministic_parser',
    sha256: clamp(input.sha256 || `sha256-${Date.now().toString(16)}`, 64),
    createdAt: serverTimestamp(),
  });

  batch.set(auditRef, {
    caseId,
    ownerId: user.uid,
    actorName: formatActorName(user),
    actorRole: isUserAdmin(user) ? 'admin' : 'analyst',
    action: 'case_created',
    previousStatus: '',
    newStatus: 'Pending',
    details: clamp(
      `Created real case ${caseNumber} (${input.category}). ${neutralFinding}`,
      1200
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return {
      id: caseId,
      ownerId: user.uid,
      ...(input.orgId ? { orgId: clamp(input.orgId, 128) } : {}),
      caseNumber,
      title: clamp(input.title, FIELD_LIMITS.title),
      category: input.category,
      dataOrigin: 'real',
      severity: input.severity,
      status: 'Pending',
      entityName: clamp(input.entityName, FIELD_LIMITS.entityName),
      claimField: clamp(input.claimField, FIELD_LIMITS.field),
      claimValue: clamp(input.claimValue, FIELD_LIMITS.value),
      claimSource: clamp(input.claimSource, FIELD_LIMITS.source),
      claimExcerpt: clamp(input.claimExcerpt, FIELD_LIMITS.excerpt),
      evidenceField: clamp(input.evidenceField, FIELD_LIMITS.field),
      evidenceValue: clamp(input.evidenceValue, FIELD_LIMITS.value),
      evidenceSource: clamp(input.evidenceSource, FIELD_LIMITS.source),
      evidenceExcerpt: clamp(input.evidenceExcerpt, FIELD_LIMITS.excerpt),
      neutralFinding: clamp(neutralFinding, FIELD_LIMITS.neutralFinding),
      uploadDate: clamp(expiryEval.uploadIso || input.uploadDate, 32),
      expiryDate: clamp(expiryEval.expiryIso || input.expiryDate, 32),
      referenceDate: clamp(expiryEval.referenceIso, 32),
      validityStatus: expiryEval.validityStatus,
      daysDelta: expiryEval.daysDelta,
      documentName: clamp(input.documentName || 'evidence_document', 240),
      documentVersion: 1,
      supportingDocsCount: 0,
      resolutionCount: 0,
      isApproved: false,
      approvedByUid: '',
      approvedByName: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `veritas_cases/${caseId}`);
  }
}

export async function recordCaseResolution(params: {
  user: User;
  caseItem: VeritasCase;
  actionTaken: ResolutionAction;
  explanation: string;
  supportingFile: {
    fileName: string;
    mimeType: string;
    fileSize: number;
    uploadDate: string;
    expiryDate: string;
    extractedLocation: string;
    extractedExcerpt: string;
    extractionMethod: 'gemini_api' | 'deterministic_parser';
    sha256: string;
  };
}): Promise<void> {
  const { user, caseItem, actionTaken, explanation, supportingFile } = params;
  const trimmedExplanation = explanation.trim();
  if (trimmedExplanation.length < FIELD_LIMITS.explanationMin) {
    throw new Error(`Explanation must be at least ${FIELD_LIMITS.explanationMin} characters.`);
  }

  const docId = sanitizeId('sdoc');
  const resId = sanitizeId('res');
  const auditId = sanitizeId('audit');

  const batch = writeBatch(db);
  const caseRef = doc(db, 'veritas_cases', caseItem.id);
  const docRef = doc(db, 'veritas_cases', caseItem.id, 'documents', docId);
  const resRef = doc(db, 'veritas_cases', caseItem.id, 'resolutions', resId);
  const auditRef = doc(db, 'veritas_cases', caseItem.id, 'audit_logs', auditId);

  const nextVersion = caseItem.documentVersion + 1;

  batch.set(docRef, {
    caseId: caseItem.id,
    ownerId: user.uid,
    fileName: clamp(supportingFile.fileName, 240),
    mimeType: clamp(supportingFile.mimeType || 'application/octet-stream', 120),
    fileSize: Math.max(0, Math.round(supportingFile.fileSize)),
    docRole: 'supporting_resolution',
    version: nextVersion,
    uploadDate: clamp(supportingFile.uploadDate || getTodayUtcIso(), 32),
    expiryDate: clamp(supportingFile.expiryDate || '', 32),
    extractedLocation: clamp(supportingFile.extractedLocation || '', 240),
    extractedExcerpt: clamp(supportingFile.extractedExcerpt || '', FIELD_LIMITS.docExcerptMax),
    extractionMethod: supportingFile.extractionMethod,
    sha256: clamp(supportingFile.sha256, 64),
    createdAt: serverTimestamp(),
  });

  batch.set(resRef, {
    caseId: caseItem.id,
    ownerId: user.uid,
    submitterName: formatActorName(user),
    actionTaken,
    explanation: clamp(trimmedExplanation, FIELD_LIMITS.explanationMax),
    supportingDocIds: [docId],
    supportingDocSummary: clamp(supportingFile.fileName, 400),
    decision: 'submitted',
    reviewerUid: '',
    reviewerName: '',
    reviewNotes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(caseRef, {
    status: 'Under Review',
    supportingDocsCount: caseItem.supportingDocsCount + 1,
    resolutionCount: caseItem.resolutionCount + 1,
    isApproved: false,
    approvedByUid: '',
    approvedByName: '',
    updatedAt: serverTimestamp(),
  });

  batch.set(auditRef, {
    caseId: caseItem.id,
    ownerId: user.uid,
    actorName: formatActorName(user),
    actorRole: isUserAdmin(user) ? 'admin' : 'analyst',
    action: 'resolution_submitted',
    previousStatus: caseItem.status,
    newStatus: 'Under Review',
    details: clamp(
      `Recorded resolution (${actionTaken.replace(/_/g, ' ')}) with supporting file "${supportingFile.fileName}". Moved to Under Review pending human approval.`,
      1200
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `veritas_cases/${caseItem.id}`);
  }
}

export async function replaceCasePrimaryDocument(params: {
  user: User;
  caseItem: VeritasCase;
  activeSubmittedResolution?: ResolutionRecord;
  replacement: {
    fileName: string;
    mimeType: string;
    fileSize: number;
    uploadDate: string;
    expiryDate: string;
    extractedLocation: string;
    extractedExcerpt: string;
    extractionMethod: 'gemini_api' | 'deterministic_parser';
    sha256: string;
  };
}): Promise<void> {
  const { user, caseItem, replacement, activeSubmittedResolution } = params;
  const docId = sanitizeId('repl');
  const auditId = sanitizeId('audit');
  const nextVersion = caseItem.documentVersion + 1;
  const refDate = caseItem.referenceDate || getTodayUtcIso();

  const expiryEval = evaluateDocumentExpiry({
    uploadDate: replacement.uploadDate || getTodayUtcIso(),
    expiryDate: replacement.expiryDate,
    referenceDate: refDate,
    requiresExpiry: caseItem.category === 'expired_document',
  });

  const locValue = replacement.extractedLocation || caseItem.evidenceValue;
  const locEval = compareLocations({
    profileLocation: caseItem.claimValue,
    documentLocation: locValue,
    profileSource: caseItem.claimSource,
    documentSource: `${replacement.fileName} (v${nextVersion})`,
  });

  const neutralFinding =
    caseItem.category === 'location_mismatch'
      ? locEval.neutralFinding
      : caseItem.category === 'expired_document'
        ? expiryEval.summary
        : `Replaced primary evidence with ${replacement.fileName} (v${nextVersion}). ${expiryEval.summary}`;

  // If a document is replaced while Under Review, reset to Pending and supersede prior resolution
  // so stale explanations are never silently approved against new evidence.
  const nextStatus =
    caseItem.status === 'Rejected' ||
    caseItem.status === 'Under Review' ||
    caseItem.status === 'Needs More Evidence'
      ? 'Pending'
      : caseItem.status;

  const batch = writeBatch(db);
  const caseRef = doc(db, 'veritas_cases', caseItem.id);
  const docRef = doc(db, 'veritas_cases', caseItem.id, 'documents', docId);
  const auditRef = doc(db, 'veritas_cases', caseItem.id, 'audit_logs', auditId);

  batch.set(docRef, {
    caseId: caseItem.id,
    ownerId: user.uid,
    fileName: clamp(replacement.fileName, 240),
    mimeType: clamp(replacement.mimeType || 'application/octet-stream', 120),
    fileSize: Math.max(0, Math.round(replacement.fileSize)),
    docRole: 'replacement',
    version: nextVersion,
    uploadDate: clamp(expiryEval.uploadIso, 32),
    expiryDate: clamp(expiryEval.expiryIso, 32),
    extractedLocation: clamp(replacement.extractedLocation || '', 240),
    extractedExcerpt: clamp(replacement.extractedExcerpt || '', FIELD_LIMITS.docExcerptMax),
    extractionMethod: replacement.extractionMethod,
    sha256: clamp(replacement.sha256, 64),
    createdAt: serverTimestamp(),
  });

  if (activeSubmittedResolution && caseItem.status === 'Under Review') {
    const resRef = doc(db, 'veritas_cases', caseItem.id, 'resolutions', activeSubmittedResolution.id);
    batch.update(resRef, {
      decision: 'superseded',
      reviewNotes: clamp(
        `Superseded because primary evidence was replaced with "${replacement.fileName}" (v${nextVersion}). Submit a fresh resolution for the updated document.`,
        FIELD_LIMITS.reviewNotesMax
      ),
      updatedAt: serverTimestamp(),
    });
  }

  batch.update(caseRef, {
    evidenceValue: clamp(
      caseItem.category === 'location_mismatch'
        ? locValue
        : caseItem.category === 'expired_document'
          ? expiryEval.expiryIso || 'Missing expiry date'
          : locValue,
      FIELD_LIMITS.value
    ),
    evidenceSource: clamp(`${replacement.fileName} (v${nextVersion})`, FIELD_LIMITS.source),
    evidenceExcerpt: clamp(
      replacement.extractedExcerpt || caseItem.evidenceExcerpt,
      FIELD_LIMITS.excerpt
    ),
    neutralFinding: clamp(neutralFinding, FIELD_LIMITS.neutralFinding),
    uploadDate: clamp(expiryEval.uploadIso, 32),
    expiryDate: clamp(expiryEval.expiryIso, 32),
    referenceDate: clamp(expiryEval.referenceIso, 32),
    validityStatus: expiryEval.validityStatus,
    daysDelta: expiryEval.daysDelta,
    documentName: clamp(replacement.fileName, 240),
    documentVersion: nextVersion,
    supportingDocsCount: caseItem.supportingDocsCount + 1,
    status: nextStatus,
    isApproved: false,
    approvedByUid: '',
    approvedByName: '',
    updatedAt: serverTimestamp(),
  });

  batch.set(auditRef, {
    caseId: caseItem.id,
    ownerId: user.uid,
    actorName: formatActorName(user),
    actorRole: isUserAdmin(user) ? 'admin' : 'analyst',
    action: 'document_replaced',
    previousStatus: caseItem.status,
    newStatus: nextStatus,
    details: clamp(
      `Replaced document with "${replacement.fileName}" (v${nextVersion}). Recalculated validity: ${expiryEval.validityStatus} (expiry: ${expiryEval.expiryIso || 'missing'}).${activeSubmittedResolution ? ' Prior submitted resolution marked superseded.' : ''}`,
      1200
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `veritas_cases/${caseItem.id}`);
  }
}

export async function reviewCaseResolution(params: {
  user: User;
  caseItem: VeritasCase;
  latestResolution: ResolutionRecord;
  decision: 'approved' | 'rejected' | 'needs_more_evidence';
  reviewNotes: string;
}): Promise<void> {
  const { user, caseItem, latestResolution, decision, reviewNotes } = params;
  if (!isUserAdmin(user)) {
    throw new Error('Only an authorized reviewer/admin can record review decisions.');
  }
  if (
    (decision === 'rejected' || decision === 'needs_more_evidence') &&
    reviewNotes.trim().length < 5
  ) {
    throw new Error('Reviewer notes explaining the required action are mandatory.');
  }

  const auditId = sanitizeId('audit');
  const targetStatus =
    decision === 'approved'
      ? 'Resolved'
      : decision === 'needs_more_evidence'
        ? 'Needs More Evidence'
        : 'Rejected';
  const actorName = formatActorName(user);

  const batch = writeBatch(db);
  const caseRef = doc(db, 'veritas_cases', caseItem.id);
  const resRef = doc(db, 'veritas_cases', caseItem.id, 'resolutions', latestResolution.id);
  const auditRef = doc(db, 'veritas_cases', caseItem.id, 'audit_logs', auditId);

  batch.update(resRef, {
    decision,
    reviewerUid: user.uid,
    reviewerName: actorName,
    reviewNotes: clamp(reviewNotes, FIELD_LIMITS.reviewNotesMax),
    updatedAt: serverTimestamp(),
  });

  batch.update(caseRef, {
    status: targetStatus,
    isApproved: decision === 'approved',
    approvedByUid: decision === 'approved' ? user.uid : '',
    approvedByName: decision === 'approved' ? actorName : '',
    updatedAt: serverTimestamp(),
  });

  const actionLabel =
    decision === 'approved'
      ? 'resolution_approved'
      : decision === 'needs_more_evidence'
        ? 'more_evidence_requested'
        : 'resolution_rejected';

  batch.set(auditRef, {
    caseId: caseItem.id,
    ownerId: user.uid,
    actorName,
    actorRole: 'admin',
    action: actionLabel,
    previousStatus: caseItem.status,
    newStatus: targetStatus,
    details: clamp(
      `${targetStatus} — ${latestResolution.id}. ${reviewNotes.trim() || 'No additional reviewer remarks.'}`,
      1200
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `veritas_cases/${caseItem.id}`);
  }
}

export async function fetchRegulusPolicies(user: User): Promise<RegulusPolicy[]> {
  const path = 'regulus_policies';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(50))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RegulusPolicy, 'id'>) }))
      .sort((a, b) => toEpochMs(b.updatedAt) - toEpochMs(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createRegulusPolicy(
  user: User,
  input: {
    code: string;
    title: string;
    jurisdiction: string;
    country?: string;
    state?: string;
    industry?: string;
    requirementType?: 'mandatory' | 'recommendation';
    sourceUrl?: string;
    category: string;
    status: RegulusStatus;
    nextReviewDate: string;
    summary: string;
  }
): Promise<string> {
  const policyId = sanitizeId('pol');
  const auditId = sanitizeId('raudit');
  const path = `regulus_policies/${policyId}`;

  const batch = writeBatch(db);
  batch.set(doc(db, 'regulus_policies', policyId), {
    ownerId: user.uid,
    code: clamp(input.code.toUpperCase(), 40),
    title: clamp(input.title, 160),
    jurisdiction: clamp(input.jurisdiction, 120),
    country: clamp(input.country || 'India', 80),
    state: clamp(input.state || '', 80),
    industry: clamp(input.industry || 'General', 100),
    requirementType: input.requirementType || 'mandatory',
    sourceUrl: clamp(input.sourceUrl || '', 500),
    lastCheckedDate: getTodayUtcIso(),
    category: clamp(input.category, 80),
    status: input.status,
    nextReviewDate: clamp(input.nextReviewDate, 32),
    summary: clamp(input.summary, 800),
    dataOrigin: 'real',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'regulus_audit_logs', auditId), {
    policyId,
    ownerId: user.uid,
    actorName: formatActorName(user),
    action: 'policy_created',
    previousStatus: '',
    newStatus: input.status,
    details: clamp(`Created policy ${input.code.toUpperCase()}: ${input.title}`, 1200),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return policyId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateRegulusPolicyStatus(
  user: User,
  policy: RegulusPolicy,
  status: RegulusStatus,
  nextReviewDate: string,
  summary: string
): Promise<void> {
  const auditId = sanitizeId('raudit');
  const path = `regulus_policies/${policy.id}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'regulus_policies', policy.id), {
    status,
    nextReviewDate: clamp(nextReviewDate, 32),
    lastCheckedDate: getTodayUtcIso(),
    summary: clamp(summary, 800),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'regulus_audit_logs', auditId), {
    policyId: policy.id,
    ownerId: user.uid,
    actorName: formatActorName(user),
    action: 'policy_status_updated',
    previousStatus: policy.status,
    newStatus: status,
    details: clamp(`Updated ${policy.code} status from ${policy.status} to ${status}.`, 1200),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchRegulusAuditLogs(user: User): Promise<RegulusAuditLog[]> {
  const path = 'regulus_audit_logs';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RegulusAuditLog, 'id'>) }))
      .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchResearchRecords(user: User): Promise<ResearchRecord[]> {
  const path = 'research_records';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(50))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ResearchRecord, 'id'>) }))
      .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveResearchRecord(
  user: User,
  input: {
    query: string;
    country: string;
    state: string;
    industry: string;
    summaryMarkdown: string;
    citationUrls: string[];
    retrievedAt: string;
  }
): Promise<string> {
  const recordId = sanitizeId('resrec');
  const path = `research_records/${recordId}`;
  try {
    await setDoc(doc(db, 'research_records', recordId), {
      ownerId: user.uid,
      query: clamp(input.query, 500),
      country: clamp(input.country, 80),
      state: clamp(input.state, 80),
      industry: clamp(input.industry, 100),
      summaryMarkdown: clamp(input.summaryMarkdown, 12000),
      citationsCount: Math.min(input.citationUrls.length, 50),
      citationUrls: input.citationUrls.slice(0, 30).map((u) => clamp(u, 500)),
      retrievedAt: clamp(input.retrievedAt, 40),
      createdAt: serverTimestamp(),
    });
    return recordId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchOrganisations(user: User): Promise<Organisation[]> {
  const path = 'organisations';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(25))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Organisation, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createOrganisation(
  user: User,
  input: {
    name: string;
    jurisdiction: string;
    industry: string;
    state?: string;
    entityType?: string;
    annualTurnoverInr?: number;
    employeeCount?: number;
    exportsGoods?: boolean;
    handlesFood?: boolean;
    hasPhysicalPremises?: boolean;
  }
): Promise<string> {
  const orgId = sanitizeId('org');
  const path = `organisations/${orgId}`;
  const payload: Record<string, unknown> = {
    ownerId: user.uid,
    name: clamp(input.name, 160),
    jurisdiction: clamp(input.jurisdiction, 120),
    industry: clamp(input.industry, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.state) payload.state = clamp(input.state, 80);
  if (input.entityType) payload.entityType = clamp(input.entityType, 60);
  if (typeof input.annualTurnoverInr === 'number' && Number.isFinite(input.annualTurnoverInr) && input.annualTurnoverInr >= 0) {
    payload.annualTurnoverInr = input.annualTurnoverInr;
  }
  if (typeof input.employeeCount === 'number' && Number.isFinite(input.employeeCount) && input.employeeCount >= 0) {
    payload.employeeCount = Math.floor(input.employeeCount);
  }
  if (typeof input.exportsGoods === 'boolean') payload.exportsGoods = input.exportsGoods;
  if (typeof input.handlesFood === 'boolean') payload.handlesFood = input.handlesFood;
  if (typeof input.hasPhysicalPremises === 'boolean') payload.hasPhysicalPremises = input.hasPhysicalPremises;

  try {
    await setDoc(doc(db, 'organisations', orgId), payload);
    return orgId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateOrganisation(
  user: User,
  orgId: string,
  input: {
    name?: string;
    jurisdiction?: string;
    industry?: string;
    state?: string;
    entityType?: string;
    annualTurnoverInr?: number;
    employeeCount?: number;
    exportsGoods?: boolean;
    handlesFood?: boolean;
    hasPhysicalPremises?: boolean;
    deadlineAlertDays?: number;
    retentionDays?: number;
    monitoredStates?: string[];
    autoNotifyHighRisk?: boolean;
  }
): Promise<void> {
  if (!user) throw new Error('Authentication required to update organisation.');
  const path = `organisations/${orgId}`;
  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof input.name === 'string') patch.name = clamp(input.name, 160);
  if (typeof input.jurisdiction === 'string') patch.jurisdiction = clamp(input.jurisdiction, 120);
  if (typeof input.industry === 'string') patch.industry = clamp(input.industry, 120);
  if (typeof input.state === 'string') patch.state = clamp(input.state, 80);
  if (typeof input.entityType === 'string') patch.entityType = clamp(input.entityType, 60);
  if (typeof input.annualTurnoverInr === 'number' && Number.isFinite(input.annualTurnoverInr) && input.annualTurnoverInr >= 0) {
    patch.annualTurnoverInr = input.annualTurnoverInr;
  }
  if (typeof input.employeeCount === 'number' && Number.isFinite(input.employeeCount) && input.employeeCount >= 0) {
    patch.employeeCount = Math.floor(input.employeeCount);
  }
  if (typeof input.exportsGoods === 'boolean') patch.exportsGoods = input.exportsGoods;
  if (typeof input.handlesFood === 'boolean') patch.handlesFood = input.handlesFood;
  if (typeof input.hasPhysicalPremises === 'boolean') patch.hasPhysicalPremises = input.hasPhysicalPremises;
  if (typeof input.deadlineAlertDays === 'number' && Number.isFinite(input.deadlineAlertDays)) {
    patch.deadlineAlertDays = Math.min(90, Math.max(1, Math.floor(input.deadlineAlertDays)));
  }
  if (typeof input.retentionDays === 'number' && Number.isFinite(input.retentionDays)) {
    patch.retentionDays = Math.min(3650, Math.max(30, Math.floor(input.retentionDays)));
  }
  if (Array.isArray(input.monitoredStates)) {
    patch.monitoredStates = input.monitoredStates.slice(0, 20).map((s) => clamp(s, 60)).filter(Boolean);
  }
  if (typeof input.autoNotifyHighRisk === 'boolean') {
    patch.autoNotifyHighRisk = input.autoNotifyHighRisk;
  }

  try {
    await updateDoc(doc(db, 'organisations', orgId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchComplianceDeadlines(user: User): Promise<ComplianceDeadline[]> {
  const path = 'compliance_deadlines';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ComplianceDeadline, 'id'>) }))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createComplianceDeadline(
  user: User,
  input: {
    title: string;
    authority: string;
    jurisdiction: string;
    dueDate: string;
    deadlineType: DeadlineType;
    notes: string;
    sourceUrl?: string;
  }
): Promise<string> {
  const deadlineId = sanitizeId('dl');
  const path = `compliance_deadlines/${deadlineId}`;
  const payload: Record<string, unknown> = {
    ownerId: user.uid,
    title: clamp(input.title, 160),
    authority: clamp(input.authority, 140),
    jurisdiction: clamp(input.jurisdiction || 'India', 120),
    dueDate: clamp(input.dueDate, 32),
    deadlineType: input.deadlineType,
    status: 'open',
    notes: clamp(input.notes, 800),
    dataOrigin: 'real',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.sourceUrl && input.sourceUrl.trim()) {
    payload.sourceUrl = clamp(input.sourceUrl, 500);
  }
  try {
    await setDoc(doc(db, 'compliance_deadlines', deadlineId), payload);
    return deadlineId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateComplianceDeadlineStatus(
  user: User,
  deadline: ComplianceDeadline,
  status: DeadlineStatus
): Promise<void> {
  if (!user) throw new Error('Authentication required to update deadline.');
  const path = `compliance_deadlines/${deadline.id}`;
  try {
    await updateDoc(doc(db, 'compliance_deadlines', deadline.id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateComplianceDeadline(
  user: User,
  deadlineId: string,
  patchInput: {
    status?: DeadlineStatus;
    dueDate?: string;
    deadlineType?: DeadlineType;
    notes?: string;
    sourceUrl?: string;
  }
): Promise<void> {
  if (!user) throw new Error('Authentication required to update deadline.');
  const path = `compliance_deadlines/${deadlineId}`;
  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patchInput.status) patch.status = patchInput.status;
  if (patchInput.dueDate !== undefined) patch.dueDate = clamp(patchInput.dueDate, 32);
  if (patchInput.deadlineType) patch.deadlineType = patchInput.deadlineType;
  if (patchInput.notes !== undefined) patch.notes = clamp(patchInput.notes, 800);
  if (patchInput.sourceUrl && patchInput.sourceUrl.trim()) {
    patch.sourceUrl = clamp(patchInput.sourceUrl, 500);
  }
  try {
    await updateDoc(doc(db, 'compliance_deadlines', deadlineId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function logSystemAuditEvent(
  user: User | null,
  input: {
    orgId?: string;
    category: SystemAuditCategory;
    module: string;
    action: string;
    actorRole: string;
    entityRef?: string;
    details: string;
  }
): Promise<string | null> {
  if (!user || !user.emailVerified) return null;
  const logId = sanitizeId('sysaud');
  const payload: Record<string, unknown> = {
    ownerId: user.uid,
    category: input.category,
    module: clamp(input.module, 40),
    action: clamp(input.action, 80),
    actorName: formatActorName(user),
    actorRole: clamp(input.actorRole || (isUserAdmin(user) ? 'super_admin' : 'compliance_officer'), 40),
    entityRef: clamp(input.entityRef || '', 128),
    details: clamp(input.details, 1200),
    createdAt: serverTimestamp(),
  };
  if (input.orgId && input.orgId !== 'all') {
    payload.orgId = clamp(input.orgId, 128);
  }
  try {
    await setDoc(doc(db, 'system_audit_logs', logId), payload);
    return logId;
  } catch (err) {
    // Non-blocking secondary audit write should not crash primary user action
    console.warn('System audit log write skipped:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function fetchSystemAuditLogs(user: User): Promise<SystemAuditEvent[]> {
  const path = 'system_audit_logs';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(150))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SystemAuditEvent, 'id'>) }))
      .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchRegulatoryUpdates(user: User): Promise<RegulatoryChangeRecord[]> {
  const path = 'regulatory_updates';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RegulatoryChangeRecord, 'id'>) }))
      .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveRegulatoryUpdate(
  user: User,
  input: {
    id?: string;
    title: string;
    authority: string;
    jurisdiction: string;
    country: string;
    state: string;
    industry: string;
    changeType: RegulatoryChangeType;
    publicationDate: string;
    summary: string;
    explanation: string;
    supportingEvidence: string[];
    sourceUrl: string;
    affectedIndustries: string[];
    affectedOrgIds: string[];
    confidence: ConfidenceLevel;
    retrievedAt: string;
  }
): Promise<string> {
  const updateId = input.id ? input.id.replace(/[^a-zA-Z0-9_-]/g, '') : sanitizeId('regupd');
  const path = `regulatory_updates/${updateId}`;
  try {
    await setDoc(doc(db, 'regulatory_updates', updateId), {
      ownerId: user.uid,
      title: clamp(input.title, 200),
      authority: clamp(input.authority || 'Government Authority', 140),
      jurisdiction: clamp(input.jurisdiction || 'India', 120),
      country: clamp(input.country || 'India', 80),
      state: clamp(input.state || 'Central', 80),
      industry: clamp(input.industry || 'General', 100),
      changeType: input.changeType,
      publicationDate: clamp(input.publicationDate || 'Not specified in source', 40),
      summary: clamp(input.summary, 1000),
      explanation: clamp(input.explanation, 1000),
      supportingEvidence: input.supportingEvidence.slice(0, 10).map((e) => clamp(e, 300)),
      sourceUrl: clamp(input.sourceUrl || '', 500),
      affectedIndustries: input.affectedIndustries.slice(0, 15).map((i) => clamp(i, 80)),
      affectedOrgIds: input.affectedOrgIds.slice(0, 25).map((id) => clamp(id, 128)),
      confidence: input.confidence,
      humanVerificationStatus: 'pending_human_review',
      retrievedAt: clamp(input.retrievedAt || new Date().toISOString(), 40),
      dataOrigin: 'real',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return updateId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateRegulatoryUpdateVerification(
  user: User,
  updateId: string,
  status: VerificationStatus,
  affectedOrgIds?: string[]
): Promise<void> {
  if (!user) throw new Error('Authentication required to verify regulatory update.');
  const path = `regulatory_updates/${updateId}`;
  const patch: Record<string, unknown> = {
    humanVerificationStatus: status,
    updatedAt: serverTimestamp(),
  };
  if (Array.isArray(affectedOrgIds)) {
    patch.affectedOrgIds = affectedOrgIds.slice(0, 25);
  }
  try {
    await updateDoc(doc(db, 'regulatory_updates', updateId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchOrgMembers(user: User): Promise<OrgMembership[]> {
  const path = 'org_members';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(100))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<OrgMembership, 'id'>) }))
      .sort((a, b) => toEpochMs(b.updatedAt || b.createdAt) - toEpochMs(a.updatedAt || a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createOrgMember(
  user: User,
  input: {
    orgId: string;
    orgName: string;
    userEmail: string;
    role: Exclude<AegisRole, 'super_admin'>;
  }
): Promise<string> {
  const memberId = sanitizeId('mem');
  const path = `org_members/${memberId}`;
  try {
    await setDoc(doc(db, 'org_members', memberId), {
      orgId: clamp(input.orgId, 128),
      orgName: clamp(input.orgName, 160),
      ownerId: user.uid,
      userEmail: clamp(input.userEmail.toLowerCase(), 200),
      role: input.role,
      status: 'invited',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return memberId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateOrgMember(
  user: User,
  memberId: string,
  patchInput: { role?: Exclude<AegisRole, 'super_admin'>; status?: 'active' | 'invited' | 'revoked' }
): Promise<void> {
  if (!user) throw new Error('Authentication required to update membership.');
  const path = `org_members/${memberId}`;
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patchInput.role) patch.role = patchInput.role;
  if (patchInput.status) patch.status = patchInput.status;
  try {
    await updateDoc(doc(db, 'org_members', memberId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveBackupManifest(
  user: User,
  input: {
    orgScope: string;
    schemaVersion: string;
    sha256: string;
    totalRecords: number;
    summaryText: string;
  }
): Promise<string> {
  const manifestId = sanitizeId('bkp');
  const path = `backup_manifests/${manifestId}`;
  try {
    await setDoc(doc(db, 'backup_manifests', manifestId), {
      ownerId: user.uid,
      orgScope: clamp(input.orgScope || 'all', 128),
      schemaVersion: clamp(input.schemaVersion, 40),
      sha256: clamp(input.sha256, 64),
      totalRecords: Math.max(0, Math.min(100000, Math.floor(input.totalRecords))),
      summaryText: clamp(input.summaryText, 400),
      createdAt: serverTimestamp(),
    });
    return manifestId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchBackupManifests(user: User): Promise<BackupManifest[]> {
  const path = 'backup_manifests';
  try {
    const admin = isUserAdmin(user);
    const q = admin
      ? query(collection(db, path), limit(50))
      : query(collection(db, path), where('ownerId', '==', user.uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<BackupManifest, 'id'>) }))
      .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface RestoreOutcome {
  restoredOrgs: number;
  restoredPolicies: number;
  restoredDeadlines: number;
  restoredUpdates: number;
  skippedExisting: number;
  errors: string[];
}

export async function restoreFromVerifiedBackup(
  user: User,
  payload: {
    organisations: Organisation[];
    regulusPolicies: RegulusPolicy[];
    complianceDeadlines: ComplianceDeadline[];
    regulatoryUpdates: RegulatoryChangeRecord[];
  },
  existing: {
    orgIds: Set<string>;
    policyIds: Set<string>;
    deadlineIds: Set<string>;
    regulatoryUpdateIds: Set<string>;
  }
): Promise<RestoreOutcome> {
  const outcome: RestoreOutcome = {
    restoredOrgs: 0,
    restoredPolicies: 0,
    restoredDeadlines: 0,
    restoredUpdates: 0,
    skippedExisting: 0,
    errors: [],
  };

  for (const org of payload.organisations) {
    if (existing.orgIds.has(org.id)) {
      outcome.skippedExisting += 1;
      continue;
    }
    try {
      await createOrganisation(user, {
        name: org.name,
        jurisdiction: org.jurisdiction,
        industry: org.industry,
        state: org.state,
        entityType: org.entityType,
        annualTurnoverInr: org.annualTurnoverInr,
        employeeCount: org.employeeCount,
        exportsGoods: org.exportsGoods,
        handlesFood: org.handlesFood,
        hasPhysicalPremises: org.hasPhysicalPremises,
      });
      outcome.restoredOrgs += 1;
    } catch (e) {
      outcome.errors.push(`Org "${org.name}": ${e instanceof Error ? e.message : 'failed'}`);
    }
  }

  for (const p of payload.regulusPolicies) {
    if (existing.policyIds.has(p.id)) {
      outcome.skippedExisting += 1;
      continue;
    }
    try {
      await createRegulusPolicy(user, {
        code: p.code,
        title: p.title,
        jurisdiction: p.jurisdiction,
        country: p.country,
        state: p.state,
        industry: p.industry,
        requirementType: p.requirementType,
        sourceUrl: p.sourceUrl,
        category: p.category,
        status: p.status,
        nextReviewDate: p.nextReviewDate,
        summary: p.summary,
      });
      outcome.restoredPolicies += 1;
    } catch (e) {
      outcome.errors.push(`Policy "${p.code}": ${e instanceof Error ? e.message : 'failed'}`);
    }
  }

  for (const dl of payload.complianceDeadlines) {
    if (existing.deadlineIds.has(dl.id)) {
      outcome.skippedExisting += 1;
      continue;
    }
    try {
      await createComplianceDeadline(user, {
        title: dl.title,
        authority: dl.authority,
        jurisdiction: dl.jurisdiction,
        dueDate: dl.dueDate,
        deadlineType: dl.deadlineType,
        notes: dl.notes,
        sourceUrl: dl.sourceUrl,
      });
      outcome.restoredDeadlines += 1;
    } catch (e) {
      outcome.errors.push(`Deadline "${dl.title}": ${e instanceof Error ? e.message : 'failed'}`);
    }
  }

  for (const u of payload.regulatoryUpdates) {
    if (existing.regulatoryUpdateIds.has(u.id)) {
      outcome.skippedExisting += 1;
      continue;
    }
    try {
      await saveRegulatoryUpdate(user, {
        title: u.title,
        authority: u.authority,
        jurisdiction: u.jurisdiction,
        country: u.country,
        state: u.state,
        industry: u.industry,
        changeType: u.changeType,
        publicationDate: u.publicationDate,
        summary: u.summary,
        explanation: u.explanation,
        supportingEvidence: u.supportingEvidence,
        sourceUrl: u.sourceUrl,
        affectedIndustries: u.affectedIndustries,
        affectedOrgIds: u.affectedOrgIds,
        confidence: u.confidence,
        retrievedAt: u.retrievedAt,
      });
      outcome.restoredUpdates += 1;
    } catch (e) {
      outcome.errors.push(`Update "${u.title}": ${e instanceof Error ? e.message : 'failed'}`);
    }
  }

  return outcome;
}
