import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAllModuleStatuses,
  type ModuleStatusSummary,
} from '../src/lib/moduleStatus.ts';
import {
  INITIAL_DEMO_CASES,
  INITIAL_DEMO_DOCUMENTS,
  INITIAL_DEMO_POLICIES,
} from '../src/lib/demoData.ts';
import type {
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  ResearchRecord,
  VeritasCase,
} from '../src/types/aegis.ts';

function byId(list: ModuleStatusSummary[], id: string): ModuleStatusSummary {
  const found = list.find((item) => item.id === id);
  assert.ok(found, `Expected module summary for "${id}"`);
  return found;
}

function assertInvariants(statuses: ModuleStatusSummary[]) {
  assert.equal(statuses.length, 12);
  for (const s of statuses) {
    assert.ok(s.cardMetric.trim().length > 0, `cardMetric missing for ${s.id}`);
    assert.equal(
      s.completed + s.pending + s.notApplicable,
      s.total,
      `${s.name}: completed (${s.completed}) + pending (${s.pending}) + notApplicable (${s.notApplicable}) !== total (${s.total})`
    );
    assert.ok(
      s.blocked <= s.pending,
      `${s.name}: blocked (${s.blocked}) must not exceed pending (${s.pending})`
    );
    if (s.stateLabel === 'Clear') {
      assert.equal(s.pending, 0, `${s.name}: cannot be Clear with pending=${s.pending}`);
      assert.equal(s.blocked, 0, `${s.name}: cannot be Clear with blocked=${s.blocked}`);
    }
  }
}

const REFERENCE_DATE = '2026-12-25';

const defaultNexusSummary = {
  workflowCount: 1,
  totalStages: 6,
  completedStages: 0,
  readyStages: 1,
  blockedStages: 5,
};

test('computeAllModuleStatuses reconciles all 12 modules on baseline demo dataset with zero math contradictions', () => {
  const statuses = computeAllModuleStatuses({
    cases: INITIAL_DEMO_CASES,
    policies: INITIAL_DEMO_POLICIES,
    researchRecords: [],
    regulatoryUpdates: [],
    deadlines: [],
    documentsByCase: INITIAL_DEMO_DOCUMENTS,
    organisations: [],
    signedIn: false,
    scribeDraftCount: 0,
    nexusSummary: defaultNexusSummary,
    referenceDate: REFERENCE_DATE,
  });

  assertInvariants(statuses);

  // 01 REGULUS
  const regulus = byId(statuses, 'regulus');
  assert.equal(regulus.total, 4);
  assert.equal(regulus.completed, 1);
  assert.equal(regulus.pending, 3);
  assert.equal(regulus.notApplicable, 0);
  assert.equal(regulus.blocked, 3);
  assert.equal(regulus.stateLabel, 'Blocked');
  assert.ok(regulus.itemBlockers.some((r) => /demo policy/i.test(r)));
  assert.ok(regulus.externalConstraints.some((r) => /sign in/i.test(r)));

  // 02 VERITAS
  const veritas = byId(statuses, 'veritas');
  assert.equal(veritas.total, 4);
  assert.equal(veritas.completed, 1);
  assert.equal(veritas.pending, 3);
  assert.equal(veritas.blocked, 3);
  assert.equal(veritas.stateLabel, 'Blocked');
  assert.ok(veritas.itemBlockers.some((r) => /read-only/i.test(r)));

  // 03 SCRIBE: setup required when 0 local drafts
  const scribe = byId(statuses, 'scribe');
  assert.equal(scribe.total, 0);
  assert.equal(scribe.blocked, 0);
  assert.equal(scribe.stateLabel, 'Setup Required');
  assert.ok(scribe.externalConstraints.some((r) => /localStorage/i.test(r)));

  // 04 ATLAS: setup required, sign-in constraint separated from item blockers
  const atlas = byId(statuses, 'atlas');
  assert.equal(atlas.total, 0);
  assert.equal(atlas.blocked, 0);
  assert.equal(atlas.stateLabel, 'Setup Required');
  assert.ok(atlas.externalConstraints.some((r) => /sign in/i.test(r)));

  // 05 CHRONOS: setup required when 0 deadlines (never falsely Clear)
  const chronos = byId(statuses, 'chronos');
  assert.equal(chronos.total, 0);
  assert.equal(chronos.blocked, 0);
  assert.equal(chronos.stateLabel, 'Setup Required');
  assert.ok(chronos.externalConstraints.some((r) => /email\/SMS/i.test(r)));

  // 06 SENTINEL: 5 active risks (4 high severity)
  const sentinel = byId(statuses, 'sentinel');
  assert.equal(sentinel.total, 5);
  assert.equal(sentinel.pending, 5);
  assert.equal(sentinel.blocked, 4);
  assert.equal(sentinel.stateLabel, 'Blocked');

  // 07 ORACLE: 9 = 0 matched + 5 missing + 4 not triggered
  const oracle = byId(statuses, 'oracle');
  assert.equal(oracle.total, 9);
  assert.equal(oracle.completed, 0);
  assert.equal(oracle.pending, 5);
  assert.equal(oracle.notApplicable, 4);
  assert.equal(oracle.blocked, 5);
  assert.equal(oracle.stateLabel, 'Blocked');
  assert.ok(oracle.externalConstraints.some((r) => /organisation profile/i.test(r)));

  // 08 NEXUS
  const nexus = byId(statuses, 'nexus');
  assert.equal(nexus.total, 6);
  assert.equal(nexus.completed, 0);
  assert.equal(nexus.pending, 6);
  assert.equal(nexus.blocked, 5);
  assert.equal(nexus.stateLabel, 'Blocked');

  // 09 LEXICON
  const lexicon = byId(statuses, 'lexicon');
  assert.equal(lexicon.total, 8);
  assert.equal(lexicon.completed, 8);
  assert.equal(lexicon.pending, 0);
  assert.equal(lexicon.stateLabel, 'Clear');
  assert.ok(lexicon.externalConstraints.some((r) => /microphone/i.test(r)));

  // 10 PRISM
  const prism = byId(statuses, 'prism');
  assert.equal(prism.total, 8);
  assert.equal(prism.completed, 2);
  assert.equal(prism.pending, 6);
  assert.equal(prism.blocked, 1);
  assert.equal(prism.stateLabel, 'Blocked');

  // 11 VAULT: Action Pending while demo files await real uploads (never falsely Clear)
  const vault = byId(statuses, 'vault');
  assert.equal(vault.total, 5);
  assert.equal(vault.completed, 0);
  assert.equal(vault.pending, 5);
  assert.equal(vault.blocked, 0);
  assert.equal(vault.stateLabel, 'Action Pending');
  assert.ok(vault.externalConstraints.some((r) => /Firebase Storage/i.test(r)));

  // 12 GENESIS: minimum 1 workspace target keeps completed + pending === total
  const genesis = byId(statuses, 'genesis');
  assert.equal(genesis.total, 1);
  assert.equal(genesis.completed, 0);
  assert.equal(genesis.pending, 1);
  assert.equal(genesis.blocked, 1);
  assert.equal(genesis.stateLabel, 'Blocked');
});

test('counts and dismissed/N-A items reconcile cleanly across real lifecycle transitions', () => {
  const realOrg: Organisation = {
    id: 'org-live-1',
    ownerId: 'u-live',
    name: 'Kaveri Precision Pvt Ltd',
    jurisdiction: 'India (Karnataka)',
    state: 'Karnataka',
    industry: 'Manufacturing',
  };

  const makeRealCase = (status: VeritasCase['status'], isApproved: boolean): VeritasCase => ({
    id: 'real-case-1',
    ownerId: 'u-live',
    orgId: 'org-live-1',
    caseNumber: 'VRT-2026-901',
    title: 'Branch Lease State Variance',
    category: 'location_mismatch',
    dataOrigin: 'real',
    severity: 'high',
    status,
    entityName: 'Kaveri Precision Pvt Ltd',
    claimField: 'State',
    claimValue: 'Karnataka',
    claimSource: 'MCA',
    claimExcerpt: 'Karnataka',
    evidenceField: 'State',
    evidenceValue: 'Maharashtra',
    evidenceSource: 'lease.pdf',
    evidenceExcerpt: 'Maharashtra',
    neutralFinding: 'State differs between MCA and lease.',
    uploadDate: '2026-12-20',
    expiryDate: '2027-12-20',
    referenceDate: REFERENCE_DATE,
    validityStatus: 'valid',
    daysDelta: 360,
    documentName: 'lease.pdf',
    documentVersion: 1,
    supportingDocsCount: status === 'Pending' ? 0 : 1,
    resolutionCount: status === 'Pending' ? 0 : 1,
    isApproved,
    approvedByUid: isApproved ? 'admin-1' : '',
    approvedByName: isApproved ? 'Admin Reviewer' : '',
  });

  const baseUpdate: RegulatoryChangeRecord = {
    id: 'upd-1',
    ownerId: 'u-live',
    title: 'KA Shops & Establishments Amendment',
    authority: 'Labour Dept KA',
    jurisdiction: 'Karnataka',
    country: 'India',
    state: 'Karnataka',
    industry: 'Manufacturing',
    changeType: 'amendment',
    publicationDate: '2026-12-15',
    summary: 'Updated working hours filing.',
    explanation: 'Requires quarterly return.',
    supportingEvidence: ['Gazette'],
    sourceUrl: 'https://labour.karnataka.gov.in',
    affectedIndustries: ['Manufacturing'],
    affectedOrgIds: ['org-live-1'],
    confidence: 'high',
    humanVerificationStatus: 'pending_human_review',
    retrievedAt: '2026-12-20T00:00:00Z',
    dataOrigin: 'real',
  };

  const dismissedUpdate: RegulatoryChangeRecord = {
    ...baseUpdate,
    id: 'upd-dismissed',
    title: 'Unrelated Notice',
    humanVerificationStatus: 'dismissed',
  };

  const overdueDeadline: ComplianceDeadline = {
    id: 'dl-1',
    ownerId: 'u-live',
    title: 'GSTR-3B Return',
    authority: 'CBIC',
    jurisdiction: 'India',
    dueDate: '2026-12-20',
    deadlineType: 'verified',
    status: 'open',
    notes: 'Monthly filing',
    dataOrigin: 'real',
  };

  const dismissedDeadline: ComplianceDeadline = {
    ...overdueDeadline,
    id: 'dl-dismissed',
    title: 'Optional Seminar',
    status: 'dismissed',
  };

  const atlasRecord: ResearchRecord = {
    id: 'res-atlas-1',
    ownerId: 'u-live',
    query: '[ATLAS] Karnataka vs Maharashtra',
    country: 'India',
    state: 'Karnataka',
    industry: 'Manufacturing',
    summaryMarkdown: 'Side-by-side comparison saved.',
    citationsCount: 0,
    citationUrls: [],
    retrievedAt: '2026-12-22T00:00:00Z',
    createdAt: '2026-12-22T00:00:00Z',
  };

  const stagePending = computeAllModuleStatuses({
    cases: [makeRealCase('Pending', false)],
    policies: [],
    researchRecords: [],
    regulatoryUpdates: [baseUpdate, dismissedUpdate],
    deadlines: [overdueDeadline, dismissedDeadline],
    documentsByCase: {
      'real-case-1': [
        {
          id: 'doc-real-1',
          caseId: 'real-case-1',
          ownerId: 'u-live',
          fileName: 'lease.pdf',
          mimeType: 'application/pdf',
          fileSize: 12000,
          docRole: 'primary_evidence',
          version: 1,
          uploadDate: '2026-12-20',
          expiryDate: '2027-12-20',
          extractedLocation: 'Maharashtra',
          extractedExcerpt: 'Mumbai',
          extractionMethod: 'gemini_api',
          sha256: 'abc123',
        },
      ],
    },
    organisations: [realOrg],
    signedIn: true,
    scribeDraftCount: 0,
    nexusSummary: defaultNexusSummary,
    referenceDate: REFERENCE_DATE,
  });

  assertInvariants(stagePending);
  assert.equal(byId(stagePending, 'regulus').total, 2);
  assert.equal(byId(stagePending, 'regulus').pending, 1);
  assert.equal(byId(stagePending, 'regulus').notApplicable, 1);
  assert.equal(byId(stagePending, 'chronos').total, 2);
  assert.equal(byId(stagePending, 'chronos').pending, 1);
  assert.equal(byId(stagePending, 'chronos').notApplicable, 1);
  assert.equal(byId(stagePending, 'chronos').blocked, 1);
  assert.equal(byId(stagePending, 'vault').completed, 1);
  assert.equal(byId(stagePending, 'vault').stateLabel, 'Clear');
  assert.equal(byId(stagePending, 'genesis').stateLabel, 'Clear');

  const stageResolved = computeAllModuleStatuses({
    cases: [makeRealCase('Resolved', true)],
    policies: [],
    researchRecords: [atlasRecord],
    regulatoryUpdates: [{ ...baseUpdate, humanVerificationStatus: 'verified' }, dismissedUpdate],
    deadlines: [{ ...overdueDeadline, status: 'completed' }, dismissedDeadline],
    documentsByCase: {},
    organisations: [realOrg],
    signedIn: true,
    scribeDraftCount: 2,
    nexusSummary: {
      workflowCount: 1,
      totalStages: 6,
      completedStages: 6,
      readyStages: 0,
      blockedStages: 0,
    },
    referenceDate: REFERENCE_DATE,
  });

  assertInvariants(stageResolved);
  assert.equal(byId(stageResolved, 'veritas').stateLabel, 'Clear');
  assert.equal(byId(stageResolved, 'regulus').stateLabel, 'Clear');
  assert.equal(byId(stageResolved, 'chronos').stateLabel, 'Clear');
  assert.equal(byId(stageResolved, 'atlas').stateLabel, 'Clear');
  assert.equal(byId(stageResolved, 'scribe').stateLabel, 'Clear');
  assert.equal(byId(stageResolved, 'nexus').stateLabel, 'Clear');
  assert.equal(byId(stageResolved, 'prism').stateLabel, 'Clear');
  assert.equal(byId(stageResolved, 'sentinel').total, 0);
  assert.ok(!byId(stageResolved, 'oracle').externalConstraints.some((r) => /organisation profile/i.test(r)));
});
