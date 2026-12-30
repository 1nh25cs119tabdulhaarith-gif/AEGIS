import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareRegulatoryUpdates,
  findClosestPreviousUpdate,
} from '../src/lib/regulatoryDiff.ts';
import { runGlobalSearch, type GlobalSearchData } from '../src/lib/globalSearch.ts';
import type {
  AuditLog,
  RegulatoryChangeRecord,
  RegulusAuditLog,
  SystemAuditEvent,
} from '../src/types/aegis.ts';

function makeRegUpdate(overrides: Partial<RegulatoryChangeRecord>): RegulatoryChangeRecord {
  return {
    id: overrides.id ?? 'upd-1',
    ownerId: 'u1',
    dataOrigin: overrides.dataOrigin ?? 'real',
    title: overrides.title ?? 'RBI KYC Master Direction Update',
    authority: overrides.authority ?? 'Reserve Bank of India',
    jurisdiction: overrides.jurisdiction ?? 'India (Central)',
    country: overrides.country ?? 'India',
    state: overrides.state ?? 'Central',
    industry: overrides.industry ?? 'FinTech',
    changeType: overrides.changeType ?? 'amendment',
    publicationDate: overrides.publicationDate ?? '2026-11-10',
    sourceUrl: overrides.sourceUrl ?? 'https://rbi.org.in/circular-1',
    summary: overrides.summary ?? 'Updated customer due diligence timeline to 30 days.',
    explanation: overrides.explanation ?? 'Direct reference to official RBI circular.',
    supportingEvidence: overrides.supportingEvidence ?? ['Circular Section 4.1'],
    affectedIndustries: overrides.affectedIndustries ?? ['FinTech'],
    affectedOrgIds: overrides.affectedOrgIds ?? ['org-ka'],
    confidence: overrides.confidence ?? 'high',
    humanVerificationStatus: overrides.humanVerificationStatus ?? 'pending_human_review',
    retrievedAt: overrides.retrievedAt ?? '2026-11-10T09:00:00Z',
    createdAt: '2026-11-10T09:00:00Z',
  };
}

test('regulatoryDiff returns honest no-baseline result when no prior record matches', () => {
  const current = makeRegUpdate({
    id: 'u-curr',
    authority: 'FSSAI',
    jurisdiction: 'Maharashtra',
    title: 'Packaged Beverage Labelling Guideline',
    summary: 'Mandates nutritional allergen block on retail containers.',
    changeType: 'circular',
  });
  const history = [
    makeRegUpdate({
      id: 'u-other',
      authority: 'SEBI',
      jurisdiction: 'Central',
      title: 'LODR Filing Notice',
      summary: 'Quarterly shareholding disclosure format revised for listed issuers.',
      changeType: 'deadline_notice',
    }),
  ];

  const matched = findClosestPreviousUpdate(current, history);
  assert.equal(matched, null);

  const diff = compareRegulatoryUpdates(matched, current);
  assert.equal(diff.hasPrevious, false);
  assert.equal(diff.changeCount, 0);
  assert.match(diff.note, /No earlier saved record/i);
});

test('regulatoryDiff matches closest prior update and computes field & word-level diffs', () => {
  const previous = makeRegUpdate({
    id: 'u-prev',
    publicationDate: '2026-08-01',
    summary: 'Updated customer due diligence timeline to 45 days for NBFC entities.',
    supportingEvidence: ['Circular Section 4.1', 'Legacy Annex A'],
  });
  const current = makeRegUpdate({
    id: 'u-curr',
    publicationDate: '2026-12-15',
    summary: 'Updated customer due diligence timeline to 30 days for NBFC and FinTech entities.',
    supportingEvidence: ['Circular Section 4.1', 'New Annex B'],
  });

  const matched = findClosestPreviousUpdate(current, [previous]);
  assert.ok(matched);
  assert.equal(matched.id, 'u-prev');

  const diff = compareRegulatoryUpdates(matched, current);
  assert.equal(diff.hasPrevious, true);
  assert.ok(diff.changeCount >= 3);
  assert.deepEqual(diff.evidenceAdded, ['New Annex B']);
  assert.deepEqual(diff.evidenceRemoved, ['Legacy Annex A']);
  assert.ok(diff.tokens.some((t) => t.kind === 'added' && t.text === '30'));
  assert.ok(diff.tokens.some((t) => t.kind === 'removed' && t.text === '45'));
  assert.ok(diff.summaryAddedTerms.includes('fintech'));
});

test('globalSearch indexes system, VERITAS, and REGULUS audit streams and enforces origin/org filters', () => {
  const systemAuditLogs: SystemAuditEvent[] = [
    {
      id: 'sys-1',
      ownerId: 'u1',
      orgId: 'org-ka',
      category: 'data_modification',
      module: 'NEXUS',
      action: 'automation_suite_evaluated',
      actorName: 'Abdul',
      actorRole: 'super_admin',
      entityRef: 'all-5-pipelines',
      details: 'Evaluated 5 pipelines with 2 action required.',
      createdAt: '2026-12-28T10:00:00Z',
    },
    {
      id: 'sys-2',
      ownerId: 'u1',
      orgId: 'org-mh',
      category: 'approval_decision',
      module: 'VERITAS',
      action: 'case_approved',
      actorName: 'Abdul',
      actorRole: 'super_admin',
      entityRef: 'case-mh-1',
      details: 'Approved Maharashtra lease addendum.',
      createdAt: '2026-12-27T10:00:00Z',
    },
  ];

  const auditsByCase: Record<string, AuditLog[]> = {
    'demo-case-1': [
      {
        id: 'v-demo-1',
        caseId: 'demo-case-1',
        ownerId: 'demo',
        action: 'submitted_for_review',
        previousStatus: 'Pending',
        newStatus: 'Under Review',
        actorName: 'Demo Analyst',
        actorRole: 'analyst',
        details: 'Submitted demo trade licence evidence.',
        createdAt: '2026-12-25T10:00:00Z',
      },
    ],
    'real-case-9': [
      {
        id: 'v-real-9',
        caseId: 'real-case-9',
        ownerId: 'u1',
        action: 'case_approved',
        previousStatus: 'Under Review',
        newStatus: 'Resolved',
        actorName: 'Abdul',
        actorRole: 'admin',
        details: 'Verified renewal certificate.',
        createdAt: '2026-12-29T10:00:00Z',
      },
    ],
  };

  const regulusAuditLogs: RegulusAuditLog[] = [
    {
      id: 'reg-log-1',
      policyId: 'pol-101',
      ownerId: 'u1',
      action: 'policy_review_recorded',
      previousStatus: 'Attention Needed',
      newStatus: 'Compliant',
      actorName: 'Abdul',
      details: 'Confirmed Karnataka gazette circular.',
      createdAt: '2026-12-26T10:00:00Z',
    },
  ];

  const data: GlobalSearchData = {
    cases: [],
    documentsByCase: {},
    policies: [],
    researchRecords: [],
    regulatoryUpdates: [],
    deadlines: [],
    risks: [],
    organisations: [],
    systemAuditLogs,
    auditsByCase,
    regulusAuditLogs,
  };

  // Category filter returns all audit streams
  const allAudit = runGlobalSearch('', data, { category: 'audit' });
  assert.equal(allAudit.length, 5);
  assert.ok(allAudit.every((r) => r.targetModule === 'audit'));

  // Org filter hides org-mh system audit event
  const kaResults = runGlobalSearch('pipelines', data, { category: 'audit', orgId: 'org-ka' });
  assert.equal(kaResults.length, 1);
  assert.equal(kaResults[0].id, 'aud-sys-sys-1');
  const mhHidden = runGlobalSearch('Maharashtra lease', data, { category: 'audit', orgId: 'org-ka' });
  assert.equal(mhHidden.length, 0);

  // Real-only filter excludes demo-case-1 audit log
  const realOnly = runGlobalSearch('submitted', data, { category: 'audit', origin: 'real' });
  assert.equal(realOnly.length, 0);
  const allOrigin = runGlobalSearch('submitted', data, { category: 'audit', origin: 'all' });
  assert.equal(allOrigin.length, 1);
  assert.equal(allOrigin[0].dataOrigin, 'demo');

  // REGULUS audit log searchable by keyword
  const regHit = runGlobalSearch('Karnataka gazette', data, { category: 'audit' });
  assert.equal(regHit.length, 1);
  assert.equal(regHit[0].id, 'aud-r-reg-log-1');
});
