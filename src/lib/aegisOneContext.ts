import { runGlobalSearch, type GlobalSearchData } from './globalSearch';
import { MODULE_ACCESS_NOTES, ROLE_DEFINITIONS, hasPermission } from './rbac';
import { sanitizeHttpUrl } from './urlSafety';
import type { ModuleStatusSummary } from './moduleStatus';
import type { AegisRole } from '../types/aegis';
import type { AegisOneRetrievedRecord } from './aegisOneTypes';

export interface AegisOneModuleContextPacket {
  authorizedModules: string[];
  restrictedModules: string[];
  retrievedRecords: AegisOneRetrievedRecord[];
  verifiedContextUrls: string[];
  scopedWorkspaceContext: string;
  realRecordsCount: number;
  demoRecordsCount: number;
  activeModulePromptHints: string[];
}

const MODULE_PROMPT_HINTS: Record<string, string[]> = {
  regulus: [
    'Summarize unverified regulatory updates and compare impact across my organisations.',
    'Check which policies need review and propose follow-up deadlines.',
  ],
  veritas: [
    'Explain open VERITAS contradictions and list exact missing corroborating evidence.',
    'Summarize cases waiting for human approval and draft recommended next steps.',
  ],
  chronos: [
    'Identify overdue and upcoming deadlines in the next 14 days and prioritize risks.',
    'Check which open filings still lack supporting evidence in VAULT.',
  ],
  sentinel: [
    'Triage high-severity compliance risks across all 12 modules and suggest mitigations.',
    'List items needing immediate executive escalation.',
  ],
  atlas: [
    'Compare compliance obligations for expanding from Karnataka to Maharashtra.',
    'Highlight reusable documents and state-specific gaps before expansion.',
  ],
  oracle: [
    'Review which statutory registrations may apply to our active organisation profile.',
    'Identify missing business attributes needed to verify eligibility.',
  ],
  scribe: [
    'Recommend which compliance addendum or clarification letter should be drafted next.',
    'List verified facts from VERITAS/REGULUS to cite in our draft.',
  ],
  nexus: [
    'Outline the safest cross-module workflow gate sequence for our open alerts.',
    'Which approvals block our NEXUS workflow right now?',
  ],
  vault: [
    'Check evidence coverage and identify cases lacking SHA-256 archived proof.',
    'Summarize which records are verified real data vs demo seeds.',
  ],
  prism: [
    'Explain our current PRISM audit-readiness score and top 3 actions to raise it.',
    'Show how overdue deadlines and open cases affect readiness.',
  ],
  genesis: [
    'Review what onboarding details are missing from our organisation profile.',
    'Which modules should I run immediately after updating our profile?',
  ],
  lexicon: [
    'Summarize urgent compliance actions in plain language for our leadership team.',
    'Give me a briefing of today’s overdue filings and regulatory changes.',
  ],
};

export function getModulePromptHints(activeModule: string): string[] {
  const key = activeModule.toLowerCase();
  return (
    MODULE_PROMPT_HINTS[key] || [
      'What are my highest-priority compliance risks, contradictions, and overdue deadlines right now?',
      'Coordinate Regulatory, Compliance, Risk, and Document agents for an executive status brief.',
      'Which pending actions require human approval across all 12 modules?',
    ]
  );
}

export function resolveRoleModuleAccess(
  role: AegisRole,
  isPlatformAdmin = false
): { authorizedModules: string[]; restrictedModules: string[] } {
  const roleLevel = isPlatformAdmin ? 100 : (ROLE_DEFINITIONS[role]?.level ?? 20);
  const authorizedModules: string[] = [];
  const restrictedModules: string[] = [];

  for (const [slug, meta] of Object.entries(MODULE_ACCESS_NOTES)) {
    const requiredLevel = ROLE_DEFINITIONS[meta.minRole]?.level ?? 20;
    if (roleLevel >= requiredLevel) {
      authorizedModules.push(slug);
    } else {
      restrictedModules.push(slug);
    }
  }

  return { authorizedModules, restrictedModules };
}

/**
 * Builds an RBAC-filtered, cross-module intelligence packet using deterministic search retrieval.
 * Unauthorized module records (e.g., restricted audit logs for employees) are stripped before
 * leaving the client so the AI orchestrator never receives disallowed records.
 */
export function buildAegisOneContextPacket(params: {
  question: string;
  activeModule: string;
  orgId: string;
  userRole: AegisRole;
  isPlatformAdmin: boolean;
  data: GlobalSearchData;
  moduleStatuses?: ModuleStatusSummary[];
  fallbackWorkspaceContext?: string;
}): AegisOneModuleContextPacket {
  const { authorizedModules, restrictedModules } = resolveRoleModuleAccess(
    params.userRole,
    params.isPlatformAdmin
  );
  const restrictedSet = new Set(restrictedModules.map((m) => m.toLowerCase()));
  const canViewAudit = hasPermission(params.userRole, 'viewAuditTrail', params.isPlatformAdmin);

  // Strip restricted data collections before cross-module retrieval
  const sanitizedData: GlobalSearchData = {
    organisations: params.data.organisations,
    policies: params.data.policies,
    researchRecords: params.data.researchRecords,
    regulatoryUpdates: params.data.regulatoryUpdates,
    deadlines: params.data.deadlines,
    cases: restrictedSet.has('veritas') ? [] : params.data.cases,
    documentsByCase: restrictedSet.has('archive') ? {} : params.data.documentsByCase,
    risks: restrictedSet.has('sentinel') ? [] : params.data.risks,
    systemAuditLogs: canViewAudit ? params.data.systemAuditLogs : [],
    auditsByCase: canViewAudit ? params.data.auditsByCase : {},
    regulusAuditLogs: canViewAudit ? params.data.regulusAuditLogs : [],
  };

  const searchHits = runGlobalSearch(params.question, sanitizedData, {
    orgId: params.orgId,
  }).slice(0, 10);

  const urlSet = new Set<string>();
  const retrievedRecords: AegisOneRetrievedRecord[] = searchHits.map((hit) => {
    let sourceUrl = '';
    if (hit.category === 'policy' && hit.entityId) {
      const p = sanitizedData.policies.find((x) => x.id === hit.entityId);
      sourceUrl = sanitizeHttpUrl(p?.sourceUrl);
    } else if (hit.category === 'regulatory_update' && hit.entityId) {
      const u = sanitizedData.regulatoryUpdates.find((x) => x.id === hit.entityId);
      sourceUrl = sanitizeHttpUrl(u?.sourceUrl);
    } else if (hit.category === 'deadline' && hit.entityId) {
      const d = sanitizedData.deadlines.find((x) => x.id === hit.entityId);
      sourceUrl = sanitizeHttpUrl(d?.sourceUrl);
    } else if (hit.category === 'research' && hit.entityId) {
      const r = sanitizedData.researchRecords.find((x) => x.id === hit.entityId);
      sourceUrl = sanitizeHttpUrl(r?.citationUrls?.[0]);
    }
    if (sourceUrl) urlSet.add(sourceUrl);

    return {
      id: hit.id,
      category: hit.category,
      title: hit.title.slice(0, 120),
      module: hit.targetModule,
      dataOrigin: hit.dataOrigin,
      entityId: hit.entityId,
      snippet: (hit.snippet || hit.subtitle || '').slice(0, 160),
      ...(sourceUrl ? { sourceUrl } : {}),
    };
  });

  // Also allowlist verified URLs from active policies, updates, and deadlines (bounded).
  for (const p of sanitizedData.policies.slice(0, 10)) {
    const u = sanitizeHttpUrl(p.sourceUrl);
    if (u) urlSet.add(u);
  }
  for (const upd of sanitizedData.regulatoryUpdates.slice(0, 10)) {
    const u = sanitizeHttpUrl(upd.sourceUrl);
    if (u) urlSet.add(u);
  }
  for (const dl of sanitizedData.deadlines.slice(0, 10)) {
    const u = sanitizeHttpUrl(dl.sourceUrl);
    if (u) urlSet.add(u);
  }

  const realCases = sanitizedData.cases.filter((c) => c.dataOrigin === 'real');
  const demoCases = sanitizedData.cases.filter((c) => c.dataOrigin === 'demo');
  const realPolicies = sanitizedData.policies.filter((p) => p.dataOrigin === 'real');
  const demoPolicies = sanitizedData.policies.filter((p) => p.dataOrigin === 'demo');
  const realDeadlines = sanitizedData.deadlines.filter((d) => d.dataOrigin === 'real');
  const demoDeadlines = sanitizedData.deadlines.filter((d) => d.dataOrigin === 'demo');

  const lines: string[] = [];
  lines.push(
    `Role: ${params.userRole} | Authorized Modules: ${authorizedModules.length} | Restricted: ${restrictedModules.join(', ') || 'none'}`
  );

  if (sanitizedData.organisations.length > 0) {
    lines.push(
      `Organisations (${sanitizedData.organisations.length}): ${sanitizedData.organisations
        .slice(0, 5)
        .map((o) => `${o.name} [${o.state || o.jurisdiction}, ${o.industry}]`)
        .join('; ')}`
    );
  }

  if (!restrictedSet.has('veritas')) {
    const openCases = sanitizedData.cases.filter((c) => c.status !== 'Resolved');
    lines.push(
      `VERITAS Cases: ${sanitizedData.cases.length} total (${realCases.length} real, ${demoCases.length} demo; ${openCases.length} open)`
    );
    for (const c of openCases.slice(0, 5)) {
      lines.push(
        `  - [${c.dataOrigin}] ${c.caseNumber} (${c.severity}, ${c.status}): ${c.title} | ${c.claimValue} vs ${c.evidenceValue} | id=${c.id}`
      );
    }
  } else {
    lines.push('VERITAS Cases: [RESTRICTED by RBAC policy]');
  }

  lines.push(
    `REGULUS Policies: ${sanitizedData.policies.length} (${realPolicies.length} real, ${demoPolicies.length} demo) | Updates: ${sanitizedData.regulatoryUpdates.length}`
  );
  for (const u of sanitizedData.regulatoryUpdates.slice(0, 4)) {
    lines.push(
      `  - [${u.dataOrigin}] Update (${u.humanVerificationStatus}): ${u.title} (${u.authority}) | id=${u.id}`
    );
  }

  const openDeadlines = sanitizedData.deadlines.filter((d) => d.status === 'open');
  lines.push(
    `CHRONOS Deadlines: ${sanitizedData.deadlines.length} (${realDeadlines.length} real, ${demoDeadlines.length} demo; ${openDeadlines.length} open)`
  );
  for (const d of openDeadlines.slice(0, 5)) {
    lines.push(
      `  - [${d.dataOrigin}] ${d.dueDate} (${d.deadlineType}): ${d.title} — ${d.authority} | id=${d.id}`
    );
  }

  if (!restrictedSet.has('sentinel')) {
    const highRisks = sanitizedData.risks.filter((r) => r.severity === 'high');
    lines.push(
      `SENTINEL Risks: ${sanitizedData.risks.length} total (${highRisks.length} high)`
    );
  } else {
    lines.push('SENTINEL Risks: [RESTRICTED by RBAC policy]');
  }

  if (!restrictedSet.has('archive')) {
    const totalDocs = Object.values(sanitizedData.documentsByCase).reduce(
      (sum, arr) => sum + arr.length,
      0
    );
    lines.push(`VAULT Evidence Documents: ${totalDocs} hashed metadata records`);
  }

  if (canViewAudit && sanitizedData.systemAuditLogs && sanitizedData.systemAuditLogs.length > 0) {
    lines.push(`Recent Audit Events (${sanitizedData.systemAuditLogs.length} visible):`);
    for (const ev of sanitizedData.systemAuditLogs.slice(0, 4)) {
      lines.push(`  - [${ev.module}] ${ev.action}: ${ev.details.slice(0, 90)}`);
    }
  }

  if (params.moduleStatuses && params.moduleStatuses.length > 0) {
    const attentionMods = params.moduleStatuses
      .filter((m) => m.stateLabel !== 'Clear')
      .slice(0, 6)
      .map((m) => `${m.name}:${m.stateLabel} (${m.pending} pending, ${m.blocked} blocked)`);
    if (attentionMods.length > 0) {
      lines.push(`Module Statuses: ${attentionMods.join(' | ')}`);
    }
  }

  const scopedWorkspaceContext =
    lines.join('\n').trim() || params.fallbackWorkspaceContext || 'No workspace records loaded.';

  return {
    authorizedModules,
    restrictedModules,
    retrievedRecords,
    verifiedContextUrls: Array.from(urlSet).slice(0, 40),
    scopedWorkspaceContext,
    realRecordsCount: realCases.length + realPolicies.length + realDeadlines.length + sanitizedData.organisations.length,
    demoRecordsCount: demoCases.length + demoPolicies.length + demoDeadlines.length,
    activeModulePromptHints: getModulePromptHints(params.activeModule),
  };
}
