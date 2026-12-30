import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type {
  AuditLog,
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  ReadinessMetrics,
  RegulatoryChangeRecord,
  RegulusAuditLog,
  RegulusPolicy,
  RiskItem,
  SystemAuditEvent,
  VeritasCase,
} from '../types/aegis';
import { formatTimestamp, toEpochMs } from './veritasStore';
import type { ModuleStatusSummary } from './moduleStatus';
import type { AutomationPipelineResult } from './automationEngine';

export interface ReportSectionSelection {
  summary: boolean;
  approvalsAndCases: boolean;
  regulations: boolean;
  risksAndDeadlines: boolean;
  moduleMatrix: boolean;
  evidenceAndAudit: boolean;
}

export const DEFAULT_REPORT_SECTIONS: ReportSectionSelection = {
  summary: true,
  approvalsAndCases: true,
  regulations: true,
  risksAndDeadlines: true,
  moduleMatrix: true,
  evidenceAndAudit: true,
};

export interface ComprehensiveReportData {
  orgScopeLabel: string;
  includeDemo: boolean;
  generatedBy: string;
  readiness: ReadinessMetrics;
  organisations: Organisation[];
  cases: VeritasCase[];
  documentsByCase: Record<string, CaseDocument[]>;
  auditsByCase: Record<string, AuditLog[]>;
  policies: RegulusPolicy[];
  regulusAuditLogs: RegulusAuditLog[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  deadlines: ComplianceDeadline[];
  risks: RiskItem[];
  systemAuditLogs: SystemAuditEvent[];
  moduleStatuses?: ModuleStatusSummary[];
  automationPipelines?: AutomationPipelineResult[];
  sections?: Partial<ReportSectionSelection>;
}

function filterOrigin<T extends { dataOrigin?: 'real' | 'demo' }>(
  items: T[],
  includeDemo: boolean
): T[] {
  return includeDemo ? items : items.filter((i) => i.dataOrigin !== 'demo');
}

function safeStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val);
}

export function exportComprehensivePdfReport(data: ComprehensiveReportData): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const generatedUtc = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const cases = filterOrigin(data.cases, data.includeDemo);
  const policies = filterOrigin(data.policies, data.includeDemo);
  const deadlines = filterOrigin(data.deadlines, data.includeDemo);
  const updates = filterOrigin(data.regulatoryUpdates, data.includeDemo);
  const risks = filterOrigin(data.risks, data.includeDemo);

  const sections: ReportSectionSelection = {
    ...DEFAULT_REPORT_SECTIONS,
    ...(data.sections || {}),
  };
  const pendingVeritasApprovals = cases.filter((c) => c.status === 'Under Review').length;
  const pendingRegulusApprovals = updates.filter(
    (u) => u.humanVerificationStatus === 'pending_human_review'
  ).length;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const ensureSpace = (minRemaining: number) => {
    if (y > pageHeight - minRemaining) {
      doc.addPage();
      y = 44;
    }
  };

  // Header Banner — Obsidian + Crimson AEGIS Brand Identity
  doc.setFillColor(9, 9, 12);
  doc.rect(0, 0, pageWidth, 88, 'F');
  doc.setFillColor(225, 29, 72);
  doc.rect(0, 84, pageWidth, 4, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('AEGIS — Regulatory Intelligence Report', 36, 36);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(212, 212, 216);
  doc.text(`Scope: ${data.orgScopeLabel}  |  Origin: ${data.includeDemo ? 'Real + Demo Records' : 'Real Records Only'}`, 36, 54);
  doc.text(`Generated: ${generatedUtc}  |  Prepared by: ${data.generatedBy}`, 36, 68);

  let y = 112;
  let sectionNo = 1;

  // Executive Summary
  if (sections.summary) {
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`${sectionNo}. Executive Compliance Summary`, 36, y);
    sectionNo += 1;
    y += 10;

    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [['Metric', 'Value', 'Notes']],
      body: [
        ['PRISM Readiness Score', data.readiness.score === null ? 'N/A (No real records)' : `${data.readiness.score} / 100`, data.readiness.scope === 'real_only' ? 'Real records only' : 'Includes demo preview'],
        ['Pending Human Approvals', `${pendingVeritasApprovals + pendingRegulusApprovals} total`, `${pendingVeritasApprovals} VERITAS cases, ${pendingRegulusApprovals} REGULUS updates`],
        ['VERITAS Contradiction Cases', `${cases.length} total`, `${cases.filter((c) => c.status === 'Resolved').length} resolved, ${pendingVeritasApprovals} awaiting approval`],
        ['REGULUS Policies', `${policies.length} total`, `${policies.filter((p) => p.status === 'Compliant').length} compliant`],
        ['Live Regulatory Updates', `${updates.length} tracked`, `${pendingRegulusApprovals} pending human review`],
        ['CHRONOS Deadlines', `${deadlines.length} total`, `${deadlines.filter((d) => d.status === 'open').length} open`],
        ['SENTINEL Risks', `${risks.length} total`, `${risks.filter((r) => r.severity === 'high').length} high priority`],
      ],
      headStyles: { fillColor: [24, 24, 27], fontSize: 8.5 },
      bodyStyles: { fontSize: 8.2, textColor: [30, 41, 59] },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 165 } },
    });

    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;
  }

  // VERITAS Cases & Approval History
  if (sections.approvalsAndCases) {
    ensureSpace(140);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`${sectionNo}. VERITAS Findings & Human Approval Status`, 36, y);
    sectionNo += 1;
    y += 8;

    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [['Case #', 'Entity', 'Category', 'Severity', 'Status', 'Origin', 'Approved By']],
      body:
        cases.length > 0
          ? cases.map((c) => [
              c.caseNumber,
              c.entityName,
              c.category.replace(/_/g, ' '),
              c.severity.toUpperCase(),
              c.status,
              c.dataOrigin,
              c.isApproved ? c.approvedByName || 'Approved' : 'Pending',
            ])
          : [['—', 'No cases in selected scope', '—', '—', '—', '—', '—']],
      headStyles: { fillColor: [159, 18, 57], fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
    });

    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;
  }

  // Regulatory Findings & Live Updates
  if (sections.regulations) {
    ensureSpace(140);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`${sectionNo}. Regulatory Policies & Monitored Updates`, 36, y);
    sectionNo += 1;
    y += 8;

    const regRows = [
      ...policies.map((p) => [p.code, p.title, p.jurisdiction, p.status, p.nextReviewDate || '—', p.dataOrigin]),
      ...updates.map((u) => [u.authority, u.title, u.jurisdiction, u.humanVerificationStatus.replace(/_/g, ' '), u.publicationDate, u.dataOrigin]),
    ];

    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [['Code / Authority', 'Title', 'Jurisdiction', 'Status / Verification', 'Date / Review', 'Origin']],
      body: regRows.length > 0 ? regRows : [['—', 'No policies or monitored updates in scope', '—', '—', '—', '—']],
      headStyles: { fillColor: [15, 118, 110], fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
    });

    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;
  }

  // Risks & Deadlines
  if (sections.risksAndDeadlines) {
    ensureSpace(140);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`${sectionNo}. High-Priority Risks & Compliance Deadlines`, 36, y);
    sectionNo += 1;
    y += 8;

    const rdRows = [
      ...risks.slice(0, 20).map((r) => ['Risk', r.source, r.title, r.severity.toUpperCase(), r.escalationPath]),
      ...deadlines.slice(0, 20).map((d) => ['Deadline', d.authority, d.title, d.status.toUpperCase(), d.dueDate]),
    ];

    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [['Type', 'Source / Authority', 'Title', 'Severity / Status', 'Due / Escalation']],
      body: rdRows.length > 0 ? rdRows : [['—', '—', 'No risks or deadlines recorded', '—', '—']],
      headStyles: { fillColor: [180, 83, 9], fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
    });

    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;
  }

  // 12-Module Status Matrix
  if (sections.moduleMatrix && data.moduleStatuses && data.moduleStatuses.length > 0) {
    ensureSpace(170);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`${sectionNo}. 12-Module Operational Status Matrix`, 36, y);
    sectionNo += 1;
    y += 8;

    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [['Module', 'State', 'Total', 'Done', 'Pending', 'Blocked', 'Primary Blocker / Dependency']],
      body: data.moduleStatuses.map((m) => [
        `${m.number} ${m.name}`,
        m.stateLabel,
        String(m.total),
        String(m.completed),
        String(m.pending),
        String(m.blocked),
        m.itemBlockers[0] || m.externalConstraints[0] || 'No active blockers',
      ]),
      headStyles: { fillColor: [24, 24, 27], fontSize: 7.8 },
      bodyStyles: { fontSize: 7.2 },
    });

    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;
  }

  // Evidence SHA-256 Digest Table & Recent Audit Trail
  if (sections.evidenceAndAudit) {
    ensureSpace(160);
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`${sectionNo}. Evidence Integrity Index & Recent Audit Trail`, 36, y);
    sectionNo += 1;
    y += 8;

    const docsFlat = cases.flatMap((c) =>
      (data.documentsByCase[c.id] || []).map((d) => [
        c.caseNumber,
        d.fileName,
        `v${d.version}`,
        d.docRole.replace(/_/g, ' '),
        d.sha256.slice(0, 20) + '…',
      ])
    );

    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [['Case #', 'File Name', 'Ver', 'Role', 'SHA-256 Prefix']],
      body: docsFlat.length > 0 ? docsFlat.slice(0, 30) : [['—', 'No evidence metadata records', '—', '—', '—']],
      headStyles: { fillColor: [51, 65, 85], fontSize: 8 },
      bodyStyles: { fontSize: 7.3 },
    });

    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 14;
    ensureSpace(120);

    const mergedAudit = [
      ...data.systemAuditLogs.map((a) => ({
        ts: toEpochMs(a.createdAt),
        time: formatTimestamp(a.createdAt),
        module: a.module,
        actor: `${a.actorName} (${a.actorRole})`,
        action: a.action,
        details: a.details,
      })),
      ...Object.values(data.auditsByCase)
        .flat()
        .map((a) => ({
          ts: toEpochMs(a.createdAt),
          time: formatTimestamp(a.createdAt),
          module: 'VERITAS',
          actor: `${a.actorName} (${a.actorRole})`,
          action: a.action,
          details: a.details,
        })),
      ...data.regulusAuditLogs.map((a) => ({
        ts: toEpochMs(a.createdAt),
        time: formatTimestamp(a.createdAt),
        module: 'REGULUS',
        actor: a.actorName,
        action: a.action,
        details: a.details,
      })),
    ]
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 25);

    autoTable(doc, {
      startY: y,
      margin: { left: 36, right: 36 },
      head: [['Timestamp (UTC)', 'Module', 'Actor', 'Action', 'Details']],
      body:
        mergedAudit.length > 0
          ? mergedAudit.map((a) => [a.time, a.module, a.actor, a.action, a.details.slice(0, 95)])
          : [['—', '—', '—', '—', 'No audit events recorded']],
      headStyles: { fillColor: [24, 24, 27], fontSize: 7.8 },
      bodyStyles: { fontSize: 7.1 },
    });
  }

  // Footer disclaimer on all pages
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `AEGIS Regulatory Intelligence Report · Not legal advice; verify official government portals. · Page ${i} of ${pageCount}`,
      36,
      doc.internal.pageSize.getHeight() - 20
    );
  }

  const stamp = new Date().toISOString().slice(0, 10);
  doc.save(`aegis-compliance-report-${stamp}.pdf`);
}

export function exportComprehensiveExcelReport(data: ComprehensiveReportData): void {
  const wb = XLSX.utils.book_new();
  const cases = filterOrigin(data.cases, data.includeDemo);
  const policies = filterOrigin(data.policies, data.includeDemo);
  const deadlines = filterOrigin(data.deadlines, data.includeDemo);
  const updates = filterOrigin(data.regulatoryUpdates, data.includeDemo);
  const risks = filterOrigin(data.risks, data.includeDemo);

  const sections: ReportSectionSelection = {
    ...DEFAULT_REPORT_SECTIONS,
    ...(data.sections || {}),
  };
  const pendingVeritasApprovals = cases.filter((c) => c.status === 'Under Review').length;
  const pendingRegulusApprovals = updates.filter(
    (u) => u.humanVerificationStatus === 'pending_human_review'
  ).length;

  if (sections.summary) {
    const summaryRows = [
      ['AEGIS Regulatory Intelligence OS — Executive Report'],
      ['Generated (UTC)', new Date().toISOString()],
      ['Organisation Scope', data.orgScopeLabel],
      ['Data Origin Scope', data.includeDemo ? 'Real + Demo Records' : 'Real Records Only'],
      ['Prepared By', data.generatedBy],
      ['PRISM Readiness Score', data.readiness.score === null ? 'N/A' : data.readiness.score],
      ['Formula Note', data.readiness.formulaNote],
      ['Pending Human Approvals', pendingVeritasApprovals + pendingRegulusApprovals],
      ['Pending VERITAS Cases', pendingVeritasApprovals],
      ['Pending REGULUS Updates', pendingRegulusApprovals],
      ['VERITAS Cases', cases.length],
      ['REGULUS Policies', policies.length],
      ['Live Regulatory Updates', updates.length],
      ['CHRONOS Deadlines', deadlines.length],
      ['SENTINEL Risks', risks.length],
      ['Disclaimer', 'Informational compliance report. Not legal advice; confirm obligations on official government portals.'],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), 'Summary');
  }

  if (sections.approvalsAndCases) {
    const casesRows = cases.map((c) => ({
      CaseNumber: c.caseNumber,
      Title: c.title,
      Entity: c.entityName,
      Category: c.category,
      Severity: c.severity,
      Status: c.status,
      DataOrigin: c.dataOrigin,
      ClaimValue: c.claimValue,
      EvidenceValue: c.evidenceValue,
      ExpiryDate: c.expiryDate,
      ValidityStatus: c.validityStatus,
      Approved: c.isApproved ? 'Yes' : 'No',
      ApprovedBy: c.approvedByName,
      NeutralFinding: c.neutralFinding,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(casesRows.length ? casesRows : [{ Note: 'No cases in scope' }]), 'VERITAS Cases');
  }

  if (sections.evidenceAndAudit) {
    const docRows = cases.flatMap((c) =>
      (data.documentsByCase[c.id] || []).map((d) => ({
        CaseNumber: c.caseNumber,
        FileName: d.fileName,
        Version: d.version,
        Role: d.docRole,
        MimeType: d.mimeType,
        SizeBytes: d.fileSize,
        UploadDate: d.uploadDate,
        ExpiryDate: d.expiryDate,
        ExtractionMethod: d.extractionMethod,
        SHA256: d.sha256,
      }))
    );
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(docRows.length ? docRows : [{ Note: 'No evidence documents' }]), 'Evidence Vault');
  }

  if (sections.regulations) {
    const policyRows = policies.map((p) => ({
      Code: p.code,
      Title: p.title,
      Jurisdiction: p.jurisdiction,
      Industry: p.industry || '',
      Category: p.category,
      Status: p.status,
      NextReviewDate: p.nextReviewDate,
      SourceURL: p.sourceUrl || '',
      DataOrigin: p.dataOrigin,
      Summary: p.summary,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(policyRows.length ? policyRows : [{ Note: 'No policies in scope' }]), 'REGULUS Policies');

    const updateRows = updates.map((u) => ({
      Title: u.title,
      Authority: u.authority,
      Jurisdiction: u.jurisdiction,
      ChangeType: u.changeType,
      PublicationDate: u.publicationDate,
      Confidence: u.confidence,
      VerificationStatus: u.humanVerificationStatus,
      SourceURL: u.sourceUrl,
      AffectedOrgsCount: u.affectedOrgIds.length,
      Explanation: u.explanation,
      Summary: u.summary,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(updateRows.length ? updateRows : [{ Note: 'No monitored regulatory updates' }]), 'Reg Updates');
  }

  if (sections.risksAndDeadlines) {
    const riskRows = risks.map((r) => ({
      Source: r.source,
      Severity: r.severity,
      Title: r.title,
      Summary: r.summary,
      EscalationPath: r.escalationPath,
      DataOrigin: r.dataOrigin,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(riskRows.length ? riskRows : [{ Note: 'No risks in scope' }]), 'SENTINEL Risks');

    const deadlineRows = deadlines.map((d) => ({
      Title: d.title,
      Authority: d.authority,
      Jurisdiction: d.jurisdiction,
      DueDate: d.dueDate,
      Type: d.deadlineType,
      Status: d.status,
      DataOrigin: d.dataOrigin,
      Notes: d.notes,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(deadlineRows.length ? deadlineRows : [{ Note: 'No deadlines in scope' }]), 'CHRONOS Deadlines');
  }

  if (sections.moduleMatrix && data.moduleStatuses && data.moduleStatuses.length > 0) {
    const moduleRows = data.moduleStatuses.map((m) => ({
      Number: m.number,
      Module: m.name,
      State: m.stateLabel,
      Total: m.total,
      Completed: m.completed,
      Pending: m.pending,
      NotApplicable: m.notApplicable,
      Blocked: m.blocked,
      PrimaryBlocker: m.itemBlockers[0] || '',
      ExternalDependency: m.externalConstraints[0] || '',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(moduleRows), '12 Modules');
  }

  if (data.automationPipelines && data.automationPipelines.length > 0) {
    const pipeRows = data.automationPipelines.map((p) => ({
      Pipeline: p.title,
      Sequence: p.sequence,
      Status: p.status,
      HumanGateRequired: p.humanGateRequired ? 'Yes' : 'No',
      Summary: p.summary,
      ActionsCount: p.actions.length,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pipeRows), 'Automations');
  }

  if (sections.evidenceAndAudit) {
    const auditRows = [
      ...data.systemAuditLogs.map((a) => ({
        TimestampUTC: formatTimestamp(a.createdAt),
        Stream: 'System',
        Module: a.module,
        Category: a.category,
        Actor: a.actorName,
        Role: a.actorRole,
        Action: a.action,
        Details: a.details,
      })),
      ...Object.values(data.auditsByCase)
        .flat()
        .map((a) => ({
          TimestampUTC: formatTimestamp(a.createdAt),
          Stream: 'VERITAS',
          Module: 'VERITAS',
          Category: a.action,
          Actor: a.actorName,
          Role: a.actorRole,
          Action: `${a.previousStatus} -> ${a.newStatus}`,
          Details: a.details,
        })),
      ...data.regulusAuditLogs.map((a) => ({
        TimestampUTC: formatTimestamp(a.createdAt),
        Stream: 'REGULUS',
        Module: 'REGULUS',
        Category: a.action,
        Actor: a.actorName,
        Role: safeStr('user'),
        Action: `${a.previousStatus} -> ${a.newStatus}`,
        Details: a.details,
      })),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(auditRows.length ? auditRows : [{ Note: 'No audit events recorded' }]), 'Audit Trail');
  }

  if (wb.SheetNames.length === 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['No report sections selected']]), 'Empty');
  }

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `aegis-compliance-report-${stamp}.xlsx`);
}
