import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileComplianceRisks,
  computeReadinessMetrics,
} from '../src/lib/complianceEngine.ts';
import { generateSmartNotifications } from '../src/lib/notifications.ts';
import {
  INITIAL_DEMO_CASES,
  INITIAL_DEMO_DOCUMENTS,
  INITIAL_DEMO_POLICIES,
} from '../src/lib/demoData.ts';
import {
  classifyCaseDisposition,
  classifyDeadlineDisposition,
  classifyPolicyDisposition,
  getCaseEvidenceChecklist,
  getDeadlineRequirements,
  getPolicyRequirements,
} from '../src/lib/alertPlaybooks.ts';
import type { ComplianceDeadline, VeritasCase } from '../src/types/aegis.ts';

const EVAL_DATE = '2026-12-28';

const SYNTHETIC_REAL_LEASE_DEADLINE: ComplianceDeadline = {
  id: 'test-real-ka-lease',
  ownerId: 'test-user',
  title: 'Renew Karnataka Commercial Lease Addendum',
  authority: 'Landlord / Sub-Registrar',
  jurisdiction: 'India (Karnataka)',
  dueDate: '2026-12-26',
  deadlineType: 'target',
  status: 'open',
  notes: 'Synthetic test fixture representing a real user-created Firestore deadline.',
  sourceUrl: '',
  dataOrigin: 'real',
};

test('Six dashboard alerts link to authoritative modules, separate real vs demo, and use live UTC expiry math', () => {
  const deadlines = [SYNTHETIC_REAL_LEASE_DEADLINE];
  const risks = compileComplianceRisks(
    INITIAL_DEMO_CASES,
    INITIAL_DEMO_POLICIES,
    deadlines,
    EVAL_DATE
  );

  // VRT-2026-002 (expiry 2025-11-30) evaluated on 2026-12-28 UTC = 393 days overdue (not stale 389)
  const expRisk = risks.find((r) => r.linkedCaseId === 'demo-case-b-expired');
  assert.ok(expRisk, 'Expected expired risk for VRT-2026-002');
  assert.match(expRisk.summary, /393 days/);
  assert.match(expRisk.summary, /2026-12-28 UTC/);
  assert.match(expRisk.summary, /stored snapshot 2026-12-24: -389d/);
  assert.equal(expRisk.evaluationDate, EVAL_DATE);

  // VRT-2026-001 stays neutral and does not assume either location
  const locRisk = risks.find((r) => r.linkedCaseId === 'demo-case-a-location');
  assert.ok(locRisk, 'Expected location mismatch risk for VRT-2026-001');
  assert.match(locRisk.summary, /Do not assume either location/i);
  assert.equal(locRisk.evaluationDate, EVAL_DATE);

  // REGULUS policies link directly to policy id and code
  const reg101 = risks.find((r) => r.linkedPolicyId === 'demo-pol-001');
  assert.ok(reg101, 'Expected risk for REG-IN-101');
  assert.equal(reg101.linkedPolicyCode, 'REG-IN-101');
  assert.equal(reg101.evaluationDate, EVAL_DATE);

  const reg204 = risks.find((r) => r.linkedPolicyId === 'demo-pol-002');
  assert.ok(reg204, 'Expected risk for REG-IN-204');
  assert.equal(reg204.linkedPolicyCode, 'REG-IN-204');
  assert.match(reg204.summary, /2026-12-01 is overdue/i);

  const notifications = generateSmartNotifications({
    deadlines,
    cases: INITIAL_DEMO_CASES,
    risks,
    regulatoryUpdates: [],
    organisations: [],
    referenceDateIso: EVAL_DATE,
  });

  // Exactly 6 alerts, zero duplicates
  assert.equal(notifications.length, 6);

  const vrt1 = notifications.find((n) => n.targetEntityId === 'demo-case-a-location');
  assert.ok(vrt1);
  assert.equal(vrt1.dataOrigin, 'demo');
  assert.equal(vrt1.targetModule, 'veritas');
  assert.equal(vrt1.sourceModule, 'VERITAS → SENTINEL');
  assert.equal(vrt1.humanActionRequired, true);

  const vrt2 = notifications.find((n) => n.targetEntityId === 'demo-case-b-expired');
  assert.ok(vrt2);
  assert.equal(vrt2.dataOrigin, 'demo');
  assert.equal(vrt2.targetModule, 'veritas');
  assert.equal(vrt2.sourceModule, 'VERITAS → SENTINEL');
  assert.match(vrt2.message, /393 days/);

  const pol101 = notifications.find((n) => n.targetEntityId === 'demo-pol-001');
  assert.ok(pol101);
  assert.equal(pol101.dataOrigin, 'demo');
  assert.equal(pol101.targetModule, 'regulus');
  assert.equal(pol101.actionLabel, 'Inspect Policy');

  const pol204 = notifications.find((n) => n.targetEntityId === 'demo-pol-002');
  assert.ok(pol204);
  assert.equal(pol204.dataOrigin, 'demo');
  assert.equal(pol204.targetModule, 'regulus');
  assert.equal(pol204.actionLabel, 'Inspect Policy');

  const leaseNotif = notifications.find((n) => n.targetEntityId === SYNTHETIC_REAL_LEASE_DEADLINE.id);
  assert.ok(leaseNotif);
  assert.equal(leaseNotif.dataOrigin, 'real');
  assert.equal(leaseNotif.targetModule, 'chronos');
  assert.equal(leaseNotif.category, 'deadline_overdue');
  assert.equal(leaseNotif.sourceModule, 'CHRONOS');
  assert.equal(leaseNotif.humanActionRequired, true);

  const vrt3 = notifications.find((n) => n.targetEntityId === 'demo-case-c-review');
  assert.ok(vrt3);
  assert.equal(vrt3.dataOrigin, 'demo');
  assert.equal(vrt3.targetModule, 'veritas');
  assert.equal(vrt3.category, 'pending_approval');
  assert.equal(vrt3.sourceModule, 'VERITAS');
  assert.equal(vrt3.humanActionRequired, true);
});

test('Verified completion clears real deadline alert while preserving unresolved demo alerts', () => {
  const verifiedDeadline: ComplianceDeadline = {
    ...SYNTHETIC_REAL_LEASE_DEADLINE,
    status: 'completed',
    notes: `${SYNTHETIC_REAL_LEASE_DEADLINE.notes}\n[VERIFIED 2026-12-28 UTC] Signed addendum #KA-LA-2026-09 archived.`,
  };

  const risks = compileComplianceRisks(
    INITIAL_DEMO_CASES,
    INITIAL_DEMO_POLICIES,
    [verifiedDeadline],
    EVAL_DATE
  );
  const notifications = generateSmartNotifications({
    deadlines: [verifiedDeadline],
    cases: INITIAL_DEMO_CASES,
    risks,
    regulatoryUpdates: [],
    organisations: [],
    referenceDateIso: EVAL_DATE,
  });

  assert.equal(
    risks.some((r) => r.linkedDeadlineId === verifiedDeadline.id),
    false
  );
  assert.equal(
    notifications.some((n) => n.targetEntityId === verifiedDeadline.id),
    false
  );
  // All 5 demo alerts stay visible (never deleted or flipped)
  assert.equal(notifications.length, 5);
  assert.ok(notifications.every((n) => n.dataOrigin === 'demo'));
});

test('PRISM readiness score recomputes live UTC expiry drift even if stored validityStatus is stale', () => {
  const staleValidCase: VeritasCase = {
    ...INITIAL_DEMO_CASES[1],
    id: 'real-case-stale-expiry',
    caseNumber: 'VRT-REAL-101',
    dataOrigin: 'real',
    status: 'Pending',
    expiryDate: '2026-12-26', // expired 2 days ago on 2026-12-28 UTC
    referenceDate: '2026-12-24',
    validityStatus: 'valid', // stale snapshot
    daysDelta: 2,
    supportingDocsCount: 1,
  };

  const before = computeReadinessMetrics({
    cases: [staleValidCase],
    policies: [],
    documentsByCase: INITIAL_DEMO_DOCUMENTS,
    deadlines: [],
    realOnly: true,
    referenceDate: EVAL_DATE,
  });
  assert.equal(before.expiredDocsCount, 1);

  const afterResolved: VeritasCase = {
    ...staleValidCase,
    status: 'Resolved',
    isApproved: true,
    resolutionCount: 1,
  };
  const after = computeReadinessMetrics({
    cases: [afterResolved],
    policies: [],
    documentsByCase: INITIAL_DEMO_DOCUMENTS,
    deadlines: [],
    realOnly: true,
    referenceDate: EVAL_DATE,
  });
  assert.equal(after.expiredDocsCount, 0);
  assert.ok((after.score ?? 0) > (before.score ?? 0));
});

test('Alert playbooks classify all six alerts accurately and link REGULUS policies to VERITAS cases', () => {
  // 1. CHRONOS overdue lease addendum (due 2026-12-26 -> 2 days overdue on 2026-12-28 UTC)
  const dlReqs = getDeadlineRequirements(
    SYNTHETIC_REAL_LEASE_DEADLINE,
    INITIAL_DEMO_DOCUMENTS,
    INITIAL_DEMO_CASES,
    EVAL_DATE
  );
  assert.equal(dlReqs.length, 3);
  assert.ok(dlReqs.every((r) => !r.matched), 'Demo docs must not satisfy real lease deadline requirements');
  assert.equal(
    classifyDeadlineDisposition(SYNTHETIC_REAL_LEASE_DEADLINE, INITIAL_DEMO_DOCUMENTS, INITIAL_DEMO_CASES, EVAL_DATE),
    'AWAITING DOCUMENT'
  );

  const submittedDeadline: ComplianceDeadline = {
    ...SYNTHETIC_REAL_LEASE_DEADLINE,
    notes: 'Submitted.\n[SUBMITTED 2026-12-28 UTC] Signed addendum pending reviewer verification.',
  };
  assert.equal(
    classifyDeadlineDisposition(submittedDeadline, INITIAL_DEMO_DOCUMENTS, INITIAL_DEMO_CASES, EVAL_DATE),
    'AWAITING HUMAN APPROVAL'
  );

  const verifiedDeadline: ComplianceDeadline = {
    ...SYNTHETIC_REAL_LEASE_DEADLINE,
    status: 'completed',
    notes: 'Verified.\n[VERIFIED 2026-12-28 UTC] Executed addendum archived.',
  };
  assert.equal(
    classifyDeadlineDisposition(verifiedDeadline, INITIAL_DEMO_DOCUMENTS, INITIAL_DEMO_CASES, EVAL_DATE),
    'RESOLVED'
  );

  // 2. VRT-2026-001 -> AWAITING DOCUMENT
  const caseA = INITIAL_DEMO_CASES.find((c) => c.id === 'demo-case-a-location')!;
  const caseAChecklist = getCaseEvidenceChecklist(
    caseA,
    INITIAL_DEMO_DOCUMENTS[caseA.id] || [],
    EVAL_DATE
  );
  assert.ok(caseAChecklist.some((r) => r.matched && r.matchedDocName === 'lease_mumbai_2025.pdf'));
  assert.ok(caseAChecklist.some((r) => !r.matched));
  assert.equal(classifyCaseDisposition(caseA, INITIAL_DEMO_DOCUMENTS[caseA.id] || [], EVAL_DATE), 'AWAITING DOCUMENT');

  // 3. VRT-2026-002 -> AWAITING DOCUMENT (expired trade_license_2025.pdf excluded from valid match)
  const caseB = INITIAL_DEMO_CASES.find((c) => c.id === 'demo-case-b-expired')!;
  const caseBChecklist = getCaseEvidenceChecklist(
    caseB,
    INITIAL_DEMO_DOCUMENTS[caseB.id] || [],
    EVAL_DATE
  );
  assert.ok(caseBChecklist.every((r) => !r.matched), 'Expired trade_license_2025.pdf must not count as valid renewal');
  assert.equal(classifyCaseDisposition(caseB, INITIAL_DEMO_DOCUMENTS[caseB.id] || [], EVAL_DATE), 'AWAITING DOCUMENT');

  // 4. REG-IN-101 links to VRT-2026-001 -> AWAITING DOCUMENT
  const reg101 = INITIAL_DEMO_POLICIES.find((p) => p.id === 'demo-pol-001')!;
  const reg101Info = getPolicyRequirements(reg101, INITIAL_DEMO_DOCUMENTS, INITIAL_DEMO_CASES, EVAL_DATE);
  assert.ok(reg101Info.linkedCases.some((c) => c.caseNumber === 'VRT-2026-001'));
  assert.equal(classifyPolicyDisposition(reg101, INITIAL_DEMO_DOCUMENTS, INITIAL_DEMO_CASES, EVAL_DATE), 'AWAITING DOCUMENT');

  // 5. REG-IN-204 links to VRT-2026-002 & is overdue -> AWAITING DOCUMENT
  const reg204 = INITIAL_DEMO_POLICIES.find((p) => p.id === 'demo-pol-002')!;
  const reg204Info = getPolicyRequirements(reg204, INITIAL_DEMO_DOCUMENTS, INITIAL_DEMO_CASES, EVAL_DATE);
  assert.equal(reg204Info.isOverdue, true);
  assert.ok(reg204Info.linkedCases.some((c) => c.caseNumber === 'VRT-2026-002'));
  assert.equal(classifyPolicyDisposition(reg204, INITIAL_DEMO_DOCUMENTS, INITIAL_DEMO_CASES, EVAL_DATE), 'AWAITING DOCUMENT');

  // 6. VRT-2026-003 -> AWAITING HUMAN APPROVAL
  const caseC = INITIAL_DEMO_CASES.find((c) => c.id === 'demo-case-c-review')!;
  assert.equal(classifyCaseDisposition(caseC, INITIAL_DEMO_DOCUMENTS[caseC.id] || [], EVAL_DATE), 'AWAITING HUMAN APPROVAL');

  // Also verify 2 days overdue wording on 2026-12-26 deadline evaluated 2026-12-28 UTC
  const notifications = generateSmartNotifications({
    deadlines: [SYNTHETIC_REAL_LEASE_DEADLINE],
    cases: INITIAL_DEMO_CASES,
    risks: compileComplianceRisks(INITIAL_DEMO_CASES, INITIAL_DEMO_POLICIES, [SYNTHETIC_REAL_LEASE_DEADLINE], EVAL_DATE),
    regulatoryUpdates: [],
    organisations: [],
    referenceDateIso: EVAL_DATE,
  });
  const kaNotif = notifications.find((n) => n.targetEntityId === SYNTHETIC_REAL_LEASE_DEADLINE.id);
  assert.ok(kaNotif);
  assert.match(kaNotif.message, /2 days overdue as of 2026-12-28 UTC/);
});
