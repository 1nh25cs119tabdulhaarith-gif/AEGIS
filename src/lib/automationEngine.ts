import type {
  CaseDocument,
  ComplianceDeadline,
  Organisation,
  ReadinessMetrics,
  RegulatoryChangeRecord,
  RegulusPolicy,
  RiskItem,
  VeritasCase,
} from '../types/aegis.ts';
import type { ModuleSlug } from './modules.ts';
import {
  compileComplianceRisks,
  computeReadinessMetrics,
  evaluateEligibilityRules,
  matchRequiredDocumentsAgainstVault,
} from './complianceEngine.ts';
import { getTodayUtcIso } from './veritasEngine.ts';

export type AutomationPipelineId =
  | 'veritas_to_sentinel_nexus'
  | 'regulus_to_chronos_sentinel'
  | 'oracle_to_vault_chronos'
  | 'scribe_to_veritas_prism'
  | 'genesis_to_oracle_modules';

export interface AutomationActionSuggestion {
  id: string;
  pipelineId: AutomationPipelineId;
  kind: 'create_deadline' | 'open_module' | 'inspect_case';
  label: string;
  targetModule: ModuleSlug;
  caseId?: string;
  deadlinePayload?: {
    title: string;
    authority: string;
    jurisdiction: string;
    dueDate: string;
    deadlineType: 'suggested' | 'target';
    notes: string;
    sourceUrl?: string;
  };
}

export interface AutomationPipelineResult {
  id: AutomationPipelineId;
  sequence: string;
  title: string;
  status: 'action_required' | 'monitoring' | 'clear';
  summary: string;
  evidenceLines: string[];
  humanGateRequired: boolean;
  actions: AutomationActionSuggestion[];
}

export interface ReadinessWhatIfBlocker {
  id: string;
  source: 'VERITAS' | 'REGULUS' | 'CHRONOS';
  label: string;
  detail: string;
  dataOrigin: 'real' | 'demo';
  projectedGainPts: number;
  kind: 'case_resolve' | 'policy_comply' | 'deadline_complete';
  entityId: string;
}

export interface DocumentVersionChain {
  chainKey: string;
  caseId: string;
  docRole: CaseDocument['docRole'];
  latestDocId: string;
  latestVersion: number;
  versionCount: number;
  versionById: Record<string, { isLatest: boolean; versionCount: number; chainLabel: string }>;
}

function addDaysUtcIso(baseIso: string, days: number): string {
  const base = Date.parse(`${baseIso}T00:00:00Z`);
  if (Number.isNaN(base)) return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

function hasOpenDeadlineMatching(deadlines: ComplianceDeadline[], titleFragment: string): boolean {
  const needle = titleFragment.trim().toLowerCase();
  return deadlines.some(
    (d) => d.status !== 'dismissed' && d.title.trim().toLowerCase().includes(needle)
  );
}

/**
 * Deterministic 5-pipeline cross-module automation engine.
 * Reads live state across all connected modules and emits auditable, human-gated
 * action proposals. Never fabricates evidence or bypasses approval gates.
 */
export function evaluateCrossModuleAutomations(params: {
  organisations: Organisation[];
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  deadlines: ComplianceDeadline[];
  documentsByCase: Record<string, CaseDocument[]>;
  scribeDraftCount?: number;
  referenceDate?: string;
}): AutomationPipelineResult[] {
  const refIso = params.referenceDate ?? getTodayUtcIso();
  const {
    organisations,
    cases,
    policies,
    regulatoryUpdates,
    deadlines,
    documentsByCase,
    scribeDraftCount = 0,
  } = params;

  const risks: RiskItem[] = compileComplianceRisks(cases, policies, deadlines, refIso);
  const allDocs = Object.values(documentsByCase).flat();
  const realOrgs = organisations;
  const openCases = cases.filter((c) => c.status !== 'Resolved');
  const veritasRisks = risks.filter((r) => r.source === 'VERITAS');

  // Pipeline 1: VERITAS contradiction -> SENTINEL risk -> NEXUS review
  const p1Actions: AutomationActionSuggestion[] = openCases.slice(0, 2).map((c) => ({
    id: `act-p1-${c.id}`,
    pipelineId: 'veritas_to_sentinel_nexus',
    kind: 'inspect_case',
    label: `Review ${c.caseNumber}`,
    targetModule: 'veritas',
    caseId: c.id,
  }));
  if (veritasRisks.length > 0) {
    p1Actions.push({
      id: 'act-p1-sentinel',
      pipelineId: 'veritas_to_sentinel_nexus',
      kind: 'open_module',
      label: 'Open SENTINEL Risks',
      targetModule: 'sentinel',
    });
  }

  const pipeline1: AutomationPipelineResult = {
    id: 'veritas_to_sentinel_nexus',
    sequence: 'VERITAS → SENTINEL → NEXUS',
    title: 'Contradiction-to-Risk Review Pipeline',
    status: openCases.length > 0 ? 'action_required' : 'clear',
    summary:
      openCases.length > 0
        ? `${openCases.length} unresolved VERITAS finding${openCases.length === 1 ? '' : 's'} compiled into ${veritasRisks.length} active SENTINEL risk${veritasRisks.length === 1 ? '' : 's'} awaiting evidence or human approval.`
        : 'No unresolved VERITAS contradictions are currently feeding open risks.',
    evidenceLines: openCases
      .slice(0, 4)
      .map((c) => `${c.caseNumber} (${c.status}, ${c.dataOrigin.toUpperCase()}): ${c.title}`),
    humanGateRequired: openCases.length > 0,
    actions: p1Actions,
  };

  // Pipeline 2: REGULUS regulatory change -> CHRONOS deadline -> SENTINEL impact
  const pendingUpdates = regulatoryUpdates.filter(
    (u) => u.humanVerificationStatus !== 'dismissed'
  );
  const attentionPolicies = policies.filter((p) => p.status !== 'Compliant');
  const p2Actions: AutomationActionSuggestion[] = [];
  for (const upd of pendingUpdates.slice(0, 3)) {
    const proposedTitle = `Assess: ${upd.title.slice(0, 110)}`;
    if (!hasOpenDeadlineMatching(deadlines, upd.title.slice(0, 40))) {
      p2Actions.push({
        id: `act-p2-dl-${upd.id}`,
        pipelineId: 'regulus_to_chronos_sentinel',
        kind: 'create_deadline',
        label: `Schedule Review: ${upd.authority}`,
        targetModule: 'chronos',
        deadlinePayload: {
          title: proposedTitle,
          authority: upd.authority,
          jurisdiction: upd.jurisdiction || upd.country || 'India',
          dueDate: addDaysUtcIso(refIso, 14),
          deadlineType: 'suggested',
          notes: `Auto-proposed from REGULUS update (${upd.publicationDate}, ${upd.humanVerificationStatus}). ${upd.summary.slice(0, 420)}`,
          sourceUrl: upd.sourceUrl || undefined,
        },
      });
    }
  }
  p2Actions.push({
    id: 'act-p2-regulus',
    pipelineId: 'regulus_to_chronos_sentinel',
    kind: 'open_module',
    label: 'Open REGULUS Monitor',
    targetModule: 'regulus',
  });

  const pipeline2: AutomationPipelineResult = {
    id: 'regulus_to_chronos_sentinel',
    sequence: 'REGULUS → CHRONOS → SENTINEL',
    title: 'Regulatory Change-to-Deadline Pipeline',
    status:
      p2Actions.some((a) => a.kind === 'create_deadline') || attentionPolicies.length > 0
        ? 'action_required'
        : 'clear',
    summary: `${pendingUpdates.length} active monitored update${pendingUpdates.length === 1 ? '' : 's'} and ${attentionPolicies.length} non-compliant/review polic${attentionPolicies.length === 1 ? 'y' : 'ies'} linked to CHRONOS scheduling and SENTINEL exposure.`,
    evidenceLines: [
      ...pendingUpdates
        .slice(0, 2)
        .map((u) => `Update (${u.authority}): ${u.title} [${u.humanVerificationStatus}]`),
      ...attentionPolicies
        .slice(0, 2)
        .map((p) => `Policy ${p.code} (${p.status}, ${p.dataOrigin.toUpperCase()}): ${p.title}`),
    ],
    humanGateRequired: true,
    actions: p2Actions,
  };

  // Pipeline 3: ORACLE missing docs -> VAULT evidence tracker -> CHRONOS prep deadline
  const oracleTargetOrg = realOrgs[0];
  const eligibility = oracleTargetOrg
    ? evaluateEligibilityRules({
        entityName: oracleTargetOrg.name,
        primaryState: oracleTargetOrg.state || 'Karnataka',
        operatingStates: oracleTargetOrg.monitoredStates || [],
        entityType: (oracleTargetOrg.entityType as 'private_limited') || 'private_limited',
        industry: oracleTargetOrg.industry || 'General Commercial',
        annualTurnoverInr: oracleTargetOrg.annualTurnoverInr ?? 4_500_000,
        employeeCount: oracleTargetOrg.employeeCount ?? 12,
        interstateSupply: false,
        exportsGoods: Boolean(oracleTargetOrg.exportsGoods),
        handlesFood: Boolean(oracleTargetOrg.handlesFood),
        hasPhysicalPremises: oracleTargetOrg.hasPhysicalPremises ?? true,
        isManufacturing: false,
      })
    : [];

  const triggeredRules = eligibility.filter((r) => r.status === 'applicable');
  const missingDocEntries: Array<{ ruleName: string; authority: string; docLabel: string; portal: string }> = [];
  for (const rule of triggeredRules) {
    const matches = matchRequiredDocumentsAgainstVault(rule.requiredDocuments, allDocs);
    for (const m of matches) {
      if (!m.matched) {
        missingDocEntries.push({
          ruleName: rule.name,
          authority: rule.authority,
          docLabel: m.requiredLabel,
          portal: rule.officialPortal,
        });
      }
    }
  }

  const p3Actions: AutomationActionSuggestion[] = [];
  if (missingDocEntries.length > 0 && oracleTargetOrg) {
    const first = missingDocEntries[0];
    const dlTitle = `Collect evidence: ${first.docLabel.slice(0, 95)}`;
    if (!hasOpenDeadlineMatching(deadlines, first.docLabel.slice(0, 35))) {
      p3Actions.push({
        id: 'act-p3-dl-missing',
        pipelineId: 'oracle_to_vault_chronos',
        kind: 'create_deadline',
        label: `Track Missing Doc (${first.docLabel.slice(0, 26)}…)`,
        targetModule: 'chronos',
        deadlinePayload: {
          title: dlTitle,
          authority: first.authority,
          jurisdiction: `India (${oracleTargetOrg.state || 'Central'})`,
          dueDate: addDaysUtcIso(refIso, 21),
          deadlineType: 'target',
          notes: `Flagged by ORACLE→VAULT check for ${oracleTargetOrg.name}. Required under ${first.ruleName}; not yet matched in VAULT metadata.`,
          sourceUrl: first.portal,
        },
      });
    }
  }
  p3Actions.push(
    {
      id: 'act-p3-oracle',
      pipelineId: 'oracle_to_vault_chronos',
      kind: 'open_module',
      label: 'Open ORACLE',
      targetModule: 'oracle',
    },
    {
      id: 'act-p3-vault',
      pipelineId: 'oracle_to_vault_chronos',
      kind: 'open_module',
      label: 'Open VAULT',
      targetModule: 'vault',
    }
  );

  const pipeline3: AutomationPipelineResult = {
    id: 'oracle_to_vault_chronos',
    sequence: 'ORACLE → VAULT → CHRONOS',
    title: 'Eligibility Evidence-Gap Pipeline',
    status: !oracleTargetOrg
      ? 'monitoring'
      : missingDocEntries.length > 0
        ? 'action_required'
        : 'clear',
    summary: !oracleTargetOrg
      ? 'Create an organisation workspace in GENESIS to run automated ORACLE→VAULT document gap checks.'
      : missingDocEntries.length > 0
        ? `${missingDocEntries.length} required document${missingDocEntries.length === 1 ? '' : 's'} across ${triggeredRules.length} applicable registration${triggeredRules.length === 1 ? '' : 's'} for "${oracleTargetOrg.name}" not matched in VAULT.`
        : `All checked documents for "${oracleTargetOrg.name}" matched indexed VAULT metadata.`,
    evidenceLines: missingDocEntries
      .slice(0, 4)
      .map((e) => `Missing for ${e.ruleName}: ${e.docLabel}`),
    humanGateRequired: false,
    actions: p3Actions,
  };

  // Pipeline 4: SCRIBE extraction -> VERITAS consistency -> PRISM readiness
  const realReadiness = computeReadinessMetrics({
    cases,
    policies,
    documentsByCase,
    deadlines,
    realOnly: cases.some((c) => c.dataOrigin === 'real'),
    referenceDate: refIso,
  });

  const pipeline4: AutomationPipelineResult = {
    id: 'scribe_to_veritas_prism',
    sequence: 'SCRIBE → VERITAS → PRISM',
    title: 'Document Draft-to-Readiness Pipeline',
    status: scribeDraftCount > 0 || realReadiness.expiredDocsCount > 0 ? 'monitoring' : 'clear',
    summary: `${scribeDraftCount} SCRIBE draft${scribeDraftCount === 1 ? '' : 's'} indexed locally · ${allDocs.length} VAULT evidence record${allDocs.length === 1 ? '' : 's'} · PRISM readiness ${realReadiness.score === null ? 'N/A' : `${realReadiness.score}/100`} (${realReadiness.scope === 'real_only' ? 'real only' : 'demo preview'}).`,
    evidenceLines: [
      `Evidence coverage across scoped cases: ${realReadiness.evidenceCoveragePct}%`,
      `Active expired evidence items: ${realReadiness.expiredDocsCount} (−8 pts penalty each)`,
      `Open conflicts remaining: ${realReadiness.openConflictsCount}`,
    ],
    humanGateRequired: false,
    actions: [
      {
        id: 'act-p4-scribe',
        pipelineId: 'scribe_to_veritas_prism',
        kind: 'open_module',
        label: 'Open SCRIBE',
        targetModule: 'scribe',
      },
      {
        id: 'act-p4-prism',
        pipelineId: 'scribe_to_veritas_prism',
        kind: 'open_module',
        label: 'Open PRISM',
        targetModule: 'prism',
      },
    ],
  };

  // Pipeline 5: GENESIS profile -> ORACLE eligibility -> recommended active modules
  const recommendedModules: ModuleSlug[] = oracleTargetOrg
    ? ['oracle', 'regulus', 'atlas', 'veritas', 'vault', 'chronos', 'scribe', 'prism']
    : ['genesis', 'lexicon', 'oracle'];

  const pipeline5: AutomationPipelineResult = {
    id: 'genesis_to_oracle_modules',
    sequence: 'GENESIS → ORACLE → MODULES',
    title: 'Onboarding-to-Module Activation Pipeline',
    status: realOrgs.length === 0 ? 'action_required' : 'clear',
    summary:
      realOrgs.length === 0
        ? 'No saved organisation profile yet. Complete GENESIS onboarding to unlock tailored ORACLE eligibility and multi-org filtering.'
        : `${realOrgs.length} organisation workspace${realOrgs.length === 1 ? '' : 's'} active → ${triggeredRules.length} triggered registration${triggeredRules.length === 1 ? '' : 's'} routed to ${recommendedModules.length} core modules.`,
    evidenceLines:
      realOrgs.length > 0
        ? realOrgs
            .slice(0, 3)
            .map((o) => `${o.name} · ${o.state || o.jurisdiction} · ${o.industry}`)
        : ['Recommended starting path: GENESIS (voice/text onboarding) → ORACLE → ATLAS'],
    humanGateRequired: false,
    actions: [
      {
        id: 'act-p5-genesis',
        pipelineId: 'genesis_to_oracle_modules',
        kind: 'open_module',
        label: realOrgs.length === 0 ? 'Launch GENESIS Onboarding' : 'Manage Profiles',
        targetModule: 'genesis',
      },
      {
        id: 'act-p5-atlas',
        pipelineId: 'genesis_to_oracle_modules',
        kind: 'open_module',
        label: 'Compare States (ATLAS)',
        targetModule: 'atlas',
      },
    ],
  };

  return [pipeline1, pipeline2, pipeline3, pipeline4, pipeline5];
}

/**
 * Lists actionable blockers that contribute to PRISM readiness deductions so users
 * can simulate the exact readiness impact of legitimately resolving each item.
 */
export function listReadinessWhatIfBlockers(params: {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  documentsByCase: Record<string, CaseDocument[]>;
  deadlines: ComplianceDeadline[];
  realOnly: boolean;
  referenceDate?: string;
}): { baseline: ReadinessMetrics; blockers: ReadinessWhatIfBlocker[] } {
  const refIso = params.referenceDate ?? getTodayUtcIso();
  const baseline = computeReadinessMetrics({ ...params, referenceDate: refIso });
  const blockers: ReadinessWhatIfBlocker[] = [];

  if (baseline.score === null) {
    return { baseline, blockers };
  }

  const scopedCases = params.realOnly
    ? params.cases.filter((c) => c.dataOrigin === 'real')
    : params.cases;
  const scopedPolicies = params.realOnly
    ? params.policies.filter((p) => p.dataOrigin === 'real')
    : params.policies;
  const scopedDeadlines = params.realOnly
    ? params.deadlines.filter((d) => d.dataOrigin === 'real')
    : params.deadlines;

  for (const c of scopedCases) {
    if (c.status === 'Resolved') continue;
    const simulatedCases = params.cases.map((x) =>
      x.id === c.id ? { ...x, status: 'Resolved' as const, isApproved: true } : x
    );
    const next = computeReadinessMetrics({
      ...params,
      cases: simulatedCases,
      referenceDate: refIso,
    });
    const gain = (next.score ?? baseline.score) - baseline.score;
    blockers.push({
      id: `wi-case-${c.id}`,
      source: 'VERITAS',
      label: `${c.caseNumber}: ${c.title}`,
      detail: `Current status: ${c.status}${c.validityStatus === 'expired' ? ' · Expired evidence (−8 pt penalty)' : ''}`,
      dataOrigin: c.dataOrigin,
      projectedGainPts: Math.max(0, gain),
      kind: 'case_resolve',
      entityId: c.id,
    });
  }

  for (const p of scopedPolicies) {
    if (p.status === 'Compliant') continue;
    const simulatedPolicies = params.policies.map((x) =>
      x.id === p.id ? { ...x, status: 'Compliant' as const, nextReviewDate: addDaysUtcIso(refIso, 90) } : x
    );
    const next = computeReadinessMetrics({
      ...params,
      policies: simulatedPolicies,
      referenceDate: refIso,
    });
    const gain = (next.score ?? baseline.score) - baseline.score;
    blockers.push({
      id: `wi-pol-${p.id}`,
      source: 'REGULUS',
      label: `${p.code}: ${p.title}`,
      detail: `Status: ${p.status} · Next review: ${p.nextReviewDate || 'Unset'}`,
      dataOrigin: p.dataOrigin,
      projectedGainPts: Math.max(0, gain),
      kind: 'policy_comply',
      entityId: p.id,
    });
  }

  for (const d of scopedDeadlines) {
    if (d.status !== 'open') continue;
    if (d.dueDate >= refIso) continue;
    const simulatedDeadlines = params.deadlines.map((x) =>
      x.id === d.id ? { ...x, status: 'completed' as const } : x
    );
    const next = computeReadinessMetrics({
      ...params,
      deadlines: simulatedDeadlines,
      referenceDate: refIso,
    });
    const gain = (next.score ?? baseline.score) - baseline.score;
    blockers.push({
      id: `wi-dl-${d.id}`,
      source: 'CHRONOS',
      label: d.title,
      detail: `Overdue since ${d.dueDate} (${d.authority})`,
      dataOrigin: d.dataOrigin,
      projectedGainPts: Math.max(0, gain),
      kind: 'deadline_complete',
      entityId: d.id,
    });
  }

  blockers.sort((a, b) => b.projectedGainPts - a.projectedGainPts);
  return { baseline, blockers };
}

/**
 * Computes version chains for VAULT documents grouped by (caseId, docRole)
 * so UI can clearly distinguish latest versions from superseded prior uploads.
 */
export function buildDocumentVersionChains(
  documentsByCase: Record<string, CaseDocument[]>
): DocumentVersionChain[] {
  const buckets = new Map<string, CaseDocument[]>();
  for (const [caseId, docs] of Object.entries(documentsByCase)) {
    for (const doc of docs) {
      const key = `${caseId}::${doc.docRole}`;
      const list = buckets.get(key) ?? [];
      list.push(doc);
      buckets.set(key, list);
    }
  }

  const chains: DocumentVersionChain[] = [];
  for (const [chainKey, docs] of buckets) {
    const sorted = [...docs].sort((a, b) => b.version - a.version);
    const latest = sorted[0];
    const versionById: Record<string, { isLatest: boolean; versionCount: number; chainLabel: string }> = {};
    const orderedLabels = [...docs]
      .sort((a, b) => a.version - b.version)
      .map((d) => `v${d.version}`)
      .join(' → ');

    for (const d of sorted) {
      versionById[d.id] = {
        isLatest: d.id === latest.id,
        versionCount: sorted.length,
        chainLabel: orderedLabels,
      };
    }

    chains.push({
      chainKey,
      caseId: latest.caseId,
      docRole: latest.docRole,
      latestDocId: latest.id,
      latestVersion: latest.version,
      versionCount: sorted.length,
      versionById,
    });
  }
  return chains;
}
