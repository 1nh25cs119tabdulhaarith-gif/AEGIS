import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildComplianceKnowledgeGraph,
  computePredictiveRiskForecast,
} from '../src/lib/intelligenceGraph.ts';
import type {
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  VeritasCase,
} from '../src/types/aegis.ts';

const org: Organisation = {
  id: 'org-1',
  ownerId: 'u1',
  name: 'Northwind Foods Pvt Ltd',
  jurisdiction: 'India',
  industry: 'Food Manufacturing',
  state: 'Karnataka',
};

const realCase: VeritasCase = {
  id: 'case-1',
  ownerId: 'u1',
  orgId: 'org-1',
  caseNumber: 'VER-2026-001',
  title: 'GST Location Conflict',
  category: 'location_mismatch',
  dataOrigin: 'real',
  severity: 'high',
  status: 'Pending',
  entityName: 'Northwind Foods Pvt Ltd',
  claimField: 'Registered State',
  claimValue: 'Karnataka',
  claimSource: 'GST Profile',
  claimExcerpt: 'Karnataka',
  evidenceField: 'State',
  evidenceValue: 'Maharashtra',
  evidenceSource: 'Lease Deed',
  evidenceExcerpt: 'Maharashtra',
  neutralFinding: 'Mismatch found.',
  uploadDate: '2026-01-01',
  expiryDate: '2026-12-20',
  referenceDate: '2026-12-30',
  validityStatus: 'expired',
  daysDelta: -10,
  documentName: 'lease.pdf',
  documentVersion: 1,
  supportingDocsCount: 1,
  resolutionCount: 0,
  isApproved: false,
  approvedByUid: '',
  approvedByName: '',
};

const demoCase: VeritasCase = {
  ...realCase,
  id: 'case-demo',
  caseNumber: 'DEMO-001',
  dataOrigin: 'demo',
};

const docsByCase: Record<string, CaseDocument[]> = {
  'case-1': [
    {
      id: 'doc-1',
      caseId: 'case-1',
      ownerId: 'u1',
      fileName: 'fssai_license.pdf',
      mimeType: 'application/pdf',
      fileSize: 1024,
      docRole: 'primary_evidence',
      version: 1,
      uploadDate: '2026-01-01',
      expiryDate: '2027-01-20',
      extractedLocation: 'Karnataka',
      extractedExcerpt: 'Valid',
      extractionMethod: 'deterministic_parser',
      sha256: 'abc',
    },
  ],
};

const policies: RegulusPolicy[] = [
  {
    id: 'pol-1',
    ownerId: 'u1',
    code: 'KA-SHOPS-ACT',
    title: 'Karnataka Shops & Establishments',
    jurisdiction: 'India',
    state: 'Karnataka',
    category: 'Labour',
    status: 'Attention Needed',
    nextReviewDate: '2027-01-15',
    summary: 'Renewal due.',
    dataOrigin: 'real',
  },
];

const deadlines: ComplianceDeadline[] = [
  {
    id: 'dl-1',
    ownerId: 'u1',
    title: 'GSTR-3B Monthly Filing',
    authority: 'CBIC',
    jurisdiction: 'Karnataka',
    dueDate: '2026-12-25',
    deadlineType: 'verified',
    status: 'open',
    notes: '',
    dataOrigin: 'real',
  },
  {
    id: 'dl-2',
    ownerId: 'u1',
    title: 'Quarterly PF Review',
    authority: 'EPFO',
    jurisdiction: 'Karnataka',
    dueDate: '2027-02-15',
    deadlineType: 'target',
    status: 'open',
    notes: '',
    dataOrigin: 'real',
  },
];

const updates: RegulatoryChangeRecord[] = [
  {
    id: 'upd-1',
    ownerId: 'u1',
    title: 'FSSAI Labeling Amendment',
    authority: 'FSSAI',
    jurisdiction: 'India',
    country: 'India',
    state: 'Karnataka',
    industry: 'Food Manufacturing',
    changeType: 'amendment',
    publicationDate: '2026-12-10',
    summary: 'Updated nutrition label rules.',
    explanation: 'Applies to packaged goods.',
    supportingEvidence: [],
    sourceUrl: 'https://fssai.gov.in',
    affectedIndustries: ['Food Manufacturing'],
    affectedOrgIds: ['org-1'],
    confidence: 'high',
    humanVerificationStatus: 'pending_human_review',
    retrievedAt: '2026-12-30T00:00:00.000Z',
    dataOrigin: 'real',
  },
];

describe('intelligenceGraph', () => {
  it('builds real-only knowledge graph edges across modules and excludes demo records', () => {
    const graph = buildComplianceKnowledgeGraph({
      organisations: [org],
      cases: [realCase, demoCase],
      documentsByCase: docsByCase,
      policies,
      deadlines,
      regulatoryUpdates: updates,
      realOnly: true,
    });

    assert.equal(graph.demoNodeCount, 0);
    assert.ok(graph.nodes.some((n) => n.id === 'org:org-1'));
    assert.ok(graph.nodes.some((n) => n.id === 'case:case-1'));
    assert.ok(!graph.nodes.some((n) => n.id === 'case:case-demo'));
    assert.ok(graph.nodes.some((n) => n.id === 'doc:doc-1'));
    assert.ok(graph.nodes.some((n) => n.id === 'policy:pol-1'));
    assert.ok(graph.nodes.some((n) => n.id === 'deadline:dl-1'));
    assert.ok(graph.nodes.some((n) => n.id === 'update:upd-1'));
    assert.ok(graph.edges.some((e) => e.kind === 'has_case'));
    assert.ok(graph.edges.some((e) => e.kind === 'has_evidence'));
    assert.ok(graph.edges.some((e) => e.kind === 'impacts_org'));
  });

  it('computes deterministic 30 / 60 / 90-day risk forecast buckets from UTC dates', () => {
    const forecast = computePredictiveRiskForecast({
      cases: [realCase, demoCase],
      policies,
      documentsByCase: docsByCase,
      deadlines,
      realOnly: true,
      referenceDateUtc: '2026-12-30',
    });

    assert.equal(forecast.currentOverdueCount, 1); // dl-1 due 2026-12-25
    assert.equal(forecast.upcoming90DayCount, 3); // pol-1 (Jan 15), doc-1 (Jan 20), dl-2 (Feb 15)
    assert.equal(forecast.buckets.length, 3);
    assert.equal(forecast.buckets[0].horizonDays, 30);
    assert.equal(forecast.buckets[0].projectedTriggerCount, 3); // overdue + Jan 15 + Jan 20
    assert.equal(forecast.buckets[1].projectedTriggerCount, 4); // + Feb 15
    assert.equal(forecast.buckets[2].projectedTriggerCount, 4);
    assert.ok(forecast.buckets[0].estimatedScorePenalty === 5 + 3 + 8);
  });
});
