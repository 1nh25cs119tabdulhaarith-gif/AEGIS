import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContradictionAssessment,
  canTransitionVeritasStatus,
  compareLocations,
  detectDuplicateDocument,
  evaluateDocumentExpiry,
  filterVeritasCases,
  isPolicyPotentiallyOutdated,
} from '../src/lib/veritasEngine.ts';
import {
  FIELD_LIMITS,
  type AuditLog,
  type CaseDocument,
  type ResolutionAction,
  type ResolutionRecord,
  type VeritasCase,
  type VeritasStatus,
} from '../src/types/aegis.ts';

/**
 * In-memory workflow harness mirroring the exact state-transition, evidence,
 * document-versioning, and append-only audit invariants enforced in veritasStore.ts
 * and firestore.rules.
 */
class VeritasWorkflowHarness {
  caseData: VeritasCase;
  documents: CaseDocument[] = [];
  resolutions: ResolutionRecord[] = [];
  auditLogs: AuditLog[] = [];

  constructor(initial: VeritasCase, initialDoc: CaseDocument) {
    this.caseData = { ...initial };
    this.documents.push({ ...initialDoc });
    this.auditLogs.push({
      id: 'audit-1',
      caseId: initial.id,
      ownerId: initial.ownerId,
      actorName: 'VERITAS Engine',
      actorRole: 'system',
      action: 'case_created',
      previousStatus: '',
      newStatus: initial.status,
      details: initial.neutralFinding,
      createdAt: '2026-12-24T04:00:00.000Z',
    });
  }

  submitResolution(params: {
    actorUid: string;
    actorName: string;
    actionTaken: ResolutionAction;
    explanation: string;
    supportingDoc: Omit<CaseDocument, 'id' | 'caseId' | 'ownerId' | 'version' | 'docRole' | 'createdAt'> | null;
  }): void {
    const trimmed = params.explanation.trim();
    if (trimmed.length < FIELD_LIMITS.explanationMin) {
      throw new Error(`Explanation must be at least ${FIELD_LIMITS.explanationMin} characters.`);
    }
    if (!params.supportingDoc) {
      throw new Error('At least one supporting document is required.');
    }

    const nextCandidate = {
      status: this.caseData.status,
      supportingDocsCount: this.caseData.supportingDocsCount + 1,
      resolutionCount: this.caseData.resolutionCount + 1,
      isApproved: false,
    };

    const gate = canTransitionVeritasStatus({
      caseData: nextCandidate,
      targetStatus: 'Under Review',
      hasReviewerApproval: false,
    });
    if (!gate.allowed) throw new Error(gate.reason);

    const prevStatus = this.caseData.status;
    const nextVersion = this.caseData.documentVersion + 1;
    const docId = `doc-${this.documents.length + 1}`;

    this.documents.push({
      ...params.supportingDoc,
      id: docId,
      caseId: this.caseData.id,
      ownerId: params.actorUid,
      docRole: 'supporting_resolution',
      version: nextVersion,
      createdAt: '2026-12-24T05:00:00.000Z',
    });

    this.resolutions.push({
      id: `res-${this.resolutions.length + 1}`,
      caseId: this.caseData.id,
      ownerId: params.actorUid,
      submitterName: params.actorName,
      actionTaken: params.actionTaken,
      explanation: trimmed,
      supportingDocIds: [docId],
      supportingDocSummary: params.supportingDoc.fileName,
      decision: 'submitted',
      reviewerUid: '',
      reviewerName: '',
      reviewNotes: '',
      createdAt: '2026-12-24T05:00:00.000Z',
      updatedAt: '2026-12-24T05:00:00.000Z',
    });

    this.caseData = {
      ...this.caseData,
      status: 'Under Review',
      supportingDocsCount: nextCandidate.supportingDocsCount,
      resolutionCount: nextCandidate.resolutionCount,
      isApproved: false,
      approvedByUid: '',
      approvedByName: '',
    };

    this.auditLogs.push({
      id: `audit-${this.auditLogs.length + 1}`,
      caseId: this.caseData.id,
      ownerId: params.actorUid,
      actorName: params.actorName,
      actorRole: 'analyst',
      action: 'resolution_submitted',
      previousStatus: prevStatus,
      newStatus: 'Under Review',
      details: `Submitted resolution with ${params.supportingDoc.fileName}.`,
      createdAt: '2026-12-24T05:00:00.000Z',
    });
  }

  replaceDocument(params: {
    actorUid: string;
    actorName: string;
    fileName: string;
    uploadDate: string;
    expiryDate: string;
    extractedLocation: string;
    extractedExcerpt: string;
  }): void {
    if (this.caseData.status === 'Resolved') {
      throw new Error('Cannot replace documents on a Resolved and locked case.');
    }

    const nextVersion = this.caseData.documentVersion + 1;
    const expiryEval = evaluateDocumentExpiry({
      uploadDate: params.uploadDate,
      expiryDate: params.expiryDate,
      referenceDate: this.caseData.referenceDate,
      requiresExpiry: this.caseData.category === 'expired_document',
    });

    const locEval = compareLocations({
      profileLocation: this.caseData.claimValue,
      documentLocation: params.extractedLocation || this.caseData.evidenceValue,
      profileSource: this.caseData.claimSource,
      documentSource: `${params.fileName} (v${nextVersion})`,
    });

    const prevStatus = this.caseData.status;
    const nextStatus: VeritasStatus =
      prevStatus === 'Rejected' ||
      prevStatus === 'Under Review' ||
      prevStatus === 'Needs More Evidence'
        ? 'Pending'
        : prevStatus;

    if (prevStatus === 'Under Review') {
      const activeRes = [...this.resolutions].reverse().find((r) => r.decision === 'submitted');
      if (activeRes) {
        activeRes.decision = 'superseded';
        activeRes.reviewNotes = `Superseded by replacement document ${params.fileName} (v${nextVersion}).`;
      }
    }

    this.documents.push({
      id: `doc-${this.documents.length + 1}`,
      caseId: this.caseData.id,
      ownerId: params.actorUid,
      fileName: params.fileName,
      mimeType: 'application/pdf',
      fileSize: 120000,
      docRole: 'replacement',
      version: nextVersion,
      uploadDate: expiryEval.uploadIso,
      expiryDate: expiryEval.expiryIso,
      extractedLocation: params.extractedLocation,
      extractedExcerpt: params.extractedExcerpt,
      extractionMethod: 'deterministic_parser',
      sha256: `sha256-replacement-v${nextVersion}`,
      createdAt: '2026-12-24T06:00:00.000Z',
    });

    this.caseData = {
      ...this.caseData,
      documentName: params.fileName,
      documentVersion: nextVersion,
      uploadDate: expiryEval.uploadIso,
      expiryDate: expiryEval.expiryIso,
      validityStatus: expiryEval.validityStatus,
      daysDelta: expiryEval.daysDelta,
      supportingDocsCount: this.caseData.supportingDocsCount + 1,
      status: nextStatus,
      isApproved: false,
      neutralFinding:
        this.caseData.category === 'location_mismatch' ? locEval.neutralFinding : expiryEval.summary,
    };

    this.auditLogs.push({
      id: `audit-${this.auditLogs.length + 1}`,
      caseId: this.caseData.id,
      ownerId: params.actorUid,
      actorName: params.actorName,
      actorRole: 'analyst',
      action: 'document_replaced',
      previousStatus: prevStatus,
      newStatus: nextStatus,
      details: `Replaced document with ${params.fileName} (v${nextVersion}). Validity: ${expiryEval.validityStatus}.`,
      createdAt: '2026-12-24T06:00:00.000Z',
    });
  }

  review(params: {
    reviewerUid: string;
    reviewerName: string;
    isAdminReviewer: boolean;
    decision: 'approved' | 'rejected' | 'needs_more_evidence';
    reviewNotes: string;
  }): void {
    const targetStatus: VeritasStatus =
      params.decision === 'approved'
        ? 'Resolved'
        : params.decision === 'needs_more_evidence'
          ? 'Needs More Evidence'
          : 'Rejected';
    const gate = canTransitionVeritasStatus({
      caseData: this.caseData,
      targetStatus,
      hasReviewerApproval: params.isAdminReviewer,
      reviewNotes: params.reviewNotes,
    });
    if (!gate.allowed) throw new Error(gate.reason);

    const latestRes = [...this.resolutions].reverse().find((r) => r.decision === 'submitted');
    if (!latestRes) throw new Error('No submitted resolution awaiting review.');

    const prevStatus = this.caseData.status;
    latestRes.decision = params.decision;
    latestRes.reviewerUid = params.reviewerUid;
    latestRes.reviewerName = params.reviewerName;
    latestRes.reviewNotes = params.reviewNotes;

    this.caseData = {
      ...this.caseData,
      status: targetStatus,
      isApproved: params.decision === 'approved',
      approvedByUid: params.decision === 'approved' ? params.reviewerUid : '',
      approvedByName: params.decision === 'approved' ? params.reviewerName : '',
    };

    const action =
      params.decision === 'approved'
        ? 'resolution_approved'
        : params.decision === 'needs_more_evidence'
          ? 'more_evidence_requested'
          : 'resolution_rejected';

    this.auditLogs.push({
      id: `audit-${this.auditLogs.length + 1}`,
      caseId: this.caseData.id,
      ownerId: params.reviewerUid,
      actorName: params.reviewerName,
      actorRole: 'admin',
      action,
      previousStatus: prevStatus,
      newStatus: targetStatus,
      details: `${params.decision} resolution. ${params.reviewNotes}`,
      createdAt: '2026-12-24T07:00:00.000Z',
    });
  }
}

function makeCaseA(): { caseItem: VeritasCase; doc: CaseDocument } {
  const loc = compareLocations({
    profileLocation: 'Karnataka',
    documentLocation: 'Maharashtra',
    profileSource: 'Business Profile',
    documentSource: 'lease_mumbai_2025.pdf',
  });
  return {
    caseItem: {
      id: 'case-a-e2e',
      ownerId: 'analyst-1',
      caseNumber: 'VRT-2026-101',
      title: 'Business Location Mismatch',
      category: 'location_mismatch',
      dataOrigin: 'real',
      severity: 'high',
      status: 'Pending',
      entityName: 'Horizon Meridian Logistics Pvt Ltd',
      claimField: 'Registered State',
      claimValue: 'Karnataka',
      claimSource: 'Business Profile',
      claimExcerpt: 'Indiranagar, Bengaluru, Karnataka',
      evidenceField: 'Lease Premises State',
      evidenceValue: 'Maharashtra',
      evidenceSource: 'lease_mumbai_2025.pdf',
      evidenceExcerpt: 'Lower Parel, Mumbai, Maharashtra',
      neutralFinding: loc.neutralFinding,
      uploadDate: '2026-12-24',
      expiryDate: '2028-06-30',
      referenceDate: '2026-12-24',
      validityStatus: 'valid',
      daysDelta: 554,
      documentName: 'lease_mumbai_2025.pdf',
      documentVersion: 1,
      supportingDocsCount: 0,
      resolutionCount: 0,
      isApproved: false,
      approvedByUid: '',
      approvedByName: '',
    },
    doc: {
      id: 'doc-1',
      caseId: 'case-a-e2e',
      ownerId: 'analyst-1',
      fileName: 'lease_mumbai_2025.pdf',
      mimeType: 'application/pdf',
      fileSize: 204800,
      docRole: 'primary_evidence',
      version: 1,
      uploadDate: '2026-12-24',
      expiryDate: '2028-06-30',
      extractedLocation: 'Maharashtra',
      extractedExcerpt: 'Lower Parel, Mumbai, Maharashtra',
      extractionMethod: 'deterministic_parser',
      sha256: 'sha256-initial-a',
    },
  };
}

function makeCaseB(): { caseItem: VeritasCase; doc: CaseDocument } {
  const exp = evaluateDocumentExpiry({
    uploadDate: '2026-12-24',
    expiryDate: '2025-11-30',
    referenceDate: '2026-12-24',
  });
  return {
    caseItem: {
      id: 'case-b-e2e',
      ownerId: 'analyst-1',
      caseNumber: 'VRT-2026-102',
      title: 'Expired Operating License',
      category: 'expired_document',
      dataOrigin: 'real',
      severity: 'high',
      status: 'Pending',
      entityName: 'Deccan Precision Components LLP',
      claimField: 'Validity Requirement',
      claimValue: 'Active license on 24 Dec 2026',
      claimSource: 'Onboarding Policy',
      claimExcerpt: 'License must not be expired.',
      evidenceField: 'Expiry Date',
      evidenceValue: '2025-11-30',
      evidenceSource: 'trade_license_2025.pdf',
      evidenceExcerpt: 'Valid Through: 30 November 2025',
      neutralFinding: exp.summary,
      uploadDate: exp.uploadIso,
      expiryDate: exp.expiryIso,
      referenceDate: exp.referenceIso,
      validityStatus: exp.validityStatus,
      daysDelta: exp.daysDelta,
      documentName: 'trade_license_2025.pdf',
      documentVersion: 1,
      supportingDocsCount: 0,
      resolutionCount: 0,
      isApproved: false,
      approvedByUid: '',
      approvedByName: '',
    },
    doc: {
      id: 'doc-1',
      caseId: 'case-b-e2e',
      ownerId: 'analyst-1',
      fileName: 'trade_license_2025.pdf',
      mimeType: 'application/pdf',
      fileSize: 150000,
      docRole: 'primary_evidence',
      version: 1,
      uploadDate: '2026-12-24',
      expiryDate: '2025-11-30',
      extractedLocation: 'Karnataka',
      extractedExcerpt: 'Valid Through: 30 November 2025',
      extractionMethod: 'deterministic_parser',
      sha256: 'sha256-initial-b',
    },
  };
}

describe('VERITAS End-to-End Resolution Workflow & Status Matrix', () => {
  it('completes Case A resolution lifecycle: Pending -> Under Review -> Resolved with strict locking', () => {
    const { caseItem, doc } = makeCaseA();
    const wf = new VeritasWorkflowHarness(caseItem, doc);

    // 1. Direct Pending -> Resolved must fail even for admin
    assert.throws(
      () =>
        wf.review({
          reviewerUid: 'admin-1',
          reviewerName: 'Compliance Admin',
          isAdminReviewer: true,
          decision: 'approved',
          reviewNotes: 'Trying to bypass workflow.',
        }),
      /directly from "Pending" to "Resolved"/i
    );

    // 2. Short explanation must fail
    assert.throws(
      () =>
        wf.submitResolution({
          actorUid: 'analyst-1',
          actorName: 'Analyst A',
          actionTaken: 'submit_addendum',
          explanation: 'Too short',
          supportingDoc: {
            fileName: 'branch_addendum.pdf',
            mimeType: 'application/pdf',
            fileSize: 10000,
            uploadDate: '2026-12-24',
            expiryDate: '2028-06-30',
            extractedLocation: 'Maharashtra',
            extractedExcerpt: 'Branch registration addendum',
            extractionMethod: 'deterministic_parser',
            sha256: 'sha256-addendum-1',
          },
        }),
      /at least 15 characters/i
    );

    // 3. Missing supporting document must fail
    assert.throws(
      () =>
        wf.submitResolution({
          actorUid: 'analyst-1',
          actorName: 'Analyst A',
          actionTaken: 'submit_addendum',
          explanation: 'Attached Maharashtra branch registration addendum covering Mumbai hub.',
          supportingDoc: null,
        }),
      /supporting document is required/i
    );

    // 4. Valid resolution moves Pending -> Under Review
    wf.submitResolution({
      actorUid: 'analyst-1',
      actorName: 'Analyst A',
      actionTaken: 'submit_addendum',
      explanation: 'Attached Maharashtra branch registration addendum covering Mumbai hub.',
      supportingDoc: {
        fileName: 'branch_addendum.pdf',
        mimeType: 'application/pdf',
        fileSize: 45000,
        uploadDate: '2026-12-24',
        expiryDate: '2028-06-30',
        extractedLocation: 'Maharashtra',
        extractedExcerpt: 'Registered branch in Mumbai, Maharashtra.',
        extractionMethod: 'deterministic_parser',
        sha256: 'sha256-addendum-1',
      },
    });
    assert.equal(wf.caseData.status, 'Under Review');
    assert.equal(wf.caseData.isApproved, false);
    assert.equal(wf.caseData.supportingDocsCount, 1);
    assert.equal(wf.caseData.resolutionCount, 1);

    // Duplicate submission while already Under Review must be blocked
    assert.throws(
      () =>
        wf.submitResolution({
          actorUid: 'analyst-1',
          actorName: 'Analyst A',
          actionTaken: 'submit_addendum',
          explanation: 'Duplicate submission while the first resolution is still under review.',
          supportingDoc: {
            fileName: 'duplicate.pdf',
            mimeType: 'application/pdf',
            fileSize: 12000,
            uploadDate: '2026-12-24',
            expiryDate: '2028-06-30',
            extractedLocation: 'Maharashtra',
            extractedExcerpt: 'Duplicate',
            extractionMethod: 'deterministic_parser',
            sha256: 'sha256-dup',
          },
        }),
      /already in "Under Review" status/i
    );

    // 5. Non-admin analyst cannot approve their own resolution
    assert.throws(
      () =>
        wf.review({
          reviewerUid: 'analyst-1',
          reviewerName: 'Analyst A',
          isAdminReviewer: false,
          decision: 'approved',
          reviewNotes: 'Self-approval attempt.',
        }),
      /human reviewer\/admin approval is required/i
    );

    // 6. Authorized reviewer approves -> Resolved & locked
    wf.review({
      reviewerUid: 'admin-1',
      reviewerName: 'Compliance Admin',
      isAdminReviewer: true,
      decision: 'approved',
      reviewNotes: 'Verified branch certificate matches MCA filing.',
    });
    assert.equal(wf.caseData.status, 'Resolved');
    assert.equal(wf.caseData.isApproved, true);
    assert.equal(wf.caseData.approvedByUid, 'admin-1');

    // 7. Terminal state lock prevents post-resolution edits or re-submission
    assert.throws(
      () =>
        wf.replaceDocument({
          actorUid: 'analyst-1',
          actorName: 'Analyst A',
          fileName: 'tampered.pdf',
          uploadDate: '2026-12-24',
          expiryDate: '2029-01-01',
          extractedLocation: 'Karnataka',
          extractedExcerpt: 'Attempted post-lock replacement.',
        }),
      /Resolved and locked/i
    );

    assert.deepEqual(
      wf.auditLogs.map((a) => `${a.previousStatus}->${a.newStatus}`),
      ['->Pending', 'Pending->Under Review', 'Under Review->Resolved']
    );
  });

  it('completes Case B rejection, document replacement recalculation, resubmission, and approval', () => {
    const { caseItem, doc } = makeCaseB();
    const wf = new VeritasWorkflowHarness(caseItem, doc);

    assert.equal(wf.caseData.validityStatus, 'expired');
    assert.equal(wf.caseData.daysDelta, -389);

    // Submit resolution with still-insufficient evidence
    wf.submitResolution({
      actorUid: 'analyst-1',
      actorName: 'Analyst B',
      actionTaken: 'replace_document',
      explanation: 'Attached draft renewal application receipt awaiting municipal stamp.',
      supportingDoc: {
        fileName: 'renewal_receipt_unsigned.pdf',
        mimeType: 'application/pdf',
        fileSize: 22000,
        uploadDate: '2026-12-24',
        expiryDate: '2025-11-30',
        extractedLocation: 'Karnataka',
        extractedExcerpt: 'Draft receipt only.',
        extractionMethod: 'deterministic_parser',
        sha256: 'sha256-receipt-1',
      },
    });
    assert.equal(wf.caseData.status, 'Under Review');

    // Reject without notes must fail
    assert.throws(
      () =>
        wf.review({
          reviewerUid: 'admin-1',
          reviewerName: 'Compliance Admin',
          isAdminReviewer: true,
          decision: 'rejected',
          reviewNotes: ' ',
        }),
      /reviewer notes explaining the rejection reason are required/i
    );

    // Reject with proper notes
    wf.review({
      reviewerUid: 'admin-1',
      reviewerName: 'Compliance Admin',
      isAdminReviewer: true,
      decision: 'rejected',
      reviewNotes: 'Unsigned draft receipt is insufficient; upload issued renewed license.',
    });
    assert.equal(wf.caseData.status, 'Rejected');
    assert.equal(wf.caseData.isApproved, false);

    // Replace primary document with renewed valid license (recalculates UTC validity)
    wf.replaceDocument({
      actorUid: 'analyst-1',
      actorName: 'Analyst B',
      fileName: 'trade_license_renewed_2027.pdf',
      uploadDate: '2026-12-24',
      expiryDate: '2027-12-31',
      extractedLocation: 'Karnataka',
      extractedExcerpt: 'Valid Through: 31 December 2027.',
    });
    assert.equal(wf.caseData.documentVersion, 2);
    assert.equal(wf.caseData.validityStatus, 'valid');
    assert.equal(wf.caseData.daysDelta, 372);
    assert.equal(wf.caseData.status, 'Pending');

    // Resubmit resolution with final issued license
    wf.submitResolution({
      actorUid: 'analyst-1',
      actorName: 'Analyst B',
      actionTaken: 'replace_document',
      explanation: 'Uploaded issued renewed trade license valid through 31 December 2027.',
      supportingDoc: {
        fileName: 'trade_license_renewed_2027_signed.pdf',
        mimeType: 'application/pdf',
        fileSize: 185000,
        uploadDate: '2026-12-24',
        expiryDate: '2027-12-31',
        extractedLocation: 'Karnataka',
        extractedExcerpt: 'Signed license valid until 31 Dec 2027.',
        extractionMethod: 'deterministic_parser',
        sha256: 'sha256-renewed-final',
      },
    });
    assert.equal(wf.caseData.status, 'Under Review');

    // Approve final resolution
    wf.review({
      reviewerUid: 'admin-1',
      reviewerName: 'Compliance Admin',
      isAdminReviewer: true,
      decision: 'approved',
      reviewNotes: 'Renewed license verified valid through 2027-12-31.',
    });
    assert.equal(wf.caseData.status, 'Resolved');
    assert.equal(wf.documents.length, 4);
    assert.equal(wf.resolutions.length, 2);
    assert.equal(wf.resolutions[0].decision, 'rejected');
    assert.equal(wf.resolutions[1].decision, 'approved');
    assert.deepEqual(
      wf.auditLogs.map((a) => a.action),
      [
        'case_created',
        'resolution_submitted',
        'resolution_rejected',
        'document_replaced',
        'resolution_submitted',
        'resolution_approved',
      ]
    );
  });

  it('exhaustively enforces the 5x5 status transition matrix including Needs More Evidence', () => {
    const statuses: VeritasStatus[] = [
      'Pending',
      'Under Review',
      'Needs More Evidence',
      'Resolved',
      'Rejected',
    ];
    const allowedPairs = new Set([
      'Pending->Under Review',
      'Rejected->Under Review',
      'Needs More Evidence->Under Review',
      'Under Review->Resolved',
      'Under Review->Rejected',
      'Under Review->Needs More Evidence',
    ]);

    for (const from of statuses) {
      for (const to of statuses) {
        const res = canTransitionVeritasStatus({
          caseData: {
            status: from,
            supportingDocsCount: 1,
            resolutionCount: 1,
            isApproved: from === 'Resolved',
          },
          targetStatus: to,
          hasReviewerApproval: true,
          reviewNotes: 'Verified sufficient rationale.',
        });
        assert.equal(
          res.allowed,
          allowedPairs.has(`${from}->${to}`),
          `Transition ${from} -> ${to} returned allowed=${res.allowed}`
        );
      }
    }
  });

  it('supersedes an active submitted resolution when primary evidence is replaced mid-review', () => {
    const { caseItem, doc } = makeCaseA();
    const wf = new VeritasWorkflowHarness(caseItem, doc);

    wf.submitResolution({
      actorUid: 'analyst-1',
      actorName: 'Analyst A',
      actionTaken: 'provide_clarification',
      explanation: 'Initial clarification submitted pending updated lease scan.',
      supportingDoc: {
        fileName: 'memo.pdf',
        mimeType: 'application/pdf',
        fileSize: 15000,
        uploadDate: '2026-12-24',
        expiryDate: '2028-06-30',
        extractedLocation: 'Maharashtra',
        extractedExcerpt: 'Clarification memo',
        extractionMethod: 'deterministic_parser',
        sha256: 'sha256-memo-001',
      },
    });
    assert.equal(wf.caseData.status, 'Under Review');

    wf.replaceDocument({
      actorUid: 'analyst-1',
      actorName: 'Analyst A',
      fileName: 'lease_bengaluru_2026.pdf',
      uploadDate: '2026-12-24',
      expiryDate: '2028-12-31',
      extractedLocation: 'Karnataka',
      extractedExcerpt: 'Indiranagar, Bengaluru, Karnataka',
    });

    assert.equal(wf.caseData.status, 'Pending');
    assert.equal(wf.resolutions[0].decision, 'superseded');
    assert.equal(wf.caseData.isApproved, false);
  });

  it('supports Needs More Evidence request and analyst clarification resubmission', () => {
    const { caseItem, doc } = makeCaseA();
    const wf = new VeritasWorkflowHarness(caseItem, doc);

    wf.submitResolution({
      actorUid: 'analyst-1',
      actorName: 'Analyst A',
      actionTaken: 'submit_addendum',
      explanation: 'Uploaded partial branch addendum awaiting notary signature page.',
      supportingDoc: {
        fileName: 'partial_addendum.pdf',
        mimeType: 'application/pdf',
        fileSize: 20000,
        uploadDate: '2026-12-24',
        expiryDate: '2028-06-30',
        extractedLocation: 'Maharashtra',
        extractedExcerpt: 'Partial addendum',
        extractionMethod: 'deterministic_parser',
        sha256: 'sha256-partial-01',
      },
    });

    wf.review({
      reviewerUid: 'admin-1',
      reviewerName: 'Compliance Admin',
      isAdminReviewer: true,
      decision: 'needs_more_evidence',
      reviewNotes: 'Please provide signed notarized page 3 of the addendum.',
    });
    assert.equal(wf.caseData.status, 'Needs More Evidence');

    wf.submitResolution({
      actorUid: 'analyst-1',
      actorName: 'Analyst A',
      actionTaken: 'provide_clarification',
      explanation: 'Attached complete notarized branch addendum including page 3.',
      supportingDoc: {
        fileName: 'complete_addendum.pdf',
        mimeType: 'application/pdf',
        fileSize: 48000,
        uploadDate: '2026-12-24',
        expiryDate: '2028-06-30',
        extractedLocation: 'Maharashtra',
        extractedExcerpt: 'Notarized page 3 included.',
        extractionMethod: 'deterministic_parser',
        sha256: 'sha256-complete-02',
      },
    });
    assert.equal(wf.caseData.status, 'Under Review');
  });

  it('detects duplicate documents, builds 9-point contradiction briefs, and flags outdated policies', () => {
    const { caseItem, doc } = makeCaseA();

    const dup = detectDuplicateDocument('sha256-initial-a', [doc]);
    assert.ok(dup);
    assert.equal(dup?.fileName, 'lease_mumbai_2025.pdf');
    assert.equal(detectDuplicateDocument('sha256-unique-999', [doc]), null);

    const brief = buildContradictionAssessment(caseItem, [doc]);
    assert.match(brief.claim, /Karnataka/);
    assert.match(brief.contradictoryEvidence, /Maharashtra/);
    assert.match(brief.sourceDocument, /lease_mumbai_2025\.pdf/);
    assert.match(brief.relevantDate, /24 Dec 2026/);
    assert.ok(brief.explanation.length > 10);
    assert.ok(brief.uncertaintyNote.length > 10);
    assert.ok(brief.missingEvidence.length >= 1);
    assert.equal(brief.confidence, 'high');
    assert.equal(brief.status, 'Pending');

    assert.equal(isPolicyPotentiallyOutdated('2026-12-01', '2026-12-24'), true);
    assert.equal(isPolicyPotentiallyOutdated('2027-01-15', '2026-12-24'), false);
    assert.equal(isPolicyPotentiallyOutdated('2026-12-24', '2026-12-24'), false);
  });

  it('filters All, status tabs, Real, Demo, search, and empty states accurately without leaking origins', () => {
    const { caseItem: realPending } = makeCaseA();
    const { caseItem: realExpired } = makeCaseB();
    const realResolved: VeritasCase = {
      ...realPending,
      id: 'real-resolved-1',
      caseNumber: 'VRT-2026-103',
      status: 'Resolved',
      dataOrigin: 'real',
    };
    const demoPending: VeritasCase = {
      ...realPending,
      id: 'demo-pending-1',
      caseNumber: 'VRT-2026-001',
      dataOrigin: 'demo',
      status: 'Pending',
    };
    const demoReview: VeritasCase = {
      ...realPending,
      id: 'demo-review-1',
      caseNumber: 'VRT-2026-003',
      dataOrigin: 'demo',
      status: 'Under Review',
    };
    const all = [realPending, realExpired, realResolved, demoPending, demoReview];

    // All + All Sources returns every case
    assert.equal(filterVeritasCases(all, { status: 'All', origin: 'all' }).length, 5);
    // Real only returns real cases
    const realOnly = filterVeritasCases(all, { status: 'All', origin: 'real' });
    assert.equal(realOnly.length, 3);
    assert.ok(realOnly.every((c) => c.dataOrigin === 'real'));
    // Demo only returns demo cases
    const demoOnly = filterVeritasCases(all, { status: 'All', origin: 'demo' });
    assert.equal(demoOnly.length, 2);
    assert.ok(demoOnly.every((c) => c.dataOrigin === 'demo'));
    // Status filters
    assert.equal(filterVeritasCases(all, { status: 'Pending', origin: 'all' }).length, 3);
    assert.equal(filterVeritasCases(all, { status: 'Under Review', origin: 'all' }).length, 1);
    assert.equal(filterVeritasCases(all, { status: 'Resolved', origin: 'all' }).length, 1);
    assert.equal(filterVeritasCases(all, { status: 'Rejected', origin: 'all' }).length, 0);
    // Combined status + origin
    assert.equal(filterVeritasCases(all, { status: 'Pending', origin: 'real' }).length, 2);
    assert.equal(filterVeritasCases(all, { status: 'Under Review', origin: 'demo' }).length, 1);
    assert.equal(filterVeritasCases(all, { status: 'Under Review', origin: 'real' }).length, 0);
    // Search matching and non-matching across ID, entity, state, finding summary, and document name
    assert.equal(
      filterVeritasCases(all, { status: 'All', origin: 'all', search: 'Deccan' }).length,
      1
    );
    assert.equal(
      filterVeritasCases(all, { status: 'All', origin: 'all', search: 'real-resolved-1' }).length,
      1
    );
    assert.equal(
      filterVeritasCases(all, { status: 'All', origin: 'all', search: 'trade_license_2025.pdf' }).length,
      1
    );
    assert.equal(
      filterVeritasCases(all, { status: 'All', origin: 'all', search: 'does not decide which location' }).length,
      4
    );
    assert.equal(
      filterVeritasCases(all, { status: 'All', origin: 'all', search: 'user@example.com' }).length,
      0
    );
    // Genuine empty database
    assert.equal(filterVeritasCases([], { status: 'All', origin: 'all' }).length, 0);
  });
});
