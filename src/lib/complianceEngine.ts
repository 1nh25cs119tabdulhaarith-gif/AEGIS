import {
  compareLocations,
  evaluateDocumentExpiry,
  getTodayUtcIso,
  isPolicyPotentiallyOutdated,
  parseStrictUtcDate,
} from './veritasEngine.ts';
import type {
  BusinessProfileInput,
  CaseDocument,
  ComplianceDeadline,
  EligibilityRuleResult,
  ReadinessMetrics,
  RegulusPolicy,
  RiskItem,
  VeritasCase,
  VeritasScanIssue,
  VeritasScanReport,
} from '../types/aegis.ts';

const MS_PER_DAY = 86_400_000;

/**
 * Deterministic Indian statutory registration applicability evaluator (ORACLE).
 * Uses transparent statutory thresholds without AI guessing. Always advisory —
 * not legal advice.
 */
export function evaluateEligibilityRules(
  profile: BusinessProfileInput
): EligibilityRuleResult[] {
  const turnover = Math.max(0, Number(profile.annualTurnoverInr) || 0);
  const employees = Math.max(0, Math.floor(Number(profile.employeeCount) || 0));
  const multiState =
    new Set(
      [profile.primaryState, ...profile.operatingStates]
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    ).size > 1;
  const isServiceIndustry = /software|it\b|saas|consult|service|education|health/i.test(
    profile.industry
  );
  const gstThreshold = isServiceIndustry ? 2_000_000 : 4_000_000;

  const rules: EligibilityRuleResult[] = [];

  // 1. GST Registration
  const gstTriggered =
    turnover >= gstThreshold || profile.interstateSupply || profile.exportsGoods || multiState;
  rules.push({
    id: 'gst',
    name: 'GST Registration (CGST / SGST)',
    authority: 'Goods and Services Tax Network (GSTN)',
    status: gstTriggered ? 'applicable' : turnover >= gstThreshold * 0.8 ? 'review' : 'not_triggered',
    ruleBasis: `Turnover >= ₹${isServiceIndustry ? '20L (services)' : '40L (goods)'}, interstate taxable supply, exports, or multi-state presence`,
    reason: gstTriggered
      ? `Triggered by ${[
          turnover >= gstThreshold ? `turnover ₹${turnover.toLocaleString('en-IN')}` : '',
          profile.interstateSupply ? 'interstate supply' : '',
          profile.exportsGoods ? 'exports' : '',
          multiState ? 'multi-state operations' : '',
        ]
          .filter(Boolean)
          .join(', ')}. Note: separate GSTIN is required per operating state.`
      : turnover >= gstThreshold * 0.8
        ? 'Turnover is within 80% of the general registration threshold; monitor monthly aggregate turnover.'
        : 'Below general turnover threshold and no interstate/export trigger selected.',
    requiredDocuments: [
      'PAN & Incorporation Certificate / Entity Proof',
      'Registered Office & Branch Lease Agreements',
      'Authorized Signatory KYC & Bank Proof',
    ],
    officialPortal: 'https://www.gst.gov.in/',
  });

  // 2. Udyam / MSME Registration
  const udyamEligible =
    turnover <= 2_500_000_000 && !/trading only/i.test(profile.industry);
  rules.push({
    id: 'udyam',
    name: 'Udyam (MSME) Registration',
    authority: 'Ministry of Micro, Small and Medium Enterprises',
    status: udyamEligible ? 'review' : 'not_triggered',
    ruleBasis: 'Optional registration for eligible Micro/Small/Medium enterprises (turnover up to ₹250 Cr)',
    reason: udyamEligible
      ? 'Recommended if seeking MSME benefits, priority lending, or delayed-payment protection.'
      : 'Exceeds standard MSME turnover threshold.',
    requiredDocuments: ['Aadhaar of Authorized Signatory', 'PAN & GSTIN (if registered)'],
    officialPortal: 'https://udyamregistration.gov.in/',
  });

  // 3. State Shops & Establishments Act
  rules.push({
    id: 'shops_establishments',
    name: `Shops & Establishments Registration (${profile.primaryState || 'State'})`,
    authority: `${profile.primaryState || 'State'} Labour Department`,
    status: profile.hasPhysicalPremises ? 'applicable' : 'review',
    ruleBasis: 'State-specific mandate for commercial offices, shops, warehouses, or establishments',
    reason: profile.hasPhysicalPremises
      ? `Physical premises indicated in ${profile.primaryState || 'primary state'}. Separate registrations are required for premises in other states (e.g., Maharashtra / Karnataka).`
      : 'Confirm whether any leased or co-working commercial address operates as a place of business.',
    requiredDocuments: [
      'Commercial Lease / Occupancy Proof',
      'Employer Photo ID & Entity PAN',
      'Employee Headcount Declaration',
    ],
    officialPortal: 'https://labour.gov.in/',
  });

  // 4. FSSAI Food License / Registration
  rules.push({
    id: 'fssai',
    name: 'FSSAI Food Business License / Registration',
    authority: 'Food Safety and Standards Authority of India',
    status: profile.handlesFood ? 'applicable' : 'not_triggered',
    ruleBasis: 'Mandatory for manufacturing, processing, storage, distribution, or sale of food articles',
    reason: profile.handlesFood
      ? turnover <= 1_200_000
        ? 'Basic Registration generally applies up to ₹12L turnover.'
        : turnover <= 200_000_000
          ? 'State License generally applies between ₹12L and ₹20Cr (subject to food category).'
          : 'Central License generally applies above ₹20Cr or multi-state/import-export operations.'
      : 'No food handling activity indicated.',
    requiredDocuments: [
      'Premises Layout & Proof of Possession',
      'Food Safety Management Plan (FSMS)',
      'NOC from Municipality / Local Body',
    ],
    officialPortal: 'https://foscos.fssai.gov.in/',
  });

  // 5. Import-Export Code (IEC)
  rules.push({
    id: 'iec',
    name: 'Importer-Exporter Code (IEC)',
    authority: 'Directorate General of Foreign Trade (DGFT)',
    status: profile.exportsGoods ? 'applicable' : 'not_triggered',
    ruleBasis: 'Mandatory for import or export of goods (and services claiming FTP benefits)',
    reason: profile.exportsGoods
      ? 'Cross-border goods/export activity indicated; annual DGFT profile confirmation is also required.'
      : 'No export or import activity indicated.',
    requiredDocuments: ['Entity PAN', 'Cancelled Cheque / Bank Certificate', 'Registered Address Proof'],
    officialPortal: 'https://www.dgft.gov.in/',
  });

  // 6. EPFO (Employees' Provident Fund)
  rules.push({
    id: 'epfo',
    name: 'EPFO Registration (Provident Fund)',
    authority: "Employees' Provident Fund Organisation",
    status: employees >= 20 ? 'applicable' : employees >= 15 ? 'review' : 'not_triggered',
    ruleBasis: 'Mandatory for establishments employing 20 or more persons',
    reason:
      employees >= 20
        ? `Employee count (${employees}) meets or exceeds the 20-person statutory threshold.`
        : employees >= 15
          ? `Employee count (${employees}) is approaching the 20-person threshold.`
          : 'Below the standard 20-employee mandatory threshold.',
    requiredDocuments: [
      'Certificate of Incorporation / Partnership Deed',
      'Employee Muster Roll & Wage Register',
      'Digital Signature Certificate (DSC)',
    ],
    officialPortal: 'https://www.epfindia.gov.in/',
  });

  // 7. ESIC (Employees' State Insurance)
  const esiApplicable = employees >= 10;
  rules.push({
    id: 'esic',
    name: 'ESIC Registration (State Insurance)',
    authority: "Employees' State Insurance Corporation",
    status: esiApplicable ? 'review' : 'not_triggered',
    ruleBasis: 'Generally mandatory for non-seasonal factories/establishments with 10+ employees (20+ in select states) and eligible wage limits',
    reason: esiApplicable
      ? `Employee count (${employees}) meets the 10-employee screening threshold; verify state applicability and wage ceiling.`
      : 'Below the 10-employee screening threshold.',
    requiredDocuments: [
      'GST / Shops & Establishments Registration',
      'Employee List with Salary Breakdown',
      'Entity PAN & Bank Statement',
    ],
    officialPortal: 'https://www.esic.gov.in/',
  });

  // 8. State Professional Tax
  const ptStates = new Set([
    'karnataka',
    'maharashtra',
    'tamil nadu',
    'telangana',
    'andhra pradesh',
    'west bengal',
    'gujarat',
    'kerala',
  ]);
  const operatesInPtState = [profile.primaryState, ...profile.operatingStates].some((s) =>
    ptStates.has(s.trim().toLowerCase())
  );
  rules.push({
    id: 'professional_tax',
    name: 'State Professional Tax (PTRC / PTEC)',
    authority: 'Respective State Commercial Tax Department',
    status: operatesInPtState && employees > 0 ? 'applicable' : operatesInPtState ? 'review' : 'not_triggered',
    ruleBasis: 'Levied by specific Indian states on employers and salaried personnel',
    reason: operatesInPtState
      ? 'One or more selected states levy Professional Tax; employers must deduct and remit periodically.'
      : 'Selected state(s) do not fall under the standard Professional Tax list in this rule set — verify locally.',
    requiredDocuments: ['Incorporation Proof', 'Lease / Office Address Proof', 'Employee Salary Sheet'],
    officialPortal: 'https://www.india.gov.in/',
  });

  // 9. Factories Act License
  const factoryTriggered = profile.isManufacturing && employees >= 10;
  rules.push({
    id: 'factories_act',
    name: 'Factories Act License',
    authority: 'Chief Inspector of Factories (State Directorate)',
    status: factoryTriggered ? 'applicable' : profile.isManufacturing ? 'review' : 'not_triggered',
    ruleBasis: 'Mandatory for manufacturing premises with 10+ workers (using power) or 20+ workers (without power)',
    reason: factoryTriggered
      ? `Manufacturing activity with ${employees} employees triggers Factories Act licensing review.`
      : profile.isManufacturing
        ? 'Confirm whether worker count or power usage crosses state factory licensing thresholds.'
        : 'Not marked as a manufacturing facility.',
    requiredDocuments: [
      'Factory Building Plan & Stability Certificate',
      'State Pollution Control Board Consent',
      'Power Load Approval & Occupancy Certificate',
    ],
    officialPortal: 'https://labour.gov.in/',
  });

  return rules;
}

/**
 * Compiles live risk register items from real/visible VERITAS cases, REGULUS policies,
 * and CHRONOS compliance deadlines (SENTINEL).
 */
export function compileComplianceRisks(
  cases: VeritasCase[],
  policies: RegulusPolicy[],
  deadlines: ComplianceDeadline[],
  referenceDate?: string
): RiskItem[] {
  const refIso = referenceDate ?? getTodayUtcIso();
  const refParsed = parseStrictUtcDate(refIso);
  const risks: RiskItem[] = [];

  for (const c of cases) {
    if (c.status === 'Resolved') continue;
    const liveExpiry =
      c.expiryDate && c.expiryDate.trim()
        ? evaluateDocumentExpiry({
            uploadDate: c.uploadDate || refIso,
            expiryDate: c.expiryDate,
            referenceDate: refIso,
            requiresExpiry: c.category === 'expired_document',
          })
        : null;
    const effectiveValidity = liveExpiry ? liveExpiry.validityStatus : c.validityStatus;
    const effectiveDaysDelta = liveExpiry ? liveExpiry.daysDelta : c.daysDelta;
    const storedDrifted =
      liveExpiry &&
      (c.referenceDate !== refIso ||
        c.daysDelta !== liveExpiry.daysDelta ||
        c.validityStatus !== liveExpiry.validityStatus);
    const driftNote = storedDrifted
      ? ` (stored snapshot ${c.referenceDate || 'unknown'}: ${c.daysDelta}d; live UTC ${refIso}: ${effectiveDaysDelta}d)`
      : '';

    if (effectiveValidity === 'expired') {
      risks.push({
        id: `risk-exp-${c.id}`,
        source: 'VERITAS',
        severity: 'high',
        title: `Expired evidence: ${c.documentName || c.caseNumber}`,
        summary: `${c.caseNumber} (${c.entityName}) expired ${Math.abs(effectiveDaysDelta)} days before evaluation date ${refIso} UTC (expiry ${c.expiryDate || 'unknown'})${driftNote}. Upload a valid renewal and submit for review.`,
        escalationPath: 'Compliance Analyst → Upload renewal → Reviewer/Admin approval gate',
        linkedCaseId: c.id,
        evaluationDate: refIso,
        dataOrigin: c.dataOrigin,
      });
    } else if (c.category === 'location_mismatch') {
      risks.push({
        id: `risk-loc-${c.id}`,
        source: 'VERITAS',
        severity: 'high',
        title: `Unresolved location mismatch: ${c.caseNumber}`,
        summary: `${c.claimValue} (${c.claimSource}) conflicts with ${c.evidenceValue} (${c.evidenceSource}). Do not assume either location without corroborating documentation.`,
        escalationPath: 'Legal / Operations → Reconcile GST/Lease → Human reviewer approval',
        linkedCaseId: c.id,
        evaluationDate: refIso,
        dataOrigin: c.dataOrigin,
      });
    }

    if (c.status === 'Needs More Evidence') {
      risks.push({
        id: `risk-nme-${c.id}`,
        source: 'VERITAS',
        severity: 'medium',
        title: `More evidence requested: ${c.caseNumber}`,
        summary: `${c.title} requires additional supporting documentation before it can return to review.`,
        escalationPath: 'Case Owner → Attach corroborating file → Resubmit resolution',
        linkedCaseId: c.id,
        evaluationDate: refIso,
        dataOrigin: c.dataOrigin,
      });
    } else if (c.status === 'Under Review') {
      risks.push({
        id: `risk-rev-${c.id}`,
        source: 'VERITAS',
        severity: 'low',
        title: `Awaiting human approval: ${c.caseNumber}`,
        summary: `Resolution submitted for ${c.entityName}. Remains unresolved until Reviewer/Admin signs off.`,
        escalationPath: 'Authorized Reviewer / Admin → Approve, request evidence, or reject',
        linkedCaseId: c.id,
        evaluationDate: refIso,
        dataOrigin: c.dataOrigin,
      });
    }
  }

  for (const p of policies) {
    if (p.status === 'Attention Needed') {
      const reviewOverdue = isPolicyPotentiallyOutdated(p.nextReviewDate, refIso);
      const reviewDueNote = reviewOverdue
        ? ` Next review ${p.nextReviewDate} is overdue as of ${refIso} UTC.`
        : p.nextReviewDate
          ? ` Next review due ${p.nextReviewDate}.`
          : '';
      risks.push({
        id: `risk-pol-${p.id}`,
        source: 'REGULUS',
        severity: 'high',
        title: `Policy control requires attention: ${p.code}`,
        summary: `${p.title} (${p.jurisdiction}) is marked Attention Needed.${reviewDueNote}`,
        escalationPath: 'Policy Owner → Verify official source update → Record audit status change',
        linkedPolicyId: p.id,
        linkedPolicyCode: p.code,
        evaluationDate: refIso,
        dataOrigin: p.dataOrigin,
      });
    } else if (isPolicyPotentiallyOutdated(p.nextReviewDate, refIso)) {
      risks.push({
        id: `risk-outdated-${p.id}`,
        source: 'REGULUS',
        severity: 'medium',
        title: `Overdue policy review: ${p.code}`,
        summary: `${p.title} passed its scheduled review date (${p.nextReviewDate}, evaluated ${refIso} UTC). Re-check official sources.`,
        escalationPath: 'Compliance Lead → Run grounded research → Update review date',
        linkedPolicyId: p.id,
        linkedPolicyCode: p.code,
        evaluationDate: refIso,
        dataOrigin: p.dataOrigin,
      });
    }
  }

  if (refParsed) {
    for (const d of deadlines) {
      if (d.status !== 'open') continue;
      const dueParsed = parseStrictUtcDate(d.dueDate);
      if (!dueParsed) continue;
      const deltaDays = Math.round((dueParsed.utcMs - refParsed.utcMs) / MS_PER_DAY);
      if (deltaDays < 0) {
        risks.push({
          id: `risk-dl-over-${d.id}`,
          source: 'CHRONOS',
          severity: 'high',
          title: `Overdue deadline: ${d.title}`,
          summary: `Due ${d.dueDate} (${Math.abs(deltaDays)} days overdue as of ${refIso} UTC, ${d.deadlineType} date) — ${d.authority}.`,
          escalationPath: 'Responsible Officer → Attach renewal/completion evidence & mark completed in CHRONOS',
          linkedDeadlineId: d.id,
          evaluationDate: refIso,
          dataOrigin: d.dataOrigin,
        });
      } else if (deltaDays <= 14) {
        risks.push({
          id: `risk-dl-soon-${d.id}`,
          source: 'CHRONOS',
          severity: 'medium',
          title: `Upcoming deadline (${deltaDays}d): ${d.title}`,
          summary: `Due ${d.dueDate} (${d.deadlineType} date, evaluated ${refIso} UTC) — ${d.authority}.`,
          escalationPath: 'Responsible Officer → Prepare supporting documents & export .ics reminder',
          linkedDeadlineId: d.id,
          evaluationDate: refIso,
          dataOrigin: d.dataOrigin,
        });
      }
    }
  }

  const order: Record<'high' | 'medium' | 'low', number> = { high: 0, medium: 1, low: 2 };
  return risks.sort((a, b) => order[a.severity] - order[b.severity]);
}

/**
 * Transparent Compliance Readiness Score formula (PRISM).
 * Strictly separates real persisted records from fictional demo records so demo
 * fixtures never inflate or distort an organisation's real compliance posture.
 */
export function computeReadinessMetrics(params: {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  documentsByCase: Record<string, CaseDocument[]>;
  deadlines: ComplianceDeadline[];
  realOnly: boolean;
  referenceDate?: string;
}): ReadinessMetrics {
  const { cases, policies, documentsByCase, deadlines, realOnly, referenceDate } = params;
  const refIso = referenceDate ?? getTodayUtcIso();
  const refParsed = parseStrictUtcDate(refIso);

  const scopedCases = realOnly ? cases.filter((c) => c.dataOrigin === 'real') : cases;
  const scopedPolicies = realOnly ? policies.filter((p) => p.dataOrigin === 'real') : policies;
  const scopedDeadlines = realOnly ? deadlines.filter((d) => d.dataOrigin === 'real') : deadlines;

  const excludedDemoCount = realOnly
    ? cases.filter((c) => c.dataOrigin === 'demo').length +
      policies.filter((p) => p.dataOrigin === 'demo').length +
      deadlines.filter((d) => d.dataOrigin === 'demo').length
    : 0;

  const casesResolved = scopedCases.filter((c) => c.status === 'Resolved').length;
  const expiredDocsCount = scopedCases.filter((c) => {
    if (c.status === 'Resolved') return false;
    if (c.expiryDate && c.expiryDate.trim()) {
      const live = evaluateDocumentExpiry({
        uploadDate: c.uploadDate || refIso,
        expiryDate: c.expiryDate,
        referenceDate: refIso,
        requiresExpiry: c.category === 'expired_document',
      });
      return live.validityStatus === 'expired';
    }
    return c.validityStatus === 'expired';
  }).length;
  const openConflictsCount = scopedCases.filter((c) => c.status !== 'Resolved').length;

  const casesWithDocs = scopedCases.filter((c) => {
    const docs = documentsByCase[c.id] || [];
    return docs.length > 0 || c.supportingDocsCount > 0;
  }).length;
  const evidenceCoveragePct =
    scopedCases.length > 0 ? Math.round((casesWithDocs / scopedCases.length) * 100) : 0;

  const policiesCompliant = scopedPolicies.filter((p) => p.status === 'Compliant').length;
  const overduePoliciesCount = scopedPolicies.filter((p) =>
    isPolicyPotentiallyOutdated(p.nextReviewDate, refIso)
  ).length;

  const openDeadlines = scopedDeadlines.filter((d) => d.status === 'open');
  const deadlinesOverdueCount = refParsed
    ? openDeadlines.filter((d) => {
        const parsed = parseStrictUtcDate(d.dueDate);
        return parsed ? parsed.utcMs < refParsed.utcMs : false;
      }).length
    : 0;

  const hasData =
    scopedCases.length > 0 || scopedPolicies.length > 0 || scopedDeadlines.length > 0;

  let score: number | null = null;
  if (hasData) {
    // Weighted transparent formula:
    // - 45% VERITAS case resolution ratio (or full weight to policies if no cases yet)
    // - 30% REGULUS policy compliance ratio
    // - 25% Evidence coverage & deadline timeliness
    // Penalties: -8 per active expired doc, -5 per overdue deadline (capped at 0..100)
    const caseRatio =
      scopedCases.length > 0 ? casesResolved / scopedCases.length : 1;
    const policyRatio =
      scopedPolicies.length > 0 ? policiesCompliant / scopedPolicies.length : 1;
    const coverageRatio = scopedCases.length > 0 ? casesWithDocs / scopedCases.length : 1;

    const raw = caseRatio * 45 + policyRatio * 30 + coverageRatio * 25;
    const penalty = expiredDocsCount * 8 + deadlinesOverdueCount * 5 + overduePoliciesCount * 3;
    score = Math.max(0, Math.min(100, Math.round(raw - penalty)));
  }

  return {
    scope: realOnly ? 'real_only' : 'demo_preview',
    score,
    excludedDemoCount,
    casesTotal: scopedCases.length,
    casesResolved,
    expiredDocsCount,
    openConflictsCount,
    policiesTotal: scopedPolicies.length,
    policiesCompliant,
    overduePoliciesCount,
    evidenceCoveragePct,
    deadlinesOpenCount: openDeadlines.length,
    deadlinesOverdueCount,
    formulaNote:
      'Score = (45% VERITAS resolved + 30% REGULUS compliant + 25% evidence coverage) − (8× active expired docs + 5× overdue deadlines + 3× overdue policy reviews). Clamped 0–100. Demo records are never mixed into real-only readiness.',
  };
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * Generates an RFC 5545 compliant .ics calendar file for CHRONOS deadlines.
 * Uses VALUE=DATE all-day events anchored in Asia/Kolkata calendar date semantics
 * and clearly annotates whether each date is verified, target, or suggested.
 */
export function buildIcsCalendar(deadlines: ComplianceDeadline[]): string {
  const nowStamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AEGIS OneVoice//CHRONOS Compliance Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:AEGIS OneVoice Compliance Deadlines',
    'X-WR-TIMEZONE:Asia/Kolkata',
  ];

  for (const d of deadlines) {
    if (d.status === 'dismissed') continue;
    const parsed = parseStrictUtcDate(d.dueDate);
    if (!parsed) continue;
    const dtStart = parsed.iso.replace(/-/g, '');
    const nextDay = new Date(parsed.utcMs + MS_PER_DAY)
      .toISOString()
      .slice(0, 10)
      .replace(/-/g, '');
    const typeLabel = d.deadlineType.toUpperCase();
    const originTag = d.dataOrigin === 'demo' ? '[DEMO] ' : '';
    const summary = escapeIcsText(`${originTag}[${typeLabel}] ${d.title}`);
    const description = escapeIcsText(
      `Authority: ${d.authority}\nJurisdiction: ${d.jurisdiction}\nDate Type: ${d.deadlineType} (Asia/Kolkata calendar date)\nStatus: ${d.status}\n${d.notes || ''}${d.sourceUrl ? `\nSource: ${d.sourceUrl}` : ''}`
    );

    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeIcsText(d.id)}@aegisonevoice.local`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${nextDay}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${description}`,
      `LOCATION:${escapeIcsText(d.jurisdiction || 'India')}`,
      `STATUS:${d.status === 'completed' ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/**
 * Deterministic cross-case VERITAS scanner.
 * Flags stale expiry evaluations, unflagged location mismatches, approval-gate
 * violations, and cross-case jurisdiction conflicts for the same entity.
 * Strictly read-only: NEVER mutates statuses or decides which record is correct.
 */
export function scanVeritasCasesDeterministically(
  cases: VeritasCase[],
  referenceDate?: string
): VeritasScanReport {
  const refIso = referenceDate ?? getTodayUtcIso();
  const issues: VeritasScanIssue[] = [];

  for (const c of cases) {
    // 1. Check UTC expiry validity drift
    if (c.expiryDate && c.expiryDate.trim()) {
      const evaluated = evaluateDocumentExpiry({
        uploadDate: c.uploadDate || refIso,
        expiryDate: c.expiryDate,
        referenceDate: refIso,
        requiresExpiry: c.category === 'expired_document',
      });
      if (evaluated.validityStatus !== c.validityStatus) {
        issues.push({
          id: `scan-exp-${c.id}`,
          caseId: c.id,
          caseNumber: c.caseNumber,
          code: 'expiry_status_drift',
          severity: evaluated.validityStatus === 'expired' ? 'high' : 'medium',
          message: `Stored validity "${c.validityStatus}" differs from live UTC check "${evaluated.validityStatus}" (expiry ${c.expiryDate}, evaluated ${refIso} UTC).`,
          dataOrigin: c.dataOrigin,
        });
      }
    }

    // 2. Check unflagged location mismatches
    if (c.category === 'location_mismatch' || /state|location|jurisdiction|address/i.test(c.claimField)) {
      const loc = compareLocations({
        profileLocation: c.claimValue,
        documentLocation: c.evidenceValue,
        profileSource: c.claimSource,
        documentSource: c.evidenceSource,
      });
      if (loc.hasMismatch && c.status === 'Resolved' && !c.isApproved) {
        issues.push({
          id: `scan-loc-appr-${c.id}`,
          caseId: c.id,
          caseNumber: c.caseNumber,
          code: 'missing_approval_gate',
          severity: 'high',
          message: `Location mismatch case marked Resolved without human approval flag.`,
          dataOrigin: c.dataOrigin,
        });
      } else if (loc.hasMismatch && c.category !== 'location_mismatch') {
        issues.push({
          id: `scan-loc-cat-${c.id}`,
          caseId: c.id,
          caseNumber: c.caseNumber,
          code: 'unflagged_location_mismatch',
          severity: 'medium',
          message: `Detected conflicting jurisdictions (${loc.canonicalProfileLocation} vs ${loc.canonicalDocumentLocation}) inside a "${c.category}" case.`,
          dataOrigin: c.dataOrigin,
        });
      }
    }

    // 3. Check approval-gate integrity
    if (c.status === 'Resolved' && (!c.isApproved || c.supportingDocsCount < 1 || c.resolutionCount < 1)) {
      issues.push({
        id: `scan-gate-${c.id}`,
        caseId: c.id,
        caseNumber: c.caseNumber,
        code: 'missing_approval_gate',
        severity: 'high',
        message: `Resolved case is missing required approval or evidence gate (approved=${c.isApproved}, docs=${c.supportingDocsCount}, resolutions=${c.resolutionCount}).`,
        dataOrigin: c.dataOrigin,
      });
    }
  }

  // 4. Cross-case entity jurisdiction conflict detection (within same dataOrigin only!)
  const byEntityOrigin = new Map<string, { states: Set<string>; cases: VeritasCase[] }>();
  for (const c of cases) {
    const key = `${c.dataOrigin}::${c.entityName.trim().toLowerCase()}`;
    if (!c.entityName.trim()) continue;
    const entry = byEntityOrigin.get(key) ?? { states: new Set<string>(), cases: [] };
    entry.cases.push(c);
    if (c.category === 'location_mismatch' || /state|location|jurisdiction/i.test(c.claimField)) {
      const claimLoc = compareLocations({ profileLocation: c.claimValue, documentLocation: c.claimValue });
      const evLoc = compareLocations({ profileLocation: c.evidenceValue, documentLocation: c.evidenceValue });
      if (claimLoc.canonicalProfileLocation) entry.states.add(claimLoc.canonicalProfileLocation);
      if (evLoc.canonicalDocumentLocation) entry.states.add(evLoc.canonicalDocumentLocation);
    }
    byEntityOrigin.set(key, entry);
  }

  for (const [, entry] of byEntityOrigin) {
    if (entry.cases.length >= 2 && entry.states.size >= 2) {
      const first = entry.cases[0];
      issues.push({
        id: `scan-xcase-${first.id}`,
        caseId: first.id,
        caseNumber: entry.cases.map((x) => x.caseNumber).join(', '),
        code: 'cross_case_entity_conflict',
        severity: 'medium',
        message: `Entity "${first.entityName}" references multiple jurisdictions across cases: ${Array.from(entry.states).join(', ')}. Verify branch registrations.`,
        dataOrigin: first.dataOrigin,
      });
    }
  }

  return {
    scannedAtUtc: new Date().toISOString(),
    totalCasesScanned: cases.length,
    realCasesScanned: cases.filter((c) => c.dataOrigin === 'real').length,
    demoCasesScanned: cases.filter((c) => c.dataOrigin === 'demo').length,
    issues,
  };
}

export interface DocumentEvidenceMatch {
  requiredLabel: string;
  matched: boolean;
  matchedDocName?: string;
  matchedCaseId?: string;
}

const EVIDENCE_STOPWORDS = new Set([
  'and', 'the', 'for', 'with', 'from', 'proof', 'copy', 'registered',
  'authorized', 'signatory', 'certificate', 'registered', 'office',
  'branch', 'document', 'entity', 'state', 'local', 'body', 'act', 'if',
]);

/**
 * Transparent keyword-based cross-reference checking ORACLE required documents
 * against metadata already indexed in VAULT/VERITAS. Never asserts legal validity.
 */
export function matchRequiredDocumentsAgainstVault(
  requiredDocuments: string[],
  documents: CaseDocument[]
): DocumentEvidenceMatch[] {
  return requiredDocuments.map((label) => {
    const tokens = label
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !EVIDENCE_STOPWORDS.has(t));

    if (tokens.length === 0) {
      return { requiredLabel: label, matched: false };
    }

    const hit = documents.find((doc) => {
      const haystack = `${doc.fileName} ${doc.extractedExcerpt} ${doc.extractedLocation}`.toLowerCase();
      return tokens.some((tok) => haystack.includes(tok));
    });

    return hit
      ? {
          requiredLabel: label,
          matched: true,
          matchedDocName: hit.fileName,
          matchedCaseId: hit.caseId,
        }
      : { requiredLabel: label, matched: false };
  });
}

export interface DeadlineUrgencySummary {
  overdue: ComplianceDeadline[];
  dueWithin7Days: ComplianceDeadline[];
  dueWithin30Days: ComplianceDeadline[];
  completedCount: number;
  dismissedCount: number;
  openCount: number;
}

export function classifyDeadlineUrgency(
  deadlines: ComplianceDeadline[],
  referenceDate?: string
): DeadlineUrgencySummary {
  const refParsed = parseStrictUtcDate(referenceDate ?? getTodayUtcIso());
  const overdue: ComplianceDeadline[] = [];
  const dueWithin7Days: ComplianceDeadline[] = [];
  const dueWithin30Days: ComplianceDeadline[] = [];
  let completedCount = 0;
  let dismissedCount = 0;
  let openCount = 0;

  for (const d of deadlines) {
    if (d.status === 'completed') {
      completedCount += 1;
      continue;
    }
    if (d.status === 'dismissed') {
      dismissedCount += 1;
      continue;
    }
    openCount += 1;
    if (!refParsed) continue;
    const dueParsed = parseStrictUtcDate(d.dueDate);
    if (!dueParsed) continue;
    const deltaDays = Math.round((dueParsed.utcMs - refParsed.utcMs) / MS_PER_DAY);
    if (deltaDays < 0) overdue.push(d);
    else if (deltaDays <= 7) dueWithin7Days.push(d);
    else if (deltaDays <= 30) dueWithin30Days.push(d);
  }

  return { overdue, dueWithin7Days, dueWithin30Days, completedCount, dismissedCount, openCount };
}

