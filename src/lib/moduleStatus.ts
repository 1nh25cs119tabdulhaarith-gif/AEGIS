import {
  classifyDeadlineUrgency,
  compileComplianceRisks,
  computeReadinessMetrics,
  evaluateEligibilityRules,
  matchRequiredDocumentsAgainstVault,
} from './complianceEngine.ts';
import { isPolicyPotentiallyOutdated } from './veritasEngine.ts';
import type { ModuleSlug } from './modules.ts';
import type {
  BusinessProfileInput,
  CaseDocument,
  ComplianceDeadline,
  EntityStructure,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  ResearchRecord,
  VeritasCase,
} from '../types/aegis.ts';

export const SCRIBE_DRAFT_STORAGE_KEY = 'aegis_scribe_draft_history_v1';
export const NEXUS_WORKFLOW_STORAGE_KEY = 'aegis_nexus_workflows_v1';

export interface NexusStoredSummary {
  workflowCount: number;
  totalStages: number;
  completedStages: number;
  readyStages: number;
  blockedStages: number;
}

export type ModuleStateLabel = 'Clear' | 'Action Pending' | 'Blocked' | 'Setup Required';

export interface ModuleStatusSummary {
  id: ModuleSlug;
  number: string;
  name: string;
  metricUnit: string;
  total: number;
  completed: number;
  pending: number;
  notApplicable: number;
  blocked: number;
  cardMetric: string;
  itemBlockers: string[];
  externalConstraints: string[];
  blockerReasons: string[];
  stateLabel: ModuleStateLabel;
}

export function readLocalScribeDraftCount(): number {
  if (typeof localStorage === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(SCRIBE_DRAFT_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? Math.min(parsed.length, 10) : 0;
  } catch {
    return 0;
  }
}

export function readLocalNexusSummary(): NexusStoredSummary {
  const defaultSummary: NexusStoredSummary = {
    workflowCount: 1,
    totalStages: 6,
    completedStages: 0,
    readyStages: 1,
    blockedStages: 5,
  };
  if (typeof localStorage === 'undefined') return defaultSummary;
  try {
    const raw = localStorage.getItem(NEXUS_WORKFLOW_STORAGE_KEY);
    if (!raw) return defaultSummary;
    const parsed = JSON.parse(raw) as Array<{
      stages?: Array<{ status?: string }>;
    }>;
    if (!Array.isArray(parsed) || parsed.length === 0) return defaultSummary;
    let totalStages = 0;
    let completedStages = 0;
    let readyStages = 0;
    let blockedStages = 0;
    for (const wf of parsed) {
      const stages = Array.isArray(wf.stages) ? wf.stages : [];
      totalStages += stages.length;
      for (const s of stages) {
        if (s.status === 'approved') completedStages += 1;
        else if (s.status === 'ready') readyStages += 1;
        else blockedStages += 1;
      }
    }
    return {
      workflowCount: parsed.length,
      totalStages,
      completedStages,
      readyStages,
      blockedStages,
    };
  } catch {
    return defaultSummary;
  }
}

function buildOrgOracleProfile(org?: Organisation): BusinessProfileInput {
  return {
    entityName: org?.name || '',
    primaryState: org?.state || 'Karnataka',
    operatingStates: org?.monitoredStates?.filter((s) => s !== org?.state) || [],
    entityType: (org?.entityType as EntityStructure) || 'private_limited',
    industry: org?.industry || 'Commercial Real Estate / Retail',
    annualTurnoverInr:
      typeof org?.annualTurnoverInr === 'number' ? org.annualTurnoverInr : 4_500_000,
    employeeCount: typeof org?.employeeCount === 'number' ? org.employeeCount : 12,
    interstateSupply: false,
    exportsGoods: Boolean(org?.exportsGoods),
    handlesFood: Boolean(org?.handlesFood),
    hasPhysicalPremises: org?.hasPhysicalPremises ?? true,
    isManufacturing: false,
  };
}

function deriveStateLabel(params: {
  total: number;
  completed: number;
  pending: number;
  blocked: number;
}): ModuleStateLabel {
  if (params.blocked > 0) return 'Blocked';
  if (params.pending > 0) return 'Action Pending';
  if (params.total === 0 && params.completed === 0) return 'Setup Required';
  return 'Clear';
}

export interface ModuleStatusInput {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  researchRecords: ResearchRecord[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  deadlines: ComplianceDeadline[];
  documentsByCase: Record<string, CaseDocument[]>;
  organisations: Organisation[];
  signedIn: boolean;
  scribeDraftCount: number;
  nexusSummary: NexusStoredSummary;
  referenceDate?: string;
}

/**
 * Pure, reconciled status calculator for all 12 rotating AEGIS modules.
 * Guarantees two invariants on every module row:
 *   1. completed + pending + notApplicable === total
 *   2. blocked <= pending
 * Separates item-level blockers from platform/external constraints.
 * Never hides, deletes, or silently resolves pending or blocked records.
 */
export function computeAllModuleStatuses(input: ModuleStatusInput): ModuleStatusSummary[] {
  const {
    cases,
    policies,
    researchRecords,
    regulatoryUpdates,
    deadlines,
    documentsByCase,
    organisations,
    signedIn,
    scribeDraftCount,
    nexusSummary,
    referenceDate,
  } = input;

  const allDocs = Object.values(documentsByCase).flat();
  const realCases = cases.filter((c) => c.dataOrigin === 'real');
  const demoCases = cases.filter((c) => c.dataOrigin === 'demo');

  // 01 REGULUS (policies + regulatory updates; dismissed updates tracked in notApplicable)
  const regCompletedPol = policies.filter((p) => p.status === 'Compliant').length;
  const regPendingPol = policies.filter((p) => p.status !== 'Compliant').length;
  const regVerifiedUpdates = regulatoryUpdates.filter(
    (u) => u.humanVerificationStatus === 'verified'
  ).length;
  const regPendingUpdates = regulatoryUpdates.filter(
    (u) => u.humanVerificationStatus === 'pending_human_review'
  ).length;
  const regDismissedUpdates = regulatoryUpdates.filter(
    (u) => u.humanVerificationStatus === 'dismissed'
  ).length;
  const regDemoOpen = policies.filter(
    (p) => p.dataOrigin === 'demo' && p.status !== 'Compliant'
  ).length;
  const regOutdated = policies.filter((p) =>
    isPolicyPotentiallyOutdated(p.nextReviewDate, referenceDate)
  ).length;
  const regTotal = policies.length + regulatoryUpdates.length;
  const regCompleted = regCompletedPol + regVerifiedUpdates;
  const regPending = regPendingPol + regPendingUpdates;
  const regBlocked = Math.min(regPending, regDemoOpen + regPendingUpdates);
  const regItemBlockers: string[] = [];
  if (regDemoOpen > 0) {
    regItemBlockers.push(`${regDemoOpen} demo policy record(s) are read-only reference fixtures`);
  }
  if (regPendingUpdates > 0) {
    regItemBlockers.push(`${regPendingUpdates} live regulatory update(s) await human verification`);
  }
  if (regOutdated > 0) {
    regItemBlockers.push(`${regOutdated} policy review date(s) overdue — re-check official source`);
  }
  const regExternal: string[] = [];
  if (!signedIn) {
    regExternal.push('Sign in required to save new policies or live updates to Firestore');
  }
  regExternal.push('Live source scanning requires active Gemini API quota (Google Search grounding)');

  // 02 VERITAS (cases)
  const vResolved = cases.filter((c) => c.status === 'Resolved').length;
  const vPending = cases.filter((c) => c.status !== 'Resolved').length;
  const vDemoOpen = demoCases.filter((c) => c.status !== 'Resolved').length;
  const vRealAwaitingApproval = realCases.filter((c) => c.status === 'Under Review').length;
  const vRealNeedsEvidence = realCases.filter(
    (c) =>
      c.status === 'Pending' ||
      c.status === 'Needs More Evidence' ||
      c.status === 'Rejected'
  ).length;
  const vBlocked = Math.min(vPending, vDemoOpen + vRealAwaitingApproval);
  const vItemBlockers: string[] = [];
  if (vDemoOpen > 0) {
    vItemBlockers.push(`${vDemoOpen} demo case(s) are read-only reference fixtures awaiting real replacement`);
  }
  if (vRealAwaitingApproval > 0) {
    vItemBlockers.push(`${vRealAwaitingApproval} real case(s) under review await human admin approval`);
  }
  if (vRealNeedsEvidence > 0) {
    vItemBlockers.push(`${vRealNeedsEvidence} real case(s) require supporting evidence upload`);
  }
  const vExternal: string[] = [];
  if (!signedIn) {
    vExternal.push('Sign in required to create, update, or approve real VERITAS cases');
  }

  // 03 SCRIBE (browser-local drafts)
  const scribeTotal = Math.max(0, scribeDraftCount);
  const scribeExternal: string[] = [
    'Draft history stored in browser localStorage only (not synced to Firestore)',
    'AI drafting requires Gemini API quota; deterministic local template remains available offline',
  ];

  // 04 ATLAS (saved state-comparison snapshots)
  const atlasSnapshots = researchRecords.filter((r) => r.query.startsWith('[ATLAS]')).length;
  const atlasExternal: string[] = [];
  if (!signedIn) {
    atlasExternal.push('Sign in required to persist state-comparison snapshots to Firestore');
  }
  atlasExternal.push('Live state comparison uses Gemini web-search grounding');

  // 05 CHRONOS (deadlines; dismissed tracked in notApplicable)
  const dlUrgency = classifyDeadlineUrgency(deadlines, referenceDate);
  const chronosTotal = deadlines.length;
  const chronosCompleted = dlUrgency.completedCount;
  const chronosPending = dlUrgency.openCount;
  const chronosNotApplicable = dlUrgency.dismissedCount;
  const chronosBlocked = Math.min(chronosPending, dlUrgency.overdue.length);
  const chronosItemBlockers: string[] = [];
  if (dlUrgency.overdue.length > 0) {
    chronosItemBlockers.push(`${dlUrgency.overdue.length} deadline(s) overdue — filing completion required`);
  }
  const chronosExternal: string[] = [];
  if (!signedIn) {
    chronosExternal.push('Sign in required to persist and update compliance deadlines');
  }
  chronosExternal.push('External email/SMS push requires a notification provider (.ics export active)');

  // 06 SENTINEL (compiled active risks — all open risks are pending until resolved at source)
  const risks = compileComplianceRisks(cases, policies, deadlines, referenceDate);
  const highRisks = risks.filter((r) => r.severity === 'high').length;
  const sentinelItemBlockers: string[] = [];
  if (highRisks > 0) {
    sentinelItemBlockers.push(`${highRisks} high-severity risk(s) derived from unresolved VERITAS/REGULUS/CHRONOS records`);
  }
  if (risks.some((r) => r.dataOrigin === 'demo')) {
    sentinelItemBlockers.push('Includes risks derived from read-only demo fixtures');
  }

  // 07 ORACLE (9 statutory rules; not_triggered tracked in notApplicable so math reconciles 100%)
  const oracleRules = evaluateEligibilityRules(buildOrgOracleProfile(organisations[0]));
  const oracleTriggered = oracleRules.filter((r) => r.status !== 'not_triggered');
  const oracleNotTriggered = oracleRules.length - oracleTriggered.length;
  let oracleMatchedRules = 0;
  let oracleMissingRules = 0;
  let oracleMissingDocsTotal = 0;
  for (const rule of oracleTriggered) {
    const matches = matchRequiredDocumentsAgainstVault(rule.requiredDocuments, allDocs);
    const missingCount = matches.filter((m) => !m.matched).length;
    oracleMissingDocsTotal += missingCount;
    if (matches.length > 0 && missingCount === 0) {
      oracleMatchedRules += 1;
    } else {
      oracleMissingRules += 1;
    }
  }
  const oraclePending = oracleTriggered.length - oracleMatchedRules;
  const oracleBlocked = Math.min(oraclePending, oracleMissingRules);
  const oracleItemBlockers: string[] = [];
  if (oracleMissingDocsTotal > 0) {
    oracleItemBlockers.push(
      `${oracleMissingRules} triggered rule(s) missing ${oracleMissingDocsTotal} required document match(es) in VAULT`
    );
  }
  const oracleExternal: string[] = [];
  if (organisations.length === 0) {
    oracleExternal.push('No saved organisation profile yet — using editable defaults until GENESIS profile is saved');
  }

  // 08 NEXUS (sequential multi-stage workflow)
  const nexusTotal = nexusSummary.totalStages;
  const nexusCompleted = Math.min(nexusTotal, nexusSummary.completedStages);
  const nexusPending = Math.max(0, nexusTotal - nexusCompleted);
  const nexusBlocked = Math.min(nexusPending, nexusSummary.blockedStages);
  const nexusItemBlockers: string[] = [];
  if (nexusBlocked > 0) {
    nexusItemBlockers.push(`${nexusBlocked} stage(s) gated behind prerequisite workflow steps`);
  }
  if (realCases.filter((c) => c.status !== 'Resolved').length > 0) {
    nexusItemBlockers.push('VERITAS gate has unresolved real case(s)');
  }
  const nexusExternal: string[] = [
    'Workflow checklist persisted in browser localStorage (no cross-device Firestore sync)',
  ];

  // 09 LEXICON (8 Indian language capabilities ready)
  const lexiconExternal: string[] = [
    'Live microphone capture requires user hardware/browser permission & Gemini API quota for transcription/chat',
  ];

  // 10 PRISM (cases + policies tracked in readiness posture)
  const readiness = computeReadinessMetrics({
    cases,
    policies,
    documentsByCase,
    deadlines,
    realOnly: signedIn && realCases.length > 0,
    referenceDate,
  });
  const prismTotal = readiness.casesTotal + readiness.policiesTotal;
  const prismCompleted = readiness.casesResolved + readiness.policiesCompliant;
  const prismPending =
    readiness.openConflictsCount +
    Math.max(0, readiness.policiesTotal - readiness.policiesCompliant);
  const prismBlocked = Math.min(prismPending, readiness.expiredDocsCount);
  const prismItemBlockers: string[] = [];
  if (readiness.expiredDocsCount > 0) {
    prismItemBlockers.push(`${readiness.expiredDocsCount} active expired document(s) penalising readiness score`);
  }
  const prismExternal: string[] = [];
  if (readiness.score === null) {
    prismExternal.push('No real Firestore records yet — real-only score intentionally stays N/A');
  }

  // 11 VAULT (indexed documents: real = completed, read-only demo = pending; storage note is external)
  const realDocsCount = Object.entries(documentsByCase)
    .filter(([caseId]) => !caseId.startsWith('demo-'))
    .reduce((sum, [, list]) => sum + list.length, 0);
  const demoDocsCount = Math.max(0, allDocs.length - realDocsCount);
  const vaultItemBlockers: string[] = [];
  if (demoDocsCount > 0) {
    vaultItemBlockers.push(`${demoDocsCount} demo fixture file record(s) awaiting real evidence uploads`);
  }
  const vaultExternal: string[] = [
    'Metadata & SHA-256 hashes indexed in Firestore; raw binary PDF/image bytes require Firebase Storage provisioning',
  ];

  // 12 GENESIS (minimum 1 organisation workspace required so pending never exceeds total)
  const genesisTotal = Math.max(1, organisations.length);
  const genesisCompleted = organisations.length;
  const genesisPending = Math.max(0, genesisTotal - genesisCompleted);
  const genesisBlocked = genesisPending > 0 && !signedIn ? 1 : 0;
  const genesisItemBlockers: string[] = [];
  if (genesisPending > 0 && signedIn) {
    genesisItemBlockers.push('No organisation workspace saved yet — awaiting business profile input');
  } else if (genesisBlocked > 0) {
    genesisItemBlockers.push('Workspace creation paused until Google Sign-In');
  }
  const genesisExternal: string[] = [];
  if (!signedIn) {
    genesisExternal.push('Sign in required to create and persist organisation workspaces');
  }

  const build = (
    id: ModuleSlug,
    number: string,
    name: string,
    metricUnit: string,
    total: number,
    completed: number,
    pending: number,
    notApplicable: number,
    blocked: number,
    cardMetric: string,
    itemBlockers: string[],
    externalConstraints: string[]
  ): ModuleStatusSummary => ({
    id,
    number,
    name,
    metricUnit,
    total,
    completed,
    pending,
    notApplicable,
    blocked,
    cardMetric,
    itemBlockers,
    externalConstraints,
    blockerReasons: [...itemBlockers, ...externalConstraints],
    stateLabel: deriveStateLabel({ total, completed, pending, blocked }),
  });

  return [
    build(
      'regulus',
      '01',
      'REGULUS',
      'items',
      regTotal,
      regCompleted,
      regPending,
      regDismissedUpdates,
      regBlocked,
      `${regTotal} items · ${regPending} pending`,
      regItemBlockers,
      regExternal
    ),
    build(
      'veritas',
      '02',
      'VERITAS',
      'cases',
      cases.length,
      vResolved,
      vPending,
      0,
      vBlocked,
      `${vResolved}/${cases.length} resolved · ${vPending} open`,
      vItemBlockers,
      vExternal
    ),
    build(
      'scribe',
      '03',
      'SCRIBE',
      'drafts',
      scribeTotal,
      scribeTotal,
      0,
      0,
      0,
      scribeTotal > 0 ? `${scribeTotal} local draft${scribeTotal === 1 ? '' : 's'}` : '0 drafts · ready',
      [],
      scribeExternal
    ),
    build(
      'atlas',
      '04',
      'ATLAS',
      'comparisons',
      atlasSnapshots,
      atlasSnapshots,
      0,
      0,
      0,
      atlasSnapshots > 0 ? `${atlasSnapshots} saved comparison${atlasSnapshots === 1 ? '' : 's'}` : '0 saved · ready',
      [],
      atlasExternal
    ),
    build(
      'chronos',
      '05',
      'CHRONOS',
      'deadlines',
      chronosTotal,
      chronosCompleted,
      chronosPending,
      chronosNotApplicable,
      chronosBlocked,
      chronosTotal === 0
        ? '0 deadlines'
        : dlUrgency.overdue.length > 0
          ? `${chronosPending} open · ${dlUrgency.overdue.length} overdue`
          : `${chronosCompleted}/${chronosTotal - chronosNotApplicable} done`,
      chronosItemBlockers,
      chronosExternal
    ),
    build(
      'sentinel',
      '06',
      'SENTINEL',
      'risks',
      risks.length,
      0,
      risks.length,
      0,
      highRisks,
      `${risks.length} risk${risks.length === 1 ? '' : 's'} · ${highRisks} high`,
      sentinelItemBlockers,
      []
    ),
    build(
      'oracle',
      '07',
      'ORACLE',
      'rules',
      oracleRules.length,
      oracleMatchedRules,
      oraclePending,
      oracleNotTriggered,
      oracleBlocked,
      `${oracleTriggered.length}/${oracleRules.length} active · ${oracleMissingDocsTotal} docs missing`,
      oracleItemBlockers,
      oracleExternal
    ),
    build(
      'nexus',
      '08',
      'NEXUS',
      'stages',
      nexusTotal,
      nexusCompleted,
      nexusPending,
      0,
      nexusBlocked,
      `${nexusCompleted}/${nexusTotal} stages · ${nexusSummary.readyStages} ready`,
      nexusItemBlockers,
      nexusExternal
    ),
    build(
      'lexicon',
      '09',
      'LEXICON',
      'languages',
      8,
      8,
      0,
      0,
      0,
      '8 Indian languages',
      [],
      lexiconExternal
    ),
    build(
      'prism',
      '10',
      'PRISM',
      'checks',
      prismTotal,
      prismCompleted,
      prismPending,
      0,
      prismBlocked,
      readiness.score === null ? 'Real-only: N/A' : `Score ${readiness.score}/100`,
      prismItemBlockers,
      prismExternal
    ),
    build(
      'vault',
      '11',
      'VAULT',
      'files',
      allDocs.length,
      realDocsCount,
      demoDocsCount,
      0,
      0,
      `${allDocs.length} files · ${realDocsCount} real`,
      vaultItemBlockers,
      vaultExternal
    ),
    build(
      'genesis',
      '12',
      'GENESIS',
      'workspaces',
      genesisTotal,
      genesisCompleted,
      genesisPending,
      0,
      genesisBlocked,
      `${organisations.length} workspace${organisations.length === 1 ? '' : 's'}`,
      genesisItemBlockers,
      genesisExternal
    ),
  ];
}
