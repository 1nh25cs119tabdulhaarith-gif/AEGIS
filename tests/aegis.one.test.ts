import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAegisOneIntent,
  enforceAegisOneRbac,
  planSpecialistAgents,
  sanitizeAgentReports,
  sanitizeProposedActions,
  sanitizeVerifiedCitations,
} from '../server/aegisOneOrchestrator.ts';
import {
  buildAegisOneContextPacket,
  resolveRoleModuleAccess,
} from '../src/lib/aegisOneContext.ts';
import type { GlobalSearchData } from '../src/lib/globalSearch.ts';

function buildFixtureData(): GlobalSearchData {
  return {
    organisations: [
      {
        id: 'org-1',
        ownerId: 'u1',
        name: 'Kaveri Foods Pvt Ltd',
        jurisdiction: 'India',
        state: 'Karnataka',
        industry: 'Food & Beverage',
      },
    ],
    cases: [
      {
        id: 'case-1',
        ownerId: 'u1',
        orgId: 'org-1',
        caseNumber: 'VRT-2026-001',
        title: 'Registered office mismatch',
        category: 'location_mismatch',
        dataOrigin: 'real',
        severity: 'high',
        status: 'Pending',
        entityName: 'Kaveri Foods Pvt Ltd',
        claimField: 'State',
        claimValue: 'Karnataka',
        claimSource: 'Master Entity Registry',
        claimExcerpt: 'Bengaluru, Karnataka',
        evidenceField: 'Lease State',
        evidenceValue: 'Maharashtra',
        evidenceSource: 'lease_agreement.pdf',
        evidenceExcerpt: 'Pune, Maharashtra',
        neutralFinding: 'Location mismatch between registry and lease.',
        uploadDate: '2026-12-01',
        expiryDate: '',
        referenceDate: '2026-12-28',
        validityStatus: 'not_applicable',
        daysDelta: 0,
        documentName: 'lease_agreement.pdf',
        documentVersion: 1,
        supportingDocsCount: 0,
        resolutionCount: 0,
        isApproved: false,
        approvedByUid: '',
        approvedByName: '',
      },
    ],
    documentsByCase: {
      'case-1': [
        {
          id: 'doc-1',
          caseId: 'case-1',
          ownerId: 'u1',
          fileName: 'lease_agreement.pdf',
          mimeType: 'application/pdf',
          fileSize: 12000,
          docRole: 'primary_evidence',
          version: 1,
          uploadDate: '2026-12-01',
          expiryDate: '',
          extractedLocation: 'Maharashtra',
          extractedExcerpt: 'Premises in Pune, Maharashtra',
          extractionMethod: 'deterministic_parser',
          sha256: 'abc123def4567890',
        },
      ],
    },
    policies: [
      {
        id: 'pol-1',
        ownerId: 'u1',
        code: 'REG-KA-01',
        title: 'Karnataka Shops & Establishments Act',
        jurisdiction: 'Karnataka, India',
        category: 'Labour',
        status: 'Attention Needed',
        nextReviewDate: '2027-01-15',
        summary: 'Maintain active branch registration certificate.',
        sourceUrl: 'https://labour.karnataka.gov.in/',
        dataOrigin: 'real',
      },
    ],
    researchRecords: [],
    regulatoryUpdates: [],
    deadlines: [
      {
        id: 'dl-1',
        ownerId: 'u1',
        title: 'Lease Addendum Filing',
        authority: 'Sub-Registrar Bengaluru',
        jurisdiction: 'Karnataka',
        dueDate: '2026-12-26',
        deadlineType: 'verified',
        status: 'open',
        notes: 'Overdue addendum filing',
        dataOrigin: 'real',
      },
    ],
    risks: [
      {
        id: 'risk-1',
        source: 'VERITAS',
        severity: 'high',
        title: 'Location mismatch unresolved',
        summary: 'High-severity mismatch requires evidence.',
        escalationPath: 'VERITAS -> Human Reviewer',
        linkedCaseId: 'case-1',
        dataOrigin: 'real',
      },
    ],
    systemAuditLogs: [
      {
        id: 'sys-1',
        ownerId: 'u1',
        category: 'approval_decision',
        module: 'VERITAS',
        action: 'restricted_audit_event',
        actorName: 'Admin',
        actorRole: 'super_admin',
        entityRef: 'case-1',
        details: 'CONFIDENTIAL_AUDIT_RECORD',
      },
    ],
  };
}

test('AEGIS ONE RBAC strips restricted audit/case/risk data for employees', () => {
  const access = resolveRoleModuleAccess('employee', false);
  assert.ok(access.restrictedModules.includes('audit'));
  assert.ok(access.restrictedModules.includes('veritas'));
  assert.ok(access.restrictedModules.includes('sentinel'));
  assert.ok(access.authorizedModules.includes('regulus'));

  const packet = buildAegisOneContextPacket({
    question: 'Check audit trail and VERITAS mismatch',
    activeModule: 'overview',
    orgId: 'all',
    userRole: 'employee',
    isPlatformAdmin: false,
    data: buildFixtureData(),
  });

  assert.equal(packet.scopedWorkspaceContext.includes('CONFIDENTIAL_AUDIT_RECORD'), false);
  assert.equal(packet.scopedWorkspaceContext.includes('VRT-2026-001'), false);
  assert.ok(packet.scopedWorkspaceContext.includes('[RESTRICTED by RBAC policy]'));
  assert.ok(packet.verifiedContextUrls.includes('https://labour.karnataka.gov.in/'));
});

test('AEGIS ONE RBAC blocks AI orchestration for read-only auditor role', () => {
  const check = enforceAegisOneRbac({
    rawRole: 'auditor',
    isPlatformAdmin: false,
    restrictedModules: [],
  });
  assert.equal(check.allowed, false);
  assert.match(check.denialReason || '', /read-only/i);

  const adminCheck = enforceAegisOneRbac({
    rawRole: 'auditor',
    isPlatformAdmin: true,
    restrictedModules: [],
  });
  assert.equal(adminCheck.allowed, true);
});

test('AEGIS ONE intent classification and multi-agent planner coordinate correct specialists', () => {
  assert.equal(
    classifyAegisOneIntent('Compare Karnataka and Maharashtra expansion regulations', 'overview'),
    'regulatory_check'
  );
  assert.equal(
    classifyAegisOneIntent('Inspect the expired lease pdf contradiction', 'overview'),
    'document_evidence'
  );

  const plan = planSpecialistAgents({
    question: 'Build a workflow to handle our high-risk audit escalation and lease mismatch',
    activeModule: 'nexus',
    multiAgent: true,
    restrictedModules: ['veritas', 'scribe', 'vault', 'archive'],
  });
  assert.ok(plan.activated.includes('compliance'));
  assert.ok(plan.activated.includes('risk'));
  assert.ok(plan.restricted.includes('document'));
});

test('AEGIS ONE anti-fabrication validator strips unverified URLs while keeping allowlisted URLs', () => {
  const allowlisted = new Set(['https://labour.karnataka.gov.in/']);
  const refs = sanitizeVerifiedCitations({
    rawRefs: [
      { label: 'Karnataka Labour', url: 'https://labour.karnataka.gov.in/', module: 'regulus' },
      { label: 'Fabricated Portal', url: 'https://evil-fake-example.invalid/law', module: 'regulus' },
      { label: 'Javascript Scheme', url: 'javascript:alert(1)', module: 'regulus' },
    ],
    groundedUrls: [],
    allowlistedUrls: allowlisted,
  });

  assert.equal(refs[0].url, 'https://labour.karnataka.gov.in/');
  assert.equal(refs[0].sourceOrigin, 'web_grounded');
  assert.equal(refs.find((r) => r.label === 'Fabricated Portal')?.url, undefined);
  assert.equal(refs.find((r) => r.label === 'Javascript Scheme')?.url, undefined);

  const agents = sanitizeAgentReports({
    rawReports: [
      {
        agentId: 'regulatory',
        summary: 'Checked Karnataka rules.',
        findings: ['Review REG-KA-01'],
        confidence: 'high',
        citations: [
          { label: 'Bad link', url: 'https://fake.invalid/x' },
          { label: 'Real link', url: 'https://labour.karnataka.gov.in/' },
        ],
      },
    ],
    activatedIds: ['regulatory'],
    restrictedIds: [],
    allowlistedUrls: allowlisted,
    hasRetrievedRecords: true,
  });
  assert.equal(agents[0].citations[0].url, undefined);
  assert.equal(agents[0].citations[1].url, 'https://labour.karnataka.gov.in/');
});

test('AEGIS ONE consequential proposed actions always require human approval and start pending', () => {
  const actions = sanitizeProposedActions({
    rawActions: [
      {
        title: 'Create review deadline',
        description: 'Schedule follow-up deadline in CHRONOS.',
        actionType: 'create_deadline',
        targetModule: 'chronos',
        riskLevel: 'low',
        requiresHumanApproval: false, // Must be forced true!
        status: 'executed', // Must be forced pending_approval!
        payload: { deadlineDueDate: '2027-01-20', deadlineAuthority: 'BBMP' },
      },
      {
        title: 'Restricted action',
        description: 'Should be filtered out.',
        actionType: 'navigate_module',
        targetModule: 'audit',
        riskLevel: 'low',
      },
    ],
    traceId: 'aegis1-test-01',
    createdAt: '2026-12-30T00:00:00.000Z',
    restrictedModules: ['audit'],
  });

  assert.equal(actions.length, 1);
  assert.equal(actions[0].requiresHumanApproval, true);
  assert.equal(actions[0].status, 'pending_approval');
  assert.equal(actions[0].payload?.deadlineDueDate, '2027-01-20');
});
