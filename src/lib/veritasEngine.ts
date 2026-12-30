import type {
  CaseDocument,
  ConfidenceLevel,
  ContradictionAssessment,
  ExtractedDocumentPayload,
  ValidityStatus,
  VeritasCase,
  VeritasStatus,
} from '../types/aegis.ts';

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const JURISDICTION_ALIASES: Record<string, string[]> = {
  Karnataka: ['karnataka', 'bengaluru', 'bangalore', 'mysuru', 'mysore', 'hubballi', 'mangaluru', 'mangalore'],
  Maharashtra: ['maharashtra', 'mumbai', 'pune', 'nagpur', 'thane', 'nashik', 'navi mumbai'],
  'Tamil Nadu': ['tamil nadu', 'chennai', 'coimbatore', 'madurai', 'salem', 'trichy'],
  Telangana: ['telangana', 'hyderabad', 'secunderabad', 'warangal'],
  Delhi: ['delhi', 'new delhi', 'nct of delhi'],
  Gujarat: ['gujarat', 'ahmedabad', 'surat', 'vadodara', 'gandhinagar', 'rajkot'],
  Haryana: ['haryana', 'gurugram', 'gurgaon', 'faridabad', 'noida border'],
  'Uttar Pradesh': ['uttar pradesh', 'noida', 'lucknow', 'kanpur', 'ghaziabad', 'greater noida'],
  'West Bengal': ['west bengal', 'kolkata', 'calcutta', 'howrah'],
  Kerala: ['kerala', 'kochi', 'cochin', 'thiruvananthapuram', 'trivandrum', 'kozhikode'],
  Rajasthan: ['rajasthan', 'jaipur', 'udaipur', 'jodhpur'],
  'Andhra Pradesh': ['andhra pradesh', 'visakhapatnam', 'vijayawada', 'amaravati'],
  Punjab: ['punjab', 'chandigarh', 'ludhiana', 'amritsar'],
  Goa: ['goa', 'panaji', 'margao'],
};

const MS_PER_DAY = 86_400_000;

export function getTodayUtcIso(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseStrictUtcDate(input: string | null | undefined): {
  iso: string;
  utcMs: number;
} | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  let year: number | null = null;
  let monthIndex: number | null = null;
  let day: number | null = null;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    monthIndex = Number(isoMatch[2]) - 1;
    day = Number(isoMatch[3]);
  }

  if (year === null) {
    const dmyText = /^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/.exec(trimmed);
    if (dmyText) {
      const m = MONTH_MAP[dmyText[2].toLowerCase()];
      if (m !== undefined) {
        day = Number(dmyText[1]);
        monthIndex = m;
        year = Number(dmyText[3]);
      }
    }
  }

  if (year === null) {
    const mdyText = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(trimmed);
    if (mdyText) {
      const m = MONTH_MAP[mdyText[1].toLowerCase()];
      if (m !== undefined) {
        monthIndex = m;
        day = Number(mdyText[2]);
        year = Number(mdyText[3]);
      }
    }
  }

  if (year === null) {
    const dmyNum = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
    if (dmyNum) {
      day = Number(dmyNum[1]);
      monthIndex = Number(dmyNum[2]) - 1;
      year = Number(dmyNum[3]);
    }
  }

  if (year === null || monthIndex === null || day === null) return null;
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31 || year < 1900 || year > 2200) {
    return null;
  }

  const utcMs = Date.UTC(year, monthIndex, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== monthIndex ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  const iso = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { iso, utcMs };
}

export function formatUtcDateDisplay(isoOrText: string | null | undefined): string {
  const parsed = parseStrictUtcDate(isoOrText);
  if (!parsed) return isoOrText || 'Not specified';
  const date = new Date(parsed.utcMs);
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function isPolicyPotentiallyOutdated(
  nextReviewDate: string | null | undefined,
  referenceDate?: string
): boolean {
  const review = parseStrictUtcDate(nextReviewDate);
  const ref = parseStrictUtcDate(referenceDate ?? getTodayUtcIso());
  if (!review || !ref) return false;
  return review.utcMs < ref.utcMs;
}

export interface ExpiryEvaluation {
  validityStatus: ValidityStatus;
  expiryIso: string;
  uploadIso: string;
  referenceIso: string;
  daysDelta: number;
  summary: string;
}

export function evaluateDocumentExpiry(params: {
  uploadDate: string;
  expiryDate?: string | null;
  referenceDate?: string | null;
  requiresExpiry?: boolean;
}): ExpiryEvaluation {
  const parsedUpload = parseStrictUtcDate(params.uploadDate);
  const parsedRef = parseStrictUtcDate(params.referenceDate ?? getTodayUtcIso()) ?? {
    iso: getTodayUtcIso(),
    utcMs: parseStrictUtcDate(getTodayUtcIso())!.utcMs,
  };

  const uploadIso = parsedUpload?.iso ?? params.uploadDate ?? '';
  const referenceIso = parsedRef.iso;

  if (!params.expiryDate || !params.expiryDate.trim()) {
    return {
      validityStatus: params.requiresExpiry === false ? 'not_applicable' : 'missing_expiry',
      expiryIso: '',
      uploadIso,
      referenceIso,
      daysDelta: 0,
      summary:
        params.requiresExpiry === false
          ? 'No expiry date required for this document class.'
          : 'Expiry date is missing or unreadable; validity cannot be assumed from the upload date.',
    };
  }

  const parsedExpiry = parseStrictUtcDate(params.expiryDate);
  if (!parsedExpiry) {
    return {
      validityStatus: 'missing_expiry',
      expiryIso: params.expiryDate.trim(),
      uploadIso,
      referenceIso,
      daysDelta: 0,
      summary: `Expiry date "${params.expiryDate}" could not be parsed strictly. Manual verification required.`,
    };
  }

  const daysDelta = Math.round((parsedExpiry.utcMs - parsedRef.utcMs) / MS_PER_DAY);

  if (daysDelta < 0) {
    const absDays = Math.abs(daysDelta);
    return {
      validityStatus: 'expired',
      expiryIso: parsedExpiry.iso,
      uploadIso,
      referenceIso,
      daysDelta,
      summary: `Expired ${absDays} day${absDays === 1 ? '' : 's'} ago based on expiry date ${formatUtcDateDisplay(parsedExpiry.iso)} evaluated on ${formatUtcDateDisplay(referenceIso)} UTC (upload date ${formatUtcDateDisplay(uploadIso)} is ignored for validity).`,
    };
  }

  return {
    validityStatus: 'valid',
    expiryIso: parsedExpiry.iso,
    uploadIso,
    referenceIso,
    daysDelta,
    summary:
      daysDelta === 0
        ? `Valid through end of day ${formatUtcDateDisplay(parsedExpiry.iso)} UTC (expires today).`
        : `Valid for ${daysDelta} more day${daysDelta === 1 ? '' : 's'} until expiry date ${formatUtcDateDisplay(parsedExpiry.iso)} UTC.`,
  };
}

export function normalizeJurisdiction(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw.trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();

  for (const [canonical, aliases] of Object.entries(JURISDICTION_ALIASES)) {
    for (const alias of aliases) {
      const pattern = new RegExp(`\\b${alias.replace(/\s+/g, '\\s+')}\\b`, 'i');
      if (pattern.test(lower)) {
        return canonical;
      }
    }
  }

  return cleaned;
}

export interface LocationComparisonResult {
  hasMismatch: boolean;
  canonicalProfileLocation: string;
  canonicalDocumentLocation: string;
  neutralFinding: string;
}

export function compareLocations(params: {
  profileLocation: string;
  documentLocation: string;
  profileSource?: string;
  documentSource?: string;
}): LocationComparisonResult {
  const canonicalProfile = normalizeJurisdiction(params.profileLocation);
  const canonicalDoc = normalizeJurisdiction(params.documentLocation);

  const profileLabel = params.profileSource || 'Business Profile';
  const docLabel = params.documentSource || 'Uploaded Document';

  if (!canonicalProfile || !canonicalDoc) {
    return {
      hasMismatch: false,
      canonicalProfileLocation: canonicalProfile,
      canonicalDocumentLocation: canonicalDoc,
      neutralFinding:
        'Insufficient jurisdiction metadata to compare locations automatically. Human verification required.',
    };
  }

  const hasMismatch = canonicalProfile.toLowerCase() !== canonicalDoc.toLowerCase();

  if (hasMismatch) {
    return {
      hasMismatch: true,
      canonicalProfileLocation: canonicalProfile,
      canonicalDocumentLocation: canonicalDoc,
      neutralFinding: `Location mismatch detected between ${profileLabel} (${canonicalProfile}) and ${docLabel} (${canonicalDoc}). VERITAS does not decide which location is correct; human review with supporting evidence is required.`,
    };
  }

  return {
    hasMismatch: false,
    canonicalProfileLocation: canonicalProfile,
    canonicalDocumentLocation: canonicalDoc,
    neutralFinding: `Normalized jurisdiction aligns between ${profileLabel} (${canonicalProfile}) and ${docLabel} (${canonicalDoc}).`,
  };
}

export function detectDuplicateDocument(
  sha256: string,
  existingDocs: Array<Pick<CaseDocument, 'id' | 'fileName' | 'version' | 'sha256'>>
): Pick<CaseDocument, 'id' | 'fileName' | 'version' | 'sha256'> | null {
  if (!sha256 || sha256.trim().length < 8) return null;
  const normalized = sha256.trim().toLowerCase();
  return existingDocs.find((d) => d.sha256.trim().toLowerCase() === normalized) ?? null;
}

export function buildContradictionAssessment(
  caseItem: VeritasCase,
  documents: CaseDocument[]
): ContradictionAssessment {
  const missingEvidence: string[] = [];
  if (!caseItem.claimExcerpt?.trim()) missingEvidence.push('Verbatim source excerpt for original claim');
  if (!caseItem.evidenceExcerpt?.trim()) missingEvidence.push('Verbatim source excerpt from conflicting document');
  if (caseItem.validityStatus === 'missing_expiry') missingEvidence.push('Legible document expiry date');
  if (caseItem.supportingDocsCount < 1 && caseItem.status !== 'Resolved') {
    missingEvidence.push('At least one corroborating supporting document (e.g., branch certificate or renewed license)');
  }

  let confidence: ConfidenceLevel = 'high';
  let uncertaintyNote = 'Structured source fields were extracted cleanly; human verification is still required to determine legal authority.';

  if (caseItem.validityStatus === 'missing_expiry' || missingEvidence.length >= 2) {
    confidence = 'low';
    uncertaintyNote = 'Key source fields or corroborating documents are missing. Do not treat this finding as conclusive until additional evidence is provided.';
  } else if (documents.some((d) => d.extractionMethod === 'gemini_api')) {
    confidence = 'medium';
    uncertaintyNote = 'AI-assisted extraction was used on one or more documents. Cross-check verbatim excerpts against the original source before approving.';
  }

  const supportingDoc = documents.find((d) => d.docRole === 'supporting_resolution');
  const supportingEvidence = supportingDoc
    ? `${supportingDoc.fileName} (v${supportingDoc.version}): ${supportingDoc.extractedExcerpt || 'Supporting metadata attached.'}`
    : caseItem.claimExcerpt || 'No independent supporting evidence attached yet.';

  let recommendedAction = 'Review both source records and attach supporting evidence before submitting for human approval.';
  if (caseItem.status === 'Resolved') {
    recommendedAction = 'No further action required. Archive record remains locked with immutable audit trail.';
  } else if (caseItem.status === 'Under Review') {
    recommendedAction = 'Authorized reviewer should inspect the submitted resolution and approve, request more evidence, or reject with written rationale.';
  } else if (caseItem.status === 'Needs More Evidence') {
    recommendedAction = 'Provide the requested clarification notes and upload missing corroborating documentation to resubmit for review.';
  } else if (caseItem.category === 'expired_document') {
    recommendedAction = 'Upload the renewed, currently valid statutory document bearing a future expiry date and submit a resolution explanation.';
  } else if (caseItem.category === 'location_mismatch') {
    recommendedAction = 'Confirm which address is legally registered, then attach either an updated business profile record or a branch/lease registration addendum.';
  }

  return {
    claim: `${caseItem.claimField}: ${caseItem.claimValue} (${caseItem.claimSource})`,
    supportingEvidence,
    contradictoryEvidence: `${caseItem.evidenceField}: ${caseItem.evidenceValue} (${caseItem.evidenceSource})`,
    sourceDocument: `${caseItem.documentName} (v${caseItem.documentVersion})`,
    relevantDate: `Expiry: ${caseItem.expiryDate ? formatUtcDateDisplay(caseItem.expiryDate) : 'Missing'} · Upload: ${formatUtcDateDisplay(caseItem.uploadDate)} · Evaluated: ${formatUtcDateDisplay(caseItem.referenceDate)} UTC`,
    explanation: caseItem.neutralFinding,
    confidence,
    uncertaintyNote,
    missingEvidence,
    recommendedAction,
    status: caseItem.status,
  };
}

export function parseDocumentTextDeterministically(
  text: string,
  fileName: string
): ExtractedDocumentPayload {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let detectedLocation = '';
  let locationExcerpt = '';
  for (const line of lines) {
    const loc = normalizeJurisdiction(line);
    if (Object.keys(JURISDICTION_ALIASES).includes(loc)) {
      detectedLocation = loc;
      locationExcerpt = line.slice(0, 300);
      break;
    }
  }

  let expiryDate = '';
  let expiryExcerpt = '';
  let issueDate = '';
  const dateRegex =
    /\b(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*,?\s+\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4}|\d{1,2}[/-]\d{1,2}[/-]\d{4})\b/i;

  for (const line of lines) {
    const lower = line.toLowerCase();
    const match = dateRegex.exec(line);
    if (!match) continue;
    const parsed = parseStrictUtcDate(match[1]);
    if (!parsed) continue;

    if (
      !expiryDate &&
      (lower.includes('expir') ||
        lower.includes('valid until') ||
        lower.includes('valid thru') ||
        lower.includes('valid through') ||
        lower.includes('term end') ||
        lower.includes('end date') ||
        lower.includes('renewal due'))
    ) {
      expiryDate = parsed.iso;
      expiryExcerpt = line.slice(0, 300);
    } else if (
      !issueDate &&
      (lower.includes('issue') ||
        lower.includes('upload') ||
        lower.includes('dated') ||
        lower.includes('executed'))
    ) {
      issueDate = parsed.iso;
    }
  }

  let entityName = '';
  for (const line of lines) {
    const m = /(?:entity|company|lessee|tenant|business|organization|applicant)\s*[:\-]\s*(.+)/i.exec(line);
    if (m && m[1].trim().length >= 2) {
      entityName = m[1].trim().slice(0, 140);
      break;
    }
  }

  let documentType = 'Uploaded Verification Document';
  if (/lease|tenancy|rental/i.test(text) || /lease/i.test(fileName)) {
    documentType = 'Commercial Lease Agreement';
  } else if (/gst|tax/i.test(text) || /gst/i.test(fileName)) {
    documentType = 'GST Registration Certificate';
  } else if (/license|permit|trade/i.test(text) || /license|permit/i.test(fileName)) {
    documentType = 'Statutory Operating License';
  } else if (/insurance|policy/i.test(text)) {
    documentType = 'Insurance Certificate';
  }

  const missingFields: string[] = [];
  if (!detectedLocation) missingFields.push('detectedLocation');
  if (!expiryDate) missingFields.push('expiryDate');
  if (!entityName) missingFields.push('entityName');

  return {
    entityName: entityName || fileName.replace(/\.[^.]+$/, ''),
    documentType,
    detectedLocation,
    locationExcerpt,
    expiryDate,
    expiryExcerpt,
    issueDate,
    summaryExcerpt: lines.slice(0, 5).join(' | ').slice(0, 800),
    missingFields,
    uncertaintyNotes:
      missingFields.length > 0
        ? `Deterministic parser did not detect: ${missingFields.join(', ')}. Verify manually.`
        : 'All primary fields extracted deterministically from text.',
    retrievedAt: new Date().toISOString(),
    extractionMethod: 'deterministic_parser',
  };
}

export interface TransitionCheckResult {
  allowed: boolean;
  reason: string;
}

export function canTransitionVeritasStatus(params: {
  caseData: Pick<
    VeritasCase,
    'status' | 'supportingDocsCount' | 'resolutionCount' | 'isApproved'
  >;
  targetStatus: VeritasStatus;
  hasReviewerApproval: boolean;
  reviewNotes?: string;
}): TransitionCheckResult {
  const { caseData, targetStatus, hasReviewerApproval, reviewNotes } = params;
  const current = caseData.status;

  if (current === targetStatus) {
    return { allowed: false, reason: `Case is already in "${targetStatus}" status.` };
  }

  if (current === 'Resolved') {
    return {
      allowed: false,
      reason: 'Resolved cases are locked after human approval and cannot be overwritten directly.',
    };
  }

  if (targetStatus === 'Under Review') {
    if (
      current !== 'Pending' &&
      current !== 'Rejected' &&
      current !== 'Needs More Evidence'
    ) {
      return {
        allowed: false,
        reason: `Cannot move from "${current}" to "Under Review".`,
      };
    }
    if (caseData.supportingDocsCount < 1) {
      return {
        allowed: false,
        reason: 'At least one supporting document must be attached before submitting for review.',
      };
    }
    if (caseData.resolutionCount < 1) {
      return {
        allowed: false,
        reason: 'A resolution explanation must be recorded before submitting for review.',
      };
    }
    return { allowed: true, reason: 'Resolution submitted with supporting evidence.' };
  }

  if (targetStatus === 'Resolved') {
    if (current !== 'Under Review') {
      return {
        allowed: false,
        reason: `Cannot jump directly from "${current}" to "Resolved". Record a resolution and submit for review first.`,
      };
    }
    if (caseData.supportingDocsCount < 1) {
      return {
        allowed: false,
        reason: 'Cannot mark Resolved without at least one supporting evidence document.',
      };
    }
    if (caseData.resolutionCount < 1) {
      return {
        allowed: false,
        reason: 'Cannot mark Resolved without a recorded resolution explanation.',
      };
    }
    if (!hasReviewerApproval) {
      return {
        allowed: false,
        reason: 'Human reviewer/admin approval is required before marking a case Resolved.',
      };
    }
    return { allowed: true, reason: 'Evidence verified and approved by authorized reviewer.' };
  }

  if (targetStatus === 'Rejected' || targetStatus === 'Needs More Evidence') {
    if (current !== 'Under Review') {
      return {
        allowed: false,
        reason: `Only cases currently "Under Review" can move to "${targetStatus}" (current: "${current}").`,
      };
    }
    if (!hasReviewerApproval) {
      return {
        allowed: false,
        reason: `Only an authorized reviewer/admin can set status to "${targetStatus}".`,
      };
    }
    if (!reviewNotes || reviewNotes.trim().length < 5) {
      return {
        allowed: false,
        reason:
          targetStatus === 'Rejected'
            ? 'Reviewer notes explaining the rejection reason are required.'
            : 'Clarification notes specifying the missing evidence are required.',
      };
    }
    return {
      allowed: true,
      reason:
        targetStatus === 'Rejected'
          ? 'Resolution rejected pending revised evidence.'
          : 'Reviewer requested additional evidence and clarification.',
    };
  }

  return {
    allowed: false,
    reason: `Invalid status transition from "${current}" to "${targetStatus}".`,
  };
}

export function filterVeritasCases(
  cases: VeritasCase[],
  filters: {
    status: 'All' | VeritasStatus;
    origin: 'all' | 'real' | 'demo';
    search?: string;
  }
): VeritasCase[] {
  const q = (filters.search ?? '').trim().toLowerCase();
  const targetOrigin = filters.origin.toLowerCase();
  const targetStatus = filters.status.toLowerCase();

  return cases.filter((c) => {
    const itemOrigin = String(c.dataOrigin || 'real').trim().toLowerCase();
    const itemStatus = String(c.status || '').trim().toLowerCase();
    const matchesStatus = targetStatus === 'all' || itemStatus === targetStatus;
    const matchesOrigin = targetOrigin === 'all' || itemOrigin === targetOrigin;
    if (!matchesStatus || !matchesOrigin) return false;
    if (!q) return true;
    return (
      (c.id || '').toLowerCase().includes(q) ||
      (c.caseNumber || '').toLowerCase().includes(q) ||
      (c.title || '').toLowerCase().includes(q) ||
      (c.neutralFinding || '').toLowerCase().includes(q) ||
      (c.entityName || '').toLowerCase().includes(q) ||
      (c.claimValue || '').toLowerCase().includes(q) ||
      (c.claimExcerpt || '').toLowerCase().includes(q) ||
      (c.evidenceValue || '').toLowerCase().includes(q) ||
      (c.evidenceExcerpt || '').toLowerCase().includes(q) ||
      (c.documentName || '').toLowerCase().includes(q)
    );
  });
}
