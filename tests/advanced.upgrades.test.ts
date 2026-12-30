import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeHttpUrl, sanitizeHttpUrl } from '../src/lib/urlSafety';
import { hasPermission, normalizeRole, ROLE_ORDER } from '../src/lib/rbac';
import { runGlobalSearch } from '../src/lib/globalSearch';
import { generateSmartNotifications, matchAffectedOrganisations } from '../src/lib/notifications';
import {
  BACKUP_SCHEMA_VERSION,
  buildBackupEnvelope,
  computeBackupDiff,
  verifyBackupEnvelope,
} from '../src/lib/backupManager';
import type {
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  RiskItem,
  VeritasCase,
} from '../src/types/aegis';

test('urlSafety allows only http/https URLs and blocks unsafe schemes', () => {
  assert.equal(isSafeHttpUrl('https://www.gst.gov.in/news'), true);
  assert.equal(isSafeHttpUrl('http://example.com/path'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('not-a-url'), false);
  assert.equal(sanitizeHttpUrl('javascript:void(0)'), '');
  assert.equal(sanitizeHttpUrl('https://mca.gov.in'), 'https://mca.gov.in');
});

test('rbac normalizes legacy roles, enforces server-gated approvals, and covers all 6 roles', () => {
  assert.equal(ROLE_ORDER.length, 6);
  assert.equal(normalizeRole('analyst', false), 'compliance_officer');
  assert.equal(normalizeRole('employee', true), 'super_admin');
  assert.equal(normalizeRole('unknown_role', false), 'employee');

  // Final approval gate strictly requires server-verified platform admin
  assert.equal(hasPermission('org_admin', 'approveCases', false), false);
  assert.equal(hasPermission('reviewer', 'approveCases', false), false);
  assert.equal(hasPermission('super_admin', 'approveCases', true), true);

  // Auditors can read audit trails and export reports but cannot edit docs
  assert.equal(hasPermission('auditor', 'viewAuditTrail', false), true);
  assert.equal(hasPermission('auditor', 'exportReports', false), true);
  assert.equal(hasPermission('auditor', 'editDocuments', false), false);
});

const sampleOrgs: Organisation[] = [
  {
    id: 'org-1',
    ownerId: 'u1',
    name: 'Horizon Foods Pvt Ltd',
    jurisdiction: 'India (Karnataka)',
    state: 'Karnataka',
    industry: 'Food Processing',
  },
  {
    id: 'org-2',
    ownerId: 'u1',
    name: 'Deccan Logistics LLP',
    jurisdiction: 'India (Maharashtra)',
    state: 'Maharashtra',
    industry: 'Logistics',
  },
];

const sampleCases: VeritasCase[] = [
  {
    id: 'case-1',
    ownerId: 'u1',
    orgId: 'org-1',
    caseNumber: 'VRT-2026-101',
    title: 'Warehouse Lease Address Mismatch',
    category: 'location_mismatch',
    dataOrigin: 'real',
    severity: 'high',
    status: 'Under Review',
    entityName: 'Horizon Foods Pvt Ltd',
    claimField: 'Registered State',
    claimValue: 'Karnataka',
    claimSource: 'GST Profile',
    claimExcerpt: 'Bengaluru',
    evidenceField: 'Lease City',
    evidenceValue: 'Pune',
    evidenceSource: 'lease.pdf',
    evidenceExcerpt: 'Pune',
    neutralFinding: 'Address mismatch between profile and lease.',
    uploadDate: '2026-10-01',
    expiryDate: '2027-10-01',
    referenceDate: '2026-12-01',
    validityStatus: 'valid',
    daysDelta: 300,
    documentName: 'lease.pdf',
    documentVersion: 1,
    supportingDocsCount: 1,
    resolutionCount: 1,
    isApproved: false,
    approvedByUid: '',
    approvedByName: '',
  },
];

const samplePolicies: RegulusPolicy[] = [
  {
    id: 'pol-1',
    ownerId: 'u1',
    code: 'FSSAI-01',
    title: 'Packaging Label Compliance',
    jurisdiction: 'India - Central',
    category: 'Food Safety',
    status: 'Attention Needed',
    nextReviewDate: '2026-12-30',
    summary: 'Verify allergen labelling updates.',
    dataOrigin: 'real',
  },
];

const sampleDeadlines: ComplianceDeadline[] = [
  {
    id: 'dl-overdue',
    ownerId: 'u1',
    title: 'GSTR-3B Monthly Return',
    authority: 'CBIC',
    jurisdiction: 'India',
    dueDate: '2026-12-10',
    deadlineType: 'verified',
    status: 'open',
    notes: 'Monthly filing',
    dataOrigin: 'real',
  },
  {
    id: 'dl-soon',
    ownerId: 'u1',
    title: 'EPF Challan Deposit',
    authority: 'EPFO',
    jurisdiction: 'India',
    dueDate: '2026-12-28',
    deadlineType: 'verified',
    status: 'open',
    notes: 'Upcoming deposit',
    dataOrigin: 'real',
  },
];

const sampleUpdates: RegulatoryChangeRecord[] = [
  {
    id: 'upd-1',
    ownerId: 'u1',
    title: 'FSSAI Revised Nutritional Labelling Amendment',
    authority: 'FSSAI',
    jurisdiction: 'India - Central',
    country: 'India',
    state: 'Central',
    industry: 'Food Processing',
    changeType: 'amendment',
    publicationDate: '2026-12-18',
    summary: 'Updated front-of-pack nutrition rules.',
    explanation: 'Applies to packaged food manufacturers.',
    supportingEvidence: ['Gazette reference'],
    sourceUrl: 'https://fssai.gov.in',
    affectedIndustries: ['Food Processing'],
    affectedOrgIds: ['org-1'],
    confidence: 'high',
    humanVerificationStatus: 'pending_human_review',
    retrievedAt: '2026-12-20T00:00:00Z',
    dataOrigin: 'real',
  },
];

const sampleRisks: RiskItem[] = [
  {
    id: 'rk-1',
    source: 'VERITAS',
    severity: 'high',
    title: 'Unresolved address contradiction',
    summary: 'Profile differs from lease document.',
    escalationPath: 'Reviewer sign-off',
    linkedCaseId: 'case-1',
    dataOrigin: 'real',
  },
];

test('globalSearch finds and filters across modules, cases, policies, updates, and orgs', () => {
  const res = runGlobalSearch(
    'FSSAI',
    {
      cases: sampleCases,
      documentsByCase: {},
      policies: samplePolicies,
      researchRecords: [],
      regulatoryUpdates: sampleUpdates,
      deadlines: sampleDeadlines,
      risks: sampleRisks,
      organisations: sampleOrgs,
    },
    { origin: 'real' }
  );
  assert.ok(res.some((r) => r.category === 'policy' && r.entityId === 'pol-1'));
  assert.ok(res.some((r) => r.category === 'regulatory_update' && r.entityId === 'upd-1'));

  const demoFiltered = runGlobalSearch(
    'Warehouse',
    {
      cases: sampleCases,
      documentsByCase: {},
      policies: samplePolicies,
      researchRecords: [],
      regulatoryUpdates: sampleUpdates,
      deadlines: sampleDeadlines,
      risks: sampleRisks,
      organisations: sampleOrgs,
    },
    { origin: 'demo' }
  );
  assert.equal(demoFiltered.length, 0);
});

test('notifications generate prioritized overdue, upcoming, approval, regulatory, and risk alerts', () => {
  const matched = matchAffectedOrganisations(
    { state: 'Central', jurisdiction: 'India - Central', industry: 'Food Processing' },
    sampleOrgs
  );
  assert.deepEqual(matched, ['org-1']);

  const notifs = generateSmartNotifications({
    deadlines: sampleDeadlines,
    cases: sampleCases,
    risks: sampleRisks,
    regulatoryUpdates: sampleUpdates,
    organisations: sampleOrgs,
    referenceDateIso: '2026-12-25',
    alertWindowDays: 7,
  });

  assert.ok(notifs.some((n) => n.category === 'deadline_overdue'));
  assert.ok(notifs.some((n) => n.category === 'deadline_upcoming'));
  assert.ok(notifs.some((n) => n.category === 'pending_approval'));
  assert.ok(notifs.some((n) => n.category === 'regulatory_change'));
  assert.ok(notifs.some((n) => n.category === 'high_risk'));
});

test('backupManager creates verifiable SHA-256 envelope, detects tampering, and computes dry-run diff', async () => {
  const envelope = await buildBackupEnvelope(
    {
      organisations: sampleOrgs,
      veritasCases: sampleCases,
      regulusPolicies: samplePolicies,
      complianceDeadlines: sampleDeadlines,
      researchRecords: [],
      regulatoryUpdates: sampleUpdates,
      systemAuditLogs: [],
    },
    'all'
  );

  assert.equal(envelope.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(envelope.counts.total, 7);

  const verified = await verifyBackupEnvelope(JSON.stringify(envelope));
  assert.equal(verified.valid, true);
  assert.equal(verified.checksumMatch, true);

  // Tamper test: alter payload title without updating SHA-256
  const tampered = structuredClone(envelope);
  tampered.payload.organisations[0].name = 'Tampered Entity';
  const tamperedCheck = await verifyBackupEnvelope(JSON.stringify(tampered));
  assert.equal(tamperedCheck.valid, false);
  assert.equal(tamperedCheck.checksumMatch, false);

  const diff = computeBackupDiff(envelope.payload, {
    orgIds: new Set(['org-1']),
    policyIds: new Set(),
    deadlineIds: new Set(['dl-overdue']),
    regulatoryUpdateIds: new Set(),
  });
  assert.equal(diff.newOrgs, 1);
  assert.equal(diff.newPolicies, 1);
  assert.equal(diff.newDeadlines, 1);
  assert.equal(diff.newRegulatoryUpdates, 1);
  assert.equal(diff.skippedExisting, 2);
});
