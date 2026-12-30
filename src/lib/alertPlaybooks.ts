import {
  evaluateDocumentExpiry,
  getTodayUtcIso,
  isPolicyPotentiallyOutdated,
} from './veritasEngine.ts';
import type {
  CaseDocument,
  ComplianceDeadline,
  RegulusPolicy,
  VeritasCase,
} from '../types/aegis.ts';

export type AlertDisposition =
  | 'RESOLVED'
  | 'AWAITING DOCUMENT'
  | 'AWAITING HUMAN APPROVAL'
  | 'EXTERNAL DEPENDENCY'
  | 'STILL PENDING';

export interface RequirementMatch {
  label: string;
  keywords: string[];
  matched: boolean;
  matchedDocName?: string;
  matchedCaseId?: string;
  matchedOrigin?: 'real' | 'demo';
}

function findMatchingDoc(
  keywords: string[],
  documents: Array<{ doc: CaseDocument; origin: 'real' | 'demo' }>,
  options?: { excludeExpiredOn?: string }
): { doc: CaseDocument; origin: 'real' | 'demo' } | null {
  for (const entry of documents) {
    const haystack = `${entry.doc.fileName} ${entry.doc.extractedExcerpt} ${entry.doc.extractedLocation}`.toLowerCase();
    const hit = keywords.some((kw) => haystack.includes(kw.toLowerCase()));
    if (!hit) continue;
    if (options?.excludeExpiredOn && entry.doc.expiryDate) {
      const ev = evaluateDocumentExpiry({
        uploadDate: entry.doc.uploadDate || options.excludeExpiredOn,
        expiryDate: entry.doc.expiryDate,
        referenceDate: options.excludeExpiredOn,
      });
      if (ev.validityStatus === 'expired') continue;
    }
    return entry;
  }
  return null;
}

export function flattenIndexedDocuments(
  documentsByCase: Record<string, CaseDocument[]>,
  cases: VeritasCase[] = []
): Array<{ doc: CaseDocument; origin: 'real' | 'demo' }> {
  const originByCase = new Map<string, 'real' | 'demo'>();
  for (const c of cases) {
    originByCase.set(c.id, c.dataOrigin);
  }
  const out: Array<{ doc: CaseDocument; origin: 'real' | 'demo' }> = [];
  for (const [caseId, list] of Object.entries(documentsByCase)) {
    const fallbackOrigin: 'real' | 'demo' = caseId.startsWith('demo-') ? 'demo' : 'real';
    const origin = originByCase.get(caseId) ?? fallbackOrigin;
    for (const doc of list) {
      out.push({ doc, origin });
    }
  }
  return out;
}

export function getDeadlineRequirements(
  deadline: ComplianceDeadline,
  documentsByCase: Record<string, CaseDocument[]>,
  cases: VeritasCase[] = [],
  referenceDate?: string
): RequirementMatch[] {
  const refIso = referenceDate ?? getTodayUtcIso();
  const docs = flattenIndexedDocuments(documentsByCase, cases).filter((d) =>
    deadline.dataOrigin === 'real' ? d.origin === 'real' : true
  );
  const titleLower = `${deadline.title} ${deadline.authority} ${deadline.jurisdiction}`.toLowerCase();

  let specs: Array<{ label: string; keywords: string[]; excludeExpired?: boolean }>;
  if (/lease|addendum|tenancy|premises/i.test(titleLower)) {
    specs = [
      {
        label: 'Executed Lease Addendum / Renewal Deed (Karnataka / relevant state)',
        keywords: ['addendum', 'renewal', 'lease_2026', 'lease_2027', 'karnataka_lease', 'executed_lease'],
      },
      {
        label: 'Stamp Duty / Sub-Registrar Acknowledgement or e-Stamp Certificate',
        keywords: ['e-stamp', 'estamp', 'stamp', 'sub-registrar', 'registration_receipt'],
      },
      {
        label: 'Updated Premises Proof Aligned with Entity / GST Profile',
        keywords: ['gst', 'inc-22', 'registered office', 'premises', 'occupancy'],
        excludeExpired: true,
      },
    ];
  } else if (/licen[cs]e|permit|trade/i.test(titleLower)) {
    specs = [
      {
        label: 'Renewed Statutory Licence / Permit Bearing Future Expiry Date',
        keywords: ['license', 'licence', 'permit', 'renewal'],
        excludeExpired: true,
      },
      {
        label: 'Portal Filing Acknowledgement / Renewal Fee Receipt',
        keywords: ['receipt', 'acknowledgement', 'challan', 'fee'],
      },
    ];
  } else if (/gst|tax|return|filing/i.test(titleLower)) {
    specs = [
      {
        label: 'Filed Return / ARN Acknowledgement Receipt',
        keywords: ['arn', 'gstr', 'gst', 'return', 'acknowledgement'],
      },
      {
        label: 'Tax Payment Challan / Reconciliation Sheet',
        keywords: ['challan', 'payment', 'reconciliation', 'invoice'],
      },
    ];
  } else {
    specs = [
      {
        label: 'Official Filing / Renewal Supporting Evidence Document',
        keywords: ['certificate', 'addendum', 'renewal', 'acknowledgement', 'receipt', 'proof'],
        excludeExpired: true,
      },
      {
        label: 'Payment Receipt or Authority Reference Confirmation',
        keywords: ['receipt', 'challan', 'confirmation', 'reference'],
      },
    ];
  }

  // Note: for lease/premises match on real deadlines, also check `deadline.notes` for submitted/verified markers.
  return specs.map((spec) => {
    const match = findMatchingDoc(spec.keywords, docs, {
      excludeExpiredOn: spec.excludeExpired ? refIso : undefined,
    });
    return {
      label: spec.label,
      keywords: spec.keywords,
      matched: Boolean(match),
      matchedDocName: match?.doc.fileName,
      matchedCaseId: match?.doc.caseId,
      matchedOrigin: match?.origin,
    };
  });
}

export function getPolicyRequirements(
  policy: RegulusPolicy,
  documentsByCase: Record<string, CaseDocument[]>,
  cases: VeritasCase[] = [],
  referenceDate?: string
): {
  requirements: RequirementMatch[];
  linkedCases: VeritasCase[];
  isOverdue: boolean;
  hasMissingDocs: boolean;
} {
  const refIso = referenceDate ?? getTodayUtcIso();
  const isOverdue = isPolicyPotentiallyOutdated(policy.nextReviewDate, refIso);
  const docs = flattenIndexedDocuments(documentsByCase, cases);
  const scopeText = `${policy.code} ${policy.title} ${policy.jurisdiction} ${policy.state || ''} ${policy.category}`.toLowerCase();

  let specs: Array<{ label: string; keywords: string[]; excludeExpired?: boolean }>;
  if (/reg-in-101|registered office|lease alignment/i.test(scopeText)) {
    specs = [
      {
        label: 'MCA Registered Office Proof (Form INC-22 / Incorporation Record)',
        keywords: ['inc-22', 'incorporation', 'mca', 'registered office'],
      },
      {
        label: 'Commercial Lease Agreement / Executed Branch Addendum',
        keywords: ['lease', 'addendum', 'premises'],
      },
      {
        label: 'State Shops & Establishments / GST Additional Place Certificate',
        keywords: ['gst', 'additional place', 'shops', 'establishment', 'branch'],
      },
    ];
  } else if (/reg-in-204|licence expiry|license expiry|renewal verification/i.test(scopeText)) {
    specs = [
      {
        label: 'Active Trade / Operating Licence (Future Expiry in UTC)',
        keywords: ['trade_license', 'license', 'licence', 'permit'],
        excludeExpired: true,
      },
      {
        label: 'Municipal / Authority Renewal Application or Fee Receipt',
        keywords: ['renewal', 'challan', 'receipt', 'acknowledgement'],
      },
    ];
  } else if (/reg-gst|gst|branch/i.test(scopeText)) {
    specs = [
      {
        label: 'Primary & Additional Place of Business GST Certificate',
        keywords: ['gst', 'gstin', 'branch', 'addendum'],
      },
      {
        label: 'Sample Supplier / Dispatch Invoice Matching GSTIN State Code',
        keywords: ['invoice', 'inv_'],
      },
    ];
  } else {
    specs = [
      {
        label: 'Official Source Citation or Policy Verification Record',
        keywords: ['policy', 'endorsement', 'resolution', 'certificate'],
      },
    ];
  }

  const requirements = specs.map((spec) => {
    const match = findMatchingDoc(spec.keywords, docs, {
      excludeExpiredOn: spec.excludeExpired ? refIso : undefined,
    });
    return {
      label: spec.label,
      keywords: spec.keywords,
      matched: Boolean(match),
      matchedDocName: match?.doc.fileName,
      matchedCaseId: match?.doc.caseId,
      matchedOrigin: match?.origin,
    };
  });

  // Match related VERITAS cases (same origin preferred so demo links to demo)
  const linkedCases = cases.filter((c) => {
    if (policy.code === 'REG-IN-101' && c.category === 'location_mismatch') return true;
    if (policy.code === 'REG-IN-204' && c.category === 'expired_document') return true;
    if (policy.code === 'REG-GST-309' && c.category === 'registration_gap') return true;
    const polState = (policy.state || '').toLowerCase();
    return Boolean(
      polState &&
        c.status !== 'Resolved' &&
        (c.claimValue.toLowerCase().includes(polState) ||
          c.evidenceValue.toLowerCase().includes(polState))
    );
  });

  return {
    requirements,
    linkedCases,
    isOverdue,
    hasMissingDocs: requirements.some((r) => !r.matched),
  };
}

export function getCaseEvidenceChecklist(
  caseItem: VeritasCase,
  documents: CaseDocument[],
  referenceDate?: string
): RequirementMatch[] {
  const refIso = referenceDate ?? getTodayUtcIso();
  const entries = documents.map((doc) => ({ doc, origin: caseItem.dataOrigin }));

  let specs: Array<{ label: string; keywords: string[]; excludeExpired?: boolean }>;
  if (caseItem.category === 'location_mismatch') {
    specs = [
      {
        label: 'Primary Entity Registry / MCA INC-22 Registered Office Certificate',
        keywords: ['inc-22', 'mca', 'incorporation', 'master entity', 'registered office'],
      },
      {
        label: 'Commercial Lease Agreement Showing Executed State Jurisdiction',
        keywords: ['lease', 'addendum', 'premises'],
      },
      {
        label: 'GST Additional Place of Business / Branch Registration Addendum',
        keywords: ['gst', 'branch', 'additional place', 'shops', 'establishment'],
      },
    ];
  } else if (caseItem.category === 'expired_document') {
    specs = [
      {
        label: 'Renewed Operating / Trade Licence Bearing a Future Expiry Date (UTC)',
        keywords: ['trade_license', 'license', 'licence', 'permit', 'renew'],
        excludeExpired: true,
      },
      {
        label: 'Authority Renewal Acknowledgement / Fee Payment Receipt',
        keywords: ['receipt', 'acknowledgement', 'challan', 'renewal'],
      },
    ];
  } else if (caseItem.category === 'registration_gap') {
    specs = [
      {
        label: 'Primary State GSTIN Registration Certificate',
        keywords: ['gst', 'gstin', '29', 'primary'],
      },
      {
        label: 'Additional Place / Multi-State Branch GST Addendum',
        keywords: ['addendum', 'branch', 'additional place', '33'],
      },
      {
        label: 'Supporting Invoice / Dispatch Document Under Review',
        keywords: ['invoice', 'inv_'],
      },
    ];
  } else {
    specs = [
      {
        label: 'Corroborating Supporting Resolution Document',
        keywords: ['endorsement', 'resolution', 'certificate', 'proof'],
      },
    ];
  }

  return specs.map((spec) => {
    const match = findMatchingDoc(spec.keywords, entries, {
      excludeExpiredOn: spec.excludeExpired ? refIso : undefined,
    });
    return {
      label: spec.label,
      keywords: spec.keywords,
      matched: Boolean(match),
      matchedDocName: match?.doc.fileName,
      matchedCaseId: match?.doc.caseId,
      matchedOrigin: match?.origin,
    };
  });
}

export function classifyCaseDisposition(
  caseItem: VeritasCase,
  documents: CaseDocument[],
  referenceDate?: string
): AlertDisposition {
  if (caseItem.status === 'Resolved' && caseItem.isApproved) return 'RESOLVED';
  if (caseItem.status === 'Under Review') return 'AWAITING HUMAN APPROVAL';
  const checklist = getCaseEvidenceChecklist(caseItem, documents, referenceDate);
  const missingCount = checklist.filter((r) => !r.matched).length;
  if (caseItem.status === 'Needs More Evidence' || missingCount > 0 || caseItem.supportingDocsCount < 1) {
    return 'AWAITING DOCUMENT';
  }
  return 'STILL PENDING';
}

export function classifyDeadlineDisposition(
  deadline: ComplianceDeadline,
  documentsByCase: Record<string, CaseDocument[]>,
  cases: VeritasCase[] = [],
  referenceDate?: string
): AlertDisposition {
  if (deadline.status === 'completed' || deadline.status === 'dismissed') return 'RESOLVED';
  if (/\[SUBMITTED\s+\d{4}-\d{2}-\d{2}/i.test(deadline.notes || '')) {
    return 'AWAITING HUMAN APPROVAL';
  }
  const reqs = getDeadlineRequirements(deadline, documentsByCase, cases, referenceDate);
  if (reqs.some((r) => !r.matched)) return 'AWAITING DOCUMENT';
  return 'STILL PENDING';
}

export function classifyPolicyDisposition(
  policy: RegulusPolicy,
  documentsByCase: Record<string, CaseDocument[]>,
  cases: VeritasCase[] = [],
  referenceDate?: string
): AlertDisposition {
  const { isOverdue, hasMissingDocs, linkedCases } = getPolicyRequirements(
    policy,
    documentsByCase,
    cases,
    referenceDate
  );
  if (policy.status === 'Compliant' && !isOverdue) return 'RESOLVED';
  if (policy.status === 'Under Review') return 'AWAITING HUMAN APPROVAL';
  if (hasMissingDocs || linkedCases.some((c) => c.status !== 'Resolved')) return 'AWAITING DOCUMENT';
  return 'STILL PENDING';
}
