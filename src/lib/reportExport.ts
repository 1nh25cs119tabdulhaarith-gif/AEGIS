import { buildContradictionAssessment, formatUtcDateDisplay } from './veritasEngine';
import { buildIcsCalendar } from './complianceEngine';
import { formatTimestamp } from './veritasStore';
import type {
  AtlasComparisonResult,
  AuditLog,
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  RegulusPolicy,
  ResearchRecord,
  ResolutionRecord,
  VeritasCase,
} from '../types/aegis';

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportVeritasCaseReport(
  format: 'md' | 'json',
  caseItem: VeritasCase,
  documents: CaseDocument[],
  resolutions: ResolutionRecord[],
  auditLogs: AuditLog[]
): void {
  const generatedAt = new Date().toISOString();
  const assessment = buildContradictionAssessment(caseItem, documents);

  if (format === 'json') {
    const payload = {
      reportType: 'AEGIS_OneVoice_VERITAS_Case_Report',
      generatedAtUtc: generatedAt,
      disclaimer:
        'Verified facts, user-submitted explanations, and AI-assisted interpretations are separated below. Contradictions do not assert fraud or legal authenticity.',
      caseOrigin: caseItem.dataOrigin,
      caseNumber: caseItem.caseNumber,
      title: caseItem.title,
      entityName: caseItem.entityName,
      assessment,
      documents: documents.map((d) => ({
        fileName: d.fileName,
        version: d.version,
        role: d.docRole,
        uploadDate: d.uploadDate,
        expiryDate: d.expiryDate,
        extractionMethod: d.extractionMethod,
        sha256: d.sha256,
        extractedExcerpt: d.extractedExcerpt,
      })),
      resolutions: resolutions.map((r) => ({
        submitterName: r.submitterName,
        actionTaken: r.actionTaken,
        explanation: r.explanation,
        supportingDocSummary: r.supportingDocSummary,
        decision: r.decision,
        reviewerName: r.reviewerName,
        reviewNotes: r.reviewNotes,
        createdAt: formatTimestamp(r.createdAt),
      })),
      auditHistory: auditLogs.map((a) => ({
        timestamp: formatTimestamp(a.createdAt),
        actorName: a.actorName,
        actorRole: a.actorRole,
        action: a.action,
        previousStatus: a.previousStatus,
        newStatus: a.newStatus,
        details: a.details,
      })),
    };
    triggerDownload(
      `${caseItem.caseNumber}-report.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    return;
  }

  const lines = [
    `# VERITAS Contradiction & Evidence Report — ${caseItem.caseNumber}`,
    ``,
    `- **Generated (UTC):** ${generatedAt}`,
    `- **Data Origin:** ${caseItem.dataOrigin === 'demo' ? 'Fictional Demo Record' : 'Persisted Real Record'}`,
    `- **Entity:** ${caseItem.entityName}`,
    `- **Status:** ${caseItem.status}`,
    `- **Severity:** ${caseItem.severity}`,
    `- **Confidence Level:** ${assessment.confidence}`,
    ``,
    `> **Important Notice:** This report distinguishes extracted source records from user-provided explanations and AI-assisted interpretations. It never declares a document genuine or a person dishonest based solely on a detected contradiction.`,
    ``,
    `## 1. Contradiction Brief`,
    `- **Claim:** ${assessment.claim}`,
    `- **Supporting Evidence:** ${assessment.supportingEvidence}`,
    `- **Contradictory Evidence:** ${assessment.contradictoryEvidence}`,
    `- **Source Document:** ${assessment.sourceDocument}`,
    `- **Relevant Dates:** ${assessment.relevantDate}`,
    `- **Neutral Explanation:** ${assessment.explanation}`,
    `- **Uncertainty Note:** ${assessment.uncertaintyNote}`,
    `- **Recommended Next Action:** ${assessment.recommendedAction}`,
    ``,
    `## 2. Missing Evidence`,
    ...(assessment.missingEvidence.length > 0
      ? assessment.missingEvidence.map((m) => `- ${m}`)
      : ['- None flagged.']),
    ``,
    `## 3. Document Version Traceability`,
    ...documents.map(
      (d) =>
        `- **${d.fileName}** (v${d.version}, ${d.docRole}) — Upload: ${formatUtcDateDisplay(d.uploadDate)}, Expiry: ${d.expiryDate ? formatUtcDateDisplay(d.expiryDate) : 'Missing'}, Extraction: \`${d.extractionMethod}\`, SHA-256: \`${d.sha256}\``
    ),
    ``,
    `## 4. Resolution History`,
    ...(resolutions.length > 0
      ? resolutions.map(
          (r) =>
            `- **${r.submitterName}** (${r.decision}) — ${r.actionTaken.replace(/_/g, ' ')} | Evidence: ${r.supportingDocSummary}\n  - Explanation: ${r.explanation}${r.reviewerName ? `\n  - Review by ${r.reviewerName}: ${r.reviewNotes || 'No remarks.'}` : ''}`
        )
      : ['- No resolutions recorded yet.']),
    ``,
    `## 5. Immutable Audit History`,
    ...auditLogs.map(
      (a) =>
        `- \`${formatTimestamp(a.createdAt)}\` **${a.actorName}** (${a.actorRole}) · ${a.action} · ${a.previousStatus || '(init)'} → ${a.newStatus}: ${a.details}`
    ),
  ];

  triggerDownload(
    `${caseItem.caseNumber}-report.md`,
    lines.join('\n'),
    'text/markdown;charset=utf-8'
  );
}

export function exportRegulusReport(
  policies: RegulusPolicy[],
  researchRecords: ResearchRecord[]
): void {
  const generatedAt = new Date().toISOString();
  const lines = [
    `# REGULUS Regulatory Intelligence Report`,
    ``,
    `- **Generated (UTC):** ${generatedAt}`,
    `- **Policies Included:** ${policies.length}`,
    `- **Saved Research Snapshots:** ${researchRecords.length}`,
    ``,
    `> **Disclaimer:** This report summarizes internal controls and AI-assisted research grounded in retrieved public sources. It is not legal advice and never guarantees compliance or official approval.`,
    ``,
    `## Policy Register`,
    ...policies.map(
      (p) =>
        `- **${p.code}** — ${p.title} (${p.jurisdiction}) | Status: ${p.status} | Type: ${p.requirementType || 'mandatory'} | Next Review: ${formatUtcDateDisplay(p.nextReviewDate)} | Origin: ${p.dataOrigin}${p.sourceUrl ? ` | Source: ${p.sourceUrl}` : ''}\n  - ${p.summary}`
    ),
    ``,
    `## Grounded Regulatory Research Snapshots`,
    ...(researchRecords.length > 0
      ? researchRecords.flatMap((r) => [
          `### ${r.query}`,
          `- Scope: ${[r.country, r.state, r.industry].filter(Boolean).join(' / ') || 'General'} | Retrieved: ${r.retrievedAt}`,
          ``,
          r.summaryMarkdown,
          ``,
          `Sources:`,
          ...(r.citationUrls.length > 0
            ? r.citationUrls.map((u) => `- ${u}`)
            : ['- No external URL citations returned.']),
          ``,
        ])
      : ['- No saved research snapshots yet.']),
  ];

  triggerDownload(
    `aegis-regulus-report-${generatedAt.slice(0, 10)}.md`,
    lines.join('\n'),
    'text/markdown;charset=utf-8'
  );
}

export function exportDeadlinesIcs(deadlines: ComplianceDeadline[]): void {
  const ics = buildIcsCalendar(deadlines);
  const stamp = new Date().toISOString().slice(0, 10);
  triggerDownload(
    `aegis-chronos-deadlines-${stamp}.ics`,
    ics,
    'text/calendar;charset=utf-8'
  );
}

export function exportAtlasComparisonReport(result: AtlasComparisonResult): void {
  const lines = [
    `# ATLAS Regulatory Comparison: ${result.primaryState} vs ${result.targetState}`,
    ``,
    `- **Industry:** ${result.industry}`,
    `- **Business Activity:** ${result.businessActivity || 'Not specified'}`,
    `- **Retrieved (UTC):** ${result.retrievedAt}`,
    ``,
    `> ${result.disclaimer}`,
    ``,
    result.summaryMarkdown,
    ``,
    `## Retrieved Source References`,
    ...(result.citations.length > 0
      ? result.citations.map((c) => `- [${c.title || c.url}](${c.url})`)
      : ['- No external citations returned. Verify on official state portals.']),
  ];
  const slug = `${result.primaryState}-${result.targetState}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  triggerDownload(
    `aegis-atlas-${slug}-${result.retrievedAt.slice(0, 10)}.md`,
    lines.join('\n'),
    'text/markdown;charset=utf-8'
  );
}

/**
 * Exports strictly REAL persisted workspace records as JSON.
 * Fictional demo records are explicitly filtered out and counted in metadata
 * so they never contaminate real compliance exports or audits.
 */
export function exportRealWorkspaceJson(params: {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  researchRecords: ResearchRecord[];
  documentsByCase: Record<string, CaseDocument[]>;
  deadlines: ComplianceDeadline[];
  organisations: Organisation[];
}): { realCasesCount: number; excludedDemoCasesCount: number } {
  const realCases = params.cases.filter((c) => c.dataOrigin === 'real');
  const demoCasesCount = params.cases.length - realCases.length;
  const realCaseIds = new Set(realCases.map((c) => c.id));

  const realPolicies = params.policies.filter((p) => p.dataOrigin === 'real');
  const demoPoliciesCount = params.policies.length - realPolicies.length;

  const realDeadlines = params.deadlines.filter((d) => d.dataOrigin === 'real');
  const demoDeadlinesCount = params.deadlines.length - realDeadlines.length;

  const realDocuments = Object.entries(params.documentsByCase)
    .filter(([caseId]) => realCaseIds.has(caseId))
    .flatMap(([, docs]) => docs);

  const generatedAtUtc = new Date().toISOString();
  const payload = {
    exportType: 'AEGIS_OneVoice_Real_Workspace_Export',
    generatedAtUtc,
    dataOriginPolicy: 'real_only_demo_excluded',
    excludedDemoCounts: {
      cases: demoCasesCount,
      policies: demoPoliciesCount,
      deadlines: demoDeadlinesCount,
    },
    summary: {
      organisations: params.organisations.length,
      veritasCases: realCases.length,
      vaultDocuments: realDocuments.length,
      regulusPolicies: realPolicies.length,
      researchSnapshots: params.researchRecords.length,
      complianceDeadlines: realDeadlines.length,
    },
    organisations: params.organisations.map((o) => ({
      id: o.id,
      name: o.name,
      jurisdiction: o.jurisdiction,
      state: o.state || '',
      industry: o.industry,
      entityType: o.entityType || '',
      annualTurnoverInr: o.annualTurnoverInr ?? null,
      employeeCount: o.employeeCount ?? null,
    })),
    veritasCases: realCases.map((c) => ({
      id: c.id,
      caseNumber: c.caseNumber,
      title: c.title,
      category: c.category,
      severity: c.severity,
      status: c.status,
      entityName: c.entityName,
      claimField: c.claimField,
      claimValue: c.claimValue,
      claimSource: c.claimSource,
      evidenceField: c.evidenceField,
      evidenceValue: c.evidenceValue,
      evidenceSource: c.evidenceSource,
      neutralFinding: c.neutralFinding,
      uploadDate: c.uploadDate,
      expiryDate: c.expiryDate,
      validityStatus: c.validityStatus,
      daysDelta: c.daysDelta,
      isApproved: c.isApproved,
      approvedByName: c.approvedByName,
      updatedAt: formatTimestamp(c.updatedAt),
    })),
    vaultDocuments: realDocuments.map((d) => ({
      id: d.id,
      caseId: d.caseId,
      fileName: d.fileName,
      docRole: d.docRole,
      version: d.version,
      uploadDate: d.uploadDate,
      expiryDate: d.expiryDate,
      extractionMethod: d.extractionMethod,
      sha256: d.sha256,
    })),
    regulusPolicies: realPolicies.map((p) => ({
      id: p.id,
      code: p.code,
      title: p.title,
      jurisdiction: p.jurisdiction,
      status: p.status,
      nextReviewDate: p.nextReviewDate,
      sourceUrl: p.sourceUrl || '',
      summary: p.summary,
    })),
    researchSnapshots: params.researchRecords.map((r) => ({
      id: r.id,
      query: r.query,
      country: r.country,
      state: r.state,
      industry: r.industry,
      retrievedAt: r.retrievedAt,
      citationUrls: r.citationUrls,
      summaryMarkdown: r.summaryMarkdown,
    })),
    complianceDeadlines: realDeadlines.map((d) => ({
      id: d.id,
      title: d.title,
      authority: d.authority,
      jurisdiction: d.jurisdiction,
      dueDate: d.dueDate,
      deadlineType: d.deadlineType,
      status: d.status,
      notes: d.notes,
      sourceUrl: d.sourceUrl || '',
    })),
  };

  triggerDownload(
    `aegis-onevoice-real-workspace-${generatedAtUtc.slice(0, 10)}.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );

  return {
    realCasesCount: realCases.length,
    excludedDemoCasesCount: demoCasesCount,
  };
}
