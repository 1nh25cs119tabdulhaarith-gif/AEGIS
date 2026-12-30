import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIcsCalendar,
  classifyDeadlineUrgency,
  compileComplianceRisks,
  computeReadinessMetrics,
  evaluateEligibilityRules,
  matchRequiredDocumentsAgainstVault,
  scanVeritasCasesDeterministically,
} from '../src/lib/complianceEngine.ts';
import type {
  CaseDocument,
  ComplianceDeadline,
  RegulusPolicy,
  VeritasCase,
} from '../src/types/aegis.ts';

function makeCase(overrides: Partial<VeritasCase>): VeritasCase {
  return {
    id: 'case-1',
    ownerId: 'u1',
    caseNumber: 'VRT-2026-001',
    title: 'Sample Case',
    category: 'location_mismatch',
    dataOrigin: 'real',
    severity: 'high',
    status: 'Pending',
    entityName: 'Acme Pvt Ltd',
    claimField: 'Registered State',
    claimValue: 'Karnataka',
    claimSource: 'Business Profile',
    claimExcerpt: 'Registered in Karnataka',
    evidenceField: 'Premises State',
    evidenceValue: 'Maharashtra',
    evidenceSource: 'Lease Deed',
    evidenceExcerpt: 'Premises in Maharashtra',
    neutralFinding: 'Mismatch recorded.',
    uploadDate: '2026-12-24',
    expiryDate: '2027-06-30',
    referenceDate: '2026-12-24',
    validityStatus: 'valid',
    daysDelta: 188,
    documentName: 'lease.pdf',
    documentVersion: 1,
    supportingDocsCount: 0,
    resolutionCount: 0,
    isApproved: false,
    approvedByUid: '',
    approvedByName: '',
    ...overrides,
  };
}

function makePolicy(overrides: Partial<RegulusPolicy>): RegulusPolicy {
  return {
    id: 'pol-1',
    ownerId: 'u1',
    code: 'REG-001',
    title: 'GST Place of Business',
    jurisdiction: 'India',
    category: 'Tax',
    status: 'Compliant',
    nextReviewDate: '2027-03-31',
    summary: 'Maintain accurate GSTIN place-of-business records.',
    dataOrigin: 'real',
    ...overrides,
  };
}

function makeDeadline(overrides: Partial<ComplianceDeadline>): ComplianceDeadline {
  return {
    id: 'dl-1',
    ownerId: 'u1',
    title: 'GST Amendment Filing',
    authority: 'GSTN',
    jurisdiction: 'India (Karnataka)',
    dueDate: '2026-12-20',
    deadlineType: 'verified',
    status: 'open',
    notes: 'Submit Form REG-14',
    sourceUrl: 'https://www.gst.gov.in/',
    dataOrigin: 'real',
    ...overrides,
  };
}

describe('ORACLE — Deterministic Indian Registration Eligibility', () => {
  it('flags GST, FSSAI, IEC, EPFO, Professional Tax, and Factories Act based on exact triggers', () => {
    const results = evaluateEligibilityRules({
      entityName: 'Horizon Foods Pvt Ltd',
      primaryState: 'Karnataka',
      operatingStates: ['Maharashtra'],
      entityType: 'private_limited',
      industry: 'Food Processing & Manufacturing',
      annualTurnoverInr: 15_000_000,
      employeeCount: 24,
      interstateSupply: true,
      exportsGoods: true,
      handlesFood: true,
      hasPhysicalPremises: true,
      isManufacturing: true,
    });

    const byId = new Map(results.map((r) => [r.id, r]));
    assert.equal(byId.get('gst')?.status, 'applicable');
    assert.equal(byId.get('fssai')?.status, 'applicable');
    assert.match(byId.get('fssai')?.reason || '', /State License/i);
    assert.equal(byId.get('iec')?.status, 'applicable');
    assert.equal(byId.get('epfo')?.status, 'applicable');
    assert.equal(byId.get('esic')?.status, 'review');
    assert.equal(byId.get('professional_tax')?.status, 'applicable');
    assert.equal(byId.get('factories_act')?.status, 'applicable');
    assert.equal(byId.get('shops_establishments')?.status, 'applicable');
  });

  it('does not trigger GST, FSSAI, IEC, EPFO, or Factories Act for a tiny single-state service firm', () => {
    const results = evaluateEligibilityRules({
      entityName: 'Solo Consulting',
      primaryState: 'Delhi',
      operatingStates: [],
      entityType: 'proprietorship',
      industry: 'Software Consulting',
      annualTurnoverInr: 800_000,
      employeeCount: 2,
      interstateSupply: false,
      exportsGoods: false,
      handlesFood: false,
      hasPhysicalPremises: false,
      isManufacturing: false,
    });

    const byId = new Map(results.map((r) => [r.id, r]));
    assert.equal(byId.get('gst')?.status, 'not_triggered');
    assert.equal(byId.get('fssai')?.status, 'not_triggered');
    assert.equal(byId.get('iec')?.status, 'not_triggered');
    assert.equal(byId.get('epfo')?.status, 'not_triggered');
    assert.equal(byId.get('factories_act')?.status, 'not_triggered');
  });
});

describe('PRISM — Readiness Score Strict Real vs Demo Separation', () => {
  it('excludes demo records completely when realOnly is true', () => {
    const cases: VeritasCase[] = [
      makeCase({ id: 'real-ok', dataOrigin: 'real', status: 'Resolved', isApproved: true, supportingDocsCount: 1, resolutionCount: 1 }),
      makeCase({ id: 'demo-bad', dataOrigin: 'demo', status: 'Pending', validityStatus: 'expired', daysDelta: -389 }),
    ];
    const policies: RegulusPolicy[] = [
      makePolicy({ id: 'real-p', dataOrigin: 'real', status: 'Compliant' }),
      makePolicy({ id: 'demo-p', dataOrigin: 'demo', status: 'Attention Needed' }),
    ];
    const metrics = computeReadinessMetrics({
      cases,
      policies,
      documentsByCase: {},
      deadlines: [],
      realOnly: true,
      referenceDate: '2026-12-24',
    });

    assert.equal(metrics.scope, 'real_only');
    assert.equal(metrics.excludedDemoCount, 2);
    assert.equal(metrics.casesTotal, 1);
    assert.equal(metrics.casesResolved, 1);
    assert.equal(metrics.expiredDocsCount, 0);
    assert.equal(metrics.score, 100);
  });

  it('returns null score when realOnly has zero real records', () => {
    const metrics = computeReadinessMetrics({
      cases: [makeCase({ id: 'demo-1', dataOrigin: 'demo' })],
      policies: [],
      documentsByCase: {},
      deadlines: [],
      realOnly: true,
      referenceDate: '2026-12-24',
    });
    assert.equal(metrics.score, null);
    assert.equal(metrics.excludedDemoCount, 1);
  });
});

describe('SENTINEL — Active Risk Compilation', () => {
  it('compiles expired docs, location mismatches, overdue policies, and overdue deadlines ordered by severity', () => {
    const risks = compileComplianceRisks(
      [
        makeCase({ id: 'c-exp', category: 'expired_document', validityStatus: 'expired', daysDelta: -389, expiryDate: '2025-11-30' }),
        makeCase({ id: 'c-rev', category: 'registration_gap', status: 'Under Review' }),
      ],
      [
        makePolicy({ id: 'p-old', status: 'Compliant', nextReviewDate: '2026-01-01' }),
      ],
      [
        makeDeadline({ id: 'd-over', dueDate: '2026-12-20', status: 'open' }),
        makeDeadline({ id: 'd-done', dueDate: '2026-01-01', status: 'completed' }),
      ],
      '2026-12-24'
    );

    assert.equal(risks.some((r) => r.source === 'VERITAS' && r.severity === 'high'), true);
    assert.equal(risks.some((r) => r.source === 'REGULUS' && r.severity === 'medium'), true);
    assert.equal(risks.some((r) => r.id === 'risk-dl-over-d-over'), true);
    assert.equal(risks.some((r) => r.id === 'risk-dl-over-d-done'), false);
    assert.equal(risks[0].severity, 'high');
  });
});

describe('CHRONOS — RFC 5545 .ics Calendar Export', () => {
  it('emits valid VCALENDAR with Asia/Kolkata header, date labels, and skips dismissed events', () => {
    const ics = buildIcsCalendar([
      makeDeadline({ id: 'dl-1', title: 'Lease Renewal, Wing B; Block A', deadlineType: 'verified', dueDate: '2026-12-30' }),
      makeDeadline({ id: 'dl-2', title: 'Ignored', status: 'dismissed', dueDate: '2026-12-31' }),
    ]);

    assert.match(ics, /BEGIN:VCALENDAR/);
    assert.match(ics, /X-WR-TIMEZONE:Asia\/Kolkata/);
    assert.match(ics, /DTSTART;VALUE=DATE:20261230/);
    assert.match(ics, /DTEND;VALUE=DATE:20261231/);
    assert.match(ics, /\[VERIFIED\] Lease Renewal\\, Wing B\\; Block A/);
    assert.equal(ics.includes('Ignored'), false);
    assert.match(ics, /END:VCALENDAR/);
  });
});

describe('VERITAS — Deterministic Cross-Case Conflict Scanner', () => {
  it('detects stale expiry validity drift, approval-gate violations, and cross-case jurisdiction conflicts without mutating cases', () => {
    const cases: VeritasCase[] = [
      makeCase({
        id: 'c-drift',
        caseNumber: 'VRT-1',
        expiryDate: '2025-11-30',
        validityStatus: 'valid', // intentionally stale!
      }),
      makeCase({
        id: 'c-gate',
        caseNumber: 'VRT-2',
        status: 'Resolved',
        isApproved: false,
        supportingDocsCount: 0,
        resolutionCount: 0,
        claimValue: 'Maharashtra',
        evidenceValue: 'Maharashtra',
      }),
    ];

    const report = scanVeritasCasesDeterministically(cases, '2026-12-24');
    assert.equal(report.totalCasesScanned, 2);
    assert.equal(report.issues.some((i) => i.code === 'expiry_status_drift' && i.caseId === 'c-drift'), true);
    assert.equal(report.issues.some((i) => i.code === 'missing_approval_gate' && i.caseId === 'c-gate'), true);
    assert.equal(report.issues.some((i) => i.code === 'cross_case_entity_conflict'), true);
    // Confirm read-only: statuses untouched
    assert.equal(cases[0].validityStatus, 'valid');
    assert.equal(cases[1].status, 'Resolved');
  });
});

describe('ORACLE — VAULT Required Document Keyword Matcher', () => {
  it('flags indexed lease/PAN documents as likely present and unrelated items as missing', () => {
    const docs: CaseDocument[] = [
      {
        id: 'd-1',
        caseId: 'c-1',
        ownerId: 'u1',
        fileName: 'commercial_lease_mumbai.pdf',
        mimeType: 'application/pdf',
        fileSize: 1024,
        docRole: 'primary_evidence',
        version: 1,
        uploadDate: '2026-12-20',
        expiryDate: '2027-12-20',
        extractedLocation: 'Maharashtra',
        extractedExcerpt: 'Executed lease agreement for Mumbai branch office.',
        extractionMethod: 'deterministic_parser',
        sha256: 'abc123def456',
      },
    ];
    const matches = matchRequiredDocumentsAgainstVault(
      ['Commercial Lease / Occupancy Proof', 'Food Safety Management Plan (FSMS)'],
      docs
    );
    assert.equal(matches[0]?.matched, true);
    assert.equal(matches[0]?.matchedDocName, 'commercial_lease_mumbai.pdf');
    assert.equal(matches[0]?.matchedCaseId, 'c-1');
    assert.equal(matches[1]?.matched, false);
  });
});

describe('CHRONOS — Deadline Urgency Classification', () => {
  it('groups overdue, due within 7 days, due within 30 days, completed, and dismissed counts', () => {
    const summary = classifyDeadlineUrgency(
      [
        makeDeadline({ id: 'over', dueDate: '2026-12-20', status: 'open' }),
        makeDeadline({ id: 'd7', dueDate: '2026-12-28', status: 'open' }),
        makeDeadline({ id: 'd30', dueDate: '2027-01-10', status: 'open' }),
        makeDeadline({ id: 'done', dueDate: '2026-12-01', status: 'completed' }),
        makeDeadline({ id: 'dis', dueDate: '2026-12-02', status: 'dismissed' }),
      ],
      '2026-12-24'
    );
    assert.equal(summary.overdue.length, 1);
    assert.equal(summary.dueWithin7Days.length, 1);
    assert.equal(summary.dueWithin30Days.length, 1);
    assert.equal(summary.openCount, 3);
    assert.equal(summary.completedCount, 1);
    assert.equal(summary.dismissedCount, 1);
  });
});

