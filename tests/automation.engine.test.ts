import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDocumentVersionChains,
  evaluateCrossModuleAutomations,
  listReadinessWhatIfBlockers,
} from '../src/lib/automationEngine.ts';
import type {
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  VeritasCase,
} from '../src/types/aegis.ts';

const REF_DATE = '2026-12-28';

const sampleOrg: Organisation = {
  id: 'org-1',
  ownerId: 'u1',
  name: 'Acme India Private Limited',
  entityType: 'private_limited',
  industry: 'Retail & Distribution',
  jurisdiction: 'India',
  state: 'Karnataka',
  monitoredStates: ['Karnataka', 'Maharashtra'],
  employeeCount: 25,
  annualTurnoverInr: 12_000_000,
  handlesFood: false,
  exportsGoods: false,
  hasPhysicalPremises: true,
};

const openCase: VeritasCase = {
  id: 'case-1',
  ownerId: 'u1',
  caseNumber: 'VRT-2026-001',
  title: 'Location mismatch Karnataka vs Maharashtra',
  category: 'expired_document',
  dataOrigin: 'real',
  severity: 'high',
  status: 'Pending',
  entityName: 'Acme India Private Limited',
  claimField: 'Registered State',
  claimValue: 'Karnataka',
  claimSource: 'Master Entity Registry',
  claimExcerpt: 'Registered office listed in Bengaluru, Karnataka.',
  evidenceField: 'Trade Licence Expiry',
  evidenceValue: '2025-11-30',
  evidenceSource: 'trade_license_2025.pdf',
  evidenceExcerpt: 'Licence expired on 2025-11-30.',
  neutralFinding: 'Registry and supporting document show unresolved discrepancy.',
  uploadDate: '2026-12-01',
  expiryDate: '2025-11-30',
  referenceDate: REF_DATE,
  validityStatus: 'expired',
  daysDelta: -393,
  documentName: 'trade_license_2025.pdf',
  documentVersion: 1,
  supportingDocsCount: 1,
  resolutionCount: 0,
  isApproved: false,
  approvedByUid: '',
  approvedByName: '',
};

const attentionPolicy: RegulusPolicy = {
  id: 'pol-1',
  ownerId: 'u1',
  code: 'REG-IN-204',
  title: 'Trade Licence Renewal Control',
  jurisdiction: 'Karnataka',
  category: 'Licensing',
  summary: 'Maintain valid municipal trade licence.',
  status: 'Attention Needed',
  nextReviewDate: '2026-12-20',
  dataOrigin: 'real',
};

const regUpdate: RegulatoryChangeRecord = {
  id: 'upd-1',
  ownerId: 'u1',
  title: 'Karnataka Shops & Establishments Renewal Amendment 2026',
  authority: 'Department of Labour, Karnataka',
  country: 'India',
  state: 'Karnataka',
  jurisdiction: 'Karnataka',
  industry: 'Retail & Distribution',
  changeType: 'amendment',
  publicationDate: '2026-12-15',
  summary: 'Revised renewal declaration requirements for commercial establishments.',
  explanation: 'Commercial premises in Karnataka must submit updated declarations.',
  supportingEvidence: ['Official Labour Department circular published 2026-12-15.'],
  sourceUrl: 'https://labour.karnataka.gov.in/',
  affectedIndustries: ['Retail & Distribution'],
  affectedOrgIds: ['org-1'],
  confidence: 'high',
  humanVerificationStatus: 'pending_human_review',
  retrievedAt: '2026-12-28T00:00:00Z',
  dataOrigin: 'real',
};

const overdueDeadline: ComplianceDeadline = {
  id: 'dl-1',
  ownerId: 'u1',
  title: 'Renew Karnataka Commercial Lease Addendum',
  authority: 'Sub-Registrar / Internal Legal',
  jurisdiction: 'Karnataka',
  dueDate: '2026-12-26',
  deadlineType: 'target',
  status: 'open',
  notes: 'Awaiting signed addendum upload.',
  dataOrigin: 'real',
};

const sampleDocs: Record<string, CaseDocument[]> = {
  'case-1': [
    {
      id: 'doc-v1',
      ownerId: 'u1',
      caseId: 'case-1',
      fileName: 'trade_license_2025.pdf',
      mimeType: 'application/pdf',
      fileSize: 12000,
      docRole: 'primary_evidence',
      version: 1,
      uploadDate: '2026-12-01',
      expiryDate: '2025-11-30',
      extractedLocation: 'Karnataka',
      extractedExcerpt: 'Expired 2025-11-30',
      extractionMethod: 'deterministic_parser',
      sha256: 'aaa111',
    },
    {
      id: 'doc-v2',
      ownerId: 'u1',
      caseId: 'case-1',
      fileName: 'trade_license_2026_renewal.pdf',
      mimeType: 'application/pdf',
      fileSize: 14000,
      docRole: 'primary_evidence',
      version: 2,
      uploadDate: '2026-12-20',
      expiryDate: '2027-11-30',
      extractedLocation: 'Karnataka',
      extractedExcerpt: 'Valid through 2027-11-30',
      extractionMethod: 'deterministic_parser',
      sha256: 'bbb222',
    },
  ],
};

describe('automationEngine', () => {
  it('evaluates all 5 cross-module automation pipelines with live signals', () => {
    const pipelines = evaluateCrossModuleAutomations({
      organisations: [sampleOrg],
      cases: [openCase],
      policies: [attentionPolicy],
      regulatoryUpdates: [regUpdate],
      deadlines: [overdueDeadline],
      documentsByCase: sampleDocs,
      scribeDraftCount: 2,
      referenceDate: REF_DATE,
    });

    assert.equal(pipelines.length, 5);
    assert.deepEqual(
      pipelines.map((p) => p.id),
      [
        'veritas_to_sentinel_nexus',
        'regulus_to_chronos_sentinel',
        'oracle_to_vault_chronos',
        'scribe_to_veritas_prism',
        'genesis_to_oracle_modules',
      ]
    );

    const p1 = pipelines[0];
    assert.equal(p1.status, 'action_required');
    assert.equal(p1.humanGateRequired, true);
    assert.ok(p1.actions.some((a) => a.kind === 'inspect_case' && a.caseId === 'case-1'));

    const p2 = pipelines[1];
    assert.equal(p2.status, 'action_required');
    const regDl = p2.actions.find((a) => a.kind === 'create_deadline');
    assert.ok(regDl?.deadlinePayload);
    assert.equal(regDl?.deadlinePayload?.dueDate, '2027-01-11');

    const p3 = pipelines[2];
    assert.equal(p3.status, 'action_required');
    const missingDl = p3.actions.find((a) => a.kind === 'create_deadline');
    assert.ok(missingDl?.deadlinePayload);
    assert.equal(missingDl?.deadlinePayload?.dueDate, '2027-01-18');

    const p4 = pipelines[3];
    assert.equal(p4.status, 'monitoring');
    assert.match(p4.summary, /2 SCRIBE drafts/);

    const p5 = pipelines[4];
    assert.equal(p5.status, 'clear');
    assert.match(p5.summary, /1 organisation workspace/);
  });

  it('suppresses duplicate REGULUS deadline proposals when a matching open deadline exists', () => {
    const existingMatching: ComplianceDeadline = {
      ...overdueDeadline,
      id: 'dl-match',
      title: `Assess: ${regUpdate.title}`,
      dueDate: '2027-01-10',
    };
    const pipelines = evaluateCrossModuleAutomations({
      organisations: [sampleOrg],
      cases: [],
      policies: [],
      regulatoryUpdates: [regUpdate],
      deadlines: [existingMatching],
      documentsByCase: {},
      referenceDate: REF_DATE,
    });

    const p2 = pipelines.find((p) => p.id === 'regulus_to_chronos_sentinel');
    assert.ok(p2);
    assert.equal(
      p2.actions.some((a) => a.kind === 'create_deadline'),
      false
    );
  });

  it('computes accurate positive projected gains for readiness What-If blockers', () => {
    const { baseline, blockers } = listReadinessWhatIfBlockers({
      cases: [openCase],
      policies: [attentionPolicy],
      documentsByCase: sampleDocs,
      deadlines: [overdueDeadline],
      realOnly: true,
      referenceDate: REF_DATE,
    });

    assert.ok(baseline.score !== null && baseline.score < 100);
    assert.equal(blockers.length, 3);
    for (const b of blockers) {
      assert.ok(b.projectedGainPts > 0, `expected positive gain for ${b.id}, got ${b.projectedGainPts}`);
    }
    assert.ok(blockers[0].projectedGainPts >= blockers[blockers.length - 1].projectedGainPts);
  });

  it('builds VAULT document version chains marking Latest vs Superseded', () => {
    const chains = buildDocumentVersionChains(sampleDocs);
    assert.equal(chains.length, 1);
    const chain = chains[0];
    assert.equal(chain.versionCount, 2);
    assert.equal(chain.latestDocId, 'doc-v2');
    assert.equal(chain.versionById['doc-v2'].isLatest, true);
    assert.equal(chain.versionById['doc-v1'].isLatest, false);
    assert.equal(chain.versionById['doc-v2'].chainLabel, 'v1 → v2');
  });
});
