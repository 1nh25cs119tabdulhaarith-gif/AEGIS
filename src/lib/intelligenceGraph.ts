import type {
  CaseDocument,
  ComplianceDeadline,
  DataOrigin,
  Organisation,
  RegulatoryChangeRecord,
  RegulusPolicy,
  SeverityLevel,
  VeritasCase,
} from '../types/aegis';
import { compileComplianceRisks } from './complianceEngine';

export type GraphNodeKind =
  | 'organisation'
  | 'case'
  | 'document'
  | 'policy'
  | 'deadline'
  | 'risk'
  | 'update';

export type GraphEdgeKind =
  | 'has_case'
  | 'has_evidence'
  | 'linked_jurisdiction'
  | 'triggers_risk'
  | 'impacts_org'
  | 'deadline_watch';

export interface KnowledgeGraphNode {
  id: string;
  entityId: string;
  kind: GraphNodeKind;
  label: string;
  subtitle: string;
  module: string;
  severity?: SeverityLevel;
  dataOrigin: DataOrigin;
  meta: string[];
}

export interface KnowledgeGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  label: string;
}

export interface ComplianceKnowledgeGraph {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  countsByKind: Record<GraphNodeKind, number>;
  realNodeCount: number;
  demoNodeCount: number;
}

export interface ForecastTrigger {
  id: string;
  horizonDays: 0 | 30 | 60 | 90;
  source: 'VERITAS' | 'REGULUS' | 'CHRONOS' | 'EVIDENCE';
  title: string;
  detail: string;
  dueDate: string;
  daysUntil: number;
  severity: SeverityLevel;
  penaltyImpactPts: number;
  dataOrigin: DataOrigin;
  entityId?: string;
}

export interface ForecastBucket {
  label: string;
  horizonDays: 30 | 60 | 90;
  projectedTriggerCount: number;
  highSeverityCount: number;
  estimatedScorePenalty: number;
  riskIndex: number; // 0-100 deterministic pressure index
}

export interface PredictiveRiskForecast {
  referenceDateUtc: string;
  buckets: ForecastBucket[];
  triggers: ForecastTrigger[];
  currentOverdueCount: number;
  upcoming90DayCount: number;
  methodologyNote: string;
}

function parseUtcDayMs(dateStr?: string): number | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const ms = Date.parse(`${trimmed}T00:00:00.000Z`);
  return Number.isNaN(ms) ? null : ms;
}

function normText(value?: string): string {
  return (value ?? '').trim().toLowerCase();
}

function truncateLabel(value: string, maxLen = 28): string {
  const clean = value.trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function sameJurisdiction(a?: string, b?: string): boolean {
  const na = normText(a);
  const nb = normText(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

/**
 * Builds a deterministic cross-module compliance knowledge graph strictly from
 * live workspace records (never fabricates links or synthetic entities).
 */
export function buildComplianceKnowledgeGraph(params: {
  organisations: Organisation[];
  cases: VeritasCase[];
  documentsByCase: Record<string, CaseDocument[]>;
  policies: RegulusPolicy[];
  deadlines: ComplianceDeadline[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  realOnly: boolean;
  maxNodes?: number;
}): ComplianceKnowledgeGraph {
  const maxNodes = params.maxNodes ?? 42;
  const nodes: KnowledgeGraphNode[] = [];
  const edges: KnowledgeGraphEdge[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();

  const pushNode = (node: KnowledgeGraphNode): boolean => {
    if (nodeIds.has(node.id)) return true;
    if (nodes.length >= maxNodes) return false;
    nodeIds.add(node.id);
    nodes.push(node);
    return true;
  };

  const pushEdge = (edge: KnowledgeGraphEdge): void => {
    if (edgeIds.has(edge.id)) return;
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) return;
    edgeIds.add(edge.id);
    edges.push(edge);
  };

  const scopedCases = params.realOnly
    ? params.cases.filter((c) => c.dataOrigin === 'real')
    : params.cases;
  const scopedPolicies = params.realOnly
    ? params.policies.filter((p) => p.dataOrigin === 'real')
    : params.policies;
  const scopedDeadlines = params.realOnly
    ? params.deadlines.filter((d) => d.dataOrigin === 'real')
    : params.deadlines;
  const scopedUpdates = params.realOnly
    ? params.regulatoryUpdates.filter((u) => u.dataOrigin === 'real')
    : params.regulatoryUpdates;

  // 1. Organisations (always real Firestore entities)
  const orgNodeMap = new Map<string, Organisation>();
  for (const org of params.organisations.slice(0, 6)) {
    const id = `org:${org.id}`;
    if (
      pushNode({
        id,
        entityId: org.id,
        kind: 'organisation',
        label: truncateLabel(org.name, 26),
        subtitle: `${org.industry || 'Entity'} · ${org.state || org.jurisdiction}`,
        module: 'genesis',
        dataOrigin: 'real',
        meta: [
          `Jurisdiction: ${org.jurisdiction || 'India'}`,
          org.state ? `State: ${org.state}` : 'State: Not specified',
          org.industry ? `Industry: ${org.industry}` : 'Industry: General',
        ],
      })
    ) {
      orgNodeMap.set(org.id, org);
    }
  }

  // 2. VERITAS Cases (prioritize unresolved high-severity cases)
  const prioritizedCases = [...scopedCases].sort((a, b) => {
    const aOpen = a.status === 'Resolved' ? 1 : 0;
    const bOpen = b.status === 'Resolved' ? 1 : 0;
    if (aOpen !== bOpen) return aOpen - bOpen;
    const sevScore = { high: 0, medium: 1, low: 2 };
    return sevScore[a.severity] - sevScore[b.severity];
  });

  const caseNodes: Array<{ nodeId: string; item: VeritasCase }> = [];
  for (const c of prioritizedCases.slice(0, 10)) {
    const nodeId = `case:${c.id}`;
    if (
      pushNode({
        id: nodeId,
        entityId: c.id,
        kind: 'case',
        label: truncateLabel(c.caseNumber || c.title, 22),
        subtitle: `${c.status} · ${c.entityName}`,
        module: 'veritas',
        severity: c.severity,
        dataOrigin: c.dataOrigin,
        meta: [
          `Status: ${c.status}`,
          `Category: ${c.category.replace(/_/g, ' ')}`,
          `Validity: ${c.validityStatus}`,
          c.expiryDate ? `Expiry: ${c.expiryDate}` : 'Expiry: Not set',
        ],
      })
    ) {
      caseNodes.push({ nodeId, item: c });
      if (c.orgId && orgNodeMap.has(c.orgId)) {
        pushEdge({
          id: `e:org:${c.orgId}->${nodeId}`,
          source: `org:${c.orgId}`,
          target: nodeId,
          kind: 'has_case',
          label: 'tracks case',
        });
      }
    }
  }

  // 3. Evidence Documents attached to included VERITAS cases
  for (const { nodeId: caseNodeId, item: c } of caseNodes) {
    const docs = (params.documentsByCase[c.id] ?? []).slice(0, 2);
    for (const d of docs) {
      const docNodeId = `doc:${d.id}`;
      if (
        pushNode({
          id: docNodeId,
          entityId: c.id,
          kind: 'document',
          label: truncateLabel(d.fileName, 22),
          subtitle: `v${d.version} · ${d.docRole.replace(/_/g, ' ')}`,
          module: 'vault',
          dataOrigin: c.dataOrigin,
          meta: [
            `Case: ${c.caseNumber}`,
            `Method: ${d.extractionMethod}`,
            d.expiryDate ? `Expiry: ${d.expiryDate}` : 'Expiry: None',
          ],
        })
      ) {
        pushEdge({
          id: `e:${caseNodeId}->${docNodeId}`,
          source: caseNodeId,
          target: docNodeId,
          kind: 'has_evidence',
          label: 'evidence',
        });
      }
    }
  }

  // 4. REGULUS Policies
  const policyNodes: Array<{ nodeId: string; item: RegulusPolicy }> = [];
  for (const p of scopedPolicies.slice(0, 8)) {
    const nodeId = `policy:${p.id}`;
    if (
      pushNode({
        id: nodeId,
        entityId: p.id,
        kind: 'policy',
        label: truncateLabel(p.code || p.title, 22),
        subtitle: `${p.status} · ${p.state || p.jurisdiction}`,
        module: 'regulus',
        severity: p.status === 'Attention Needed' ? 'high' : p.status === 'Under Review' ? 'medium' : 'low',
        dataOrigin: p.dataOrigin,
        meta: [
          `Title: ${p.title}`,
          `Status: ${p.status}`,
          `Jurisdiction: ${p.state || p.jurisdiction}`,
          p.nextReviewDate ? `Review due: ${p.nextReviewDate}` : 'Review date: Unset',
        ],
      })
    ) {
      policyNodes.push({ nodeId, item: p });
      for (const [orgId, org] of orgNodeMap) {
        if (sameJurisdiction(org.state || org.jurisdiction, p.state || p.jurisdiction)) {
          pushEdge({
            id: `e:org:${orgId}->${nodeId}`,
            source: `org:${orgId}`,
            target: nodeId,
            kind: 'linked_jurisdiction',
            label: 'jurisdiction',
          });
        }
      }
    }
  }

  // 5. CHRONOS Deadlines
  for (const d of scopedDeadlines.filter((x) => x.status === 'open').slice(0, 7)) {
    const nodeId = `deadline:${d.id}`;
    if (
      pushNode({
        id: nodeId,
        entityId: d.id,
        kind: 'deadline',
        label: truncateLabel(d.title, 24),
        subtitle: `${d.dueDate} · ${d.authority}`,
        module: 'chronos',
        severity: d.deadlineType === 'verified' ? 'high' : 'medium',
        dataOrigin: d.dataOrigin,
        meta: [
          `Due: ${d.dueDate}`,
          `Authority: ${d.authority}`,
          `Type: ${d.deadlineType}`,
          `Jurisdiction: ${d.jurisdiction}`,
        ],
      })
    ) {
      for (const { nodeId: pNodeId, item: p } of policyNodes) {
        if (sameJurisdiction(p.state || p.jurisdiction, d.jurisdiction)) {
          pushEdge({
            id: `e:${pNodeId}->${nodeId}`,
            source: pNodeId,
            target: nodeId,
            kind: 'deadline_watch',
            label: 'filing due',
          });
          break;
        }
      }
      for (const [orgId, org] of orgNodeMap) {
        if (sameJurisdiction(org.state || org.jurisdiction, d.jurisdiction)) {
          pushEdge({
            id: `e:org:${orgId}->${nodeId}`,
            source: `org:${orgId}`,
            target: nodeId,
            kind: 'deadline_watch',
            label: 'applies to',
          });
        }
      }
    }
  }

  // 6. Regulatory Updates (REGULUS monitor)
  for (const u of scopedUpdates.slice(0, 5)) {
    const nodeId = `update:${u.id}`;
    if (
      pushNode({
        id: nodeId,
        entityId: u.id,
        kind: 'update',
        label: truncateLabel(u.title, 24),
        subtitle: `${u.authority} · ${u.publicationDate || 'Recent'}`,
        module: 'regulus',
        severity: u.humanVerificationStatus === 'pending_human_review' ? 'medium' : 'low',
        dataOrigin: u.dataOrigin,
        meta: [
          `Authority: ${u.authority}`,
          `State/Region: ${u.state || u.jurisdiction}`,
          `Review: ${u.humanVerificationStatus.replace(/_/g, ' ')}`,
        ],
      })
    ) {
      for (const orgId of u.affectedOrgIds ?? []) {
        if (orgNodeMap.has(orgId)) {
          pushEdge({
            id: `e:${nodeId}->org:${orgId}`,
            source: nodeId,
            target: `org:${orgId}`,
            kind: 'impacts_org',
            label: 'impacts',
          });
        }
      }
      for (const { nodeId: pNodeId, item: p } of policyNodes) {
        if (sameJurisdiction(p.state || p.jurisdiction, u.state || u.jurisdiction)) {
          pushEdge({
            id: `e:${nodeId}->${pNodeId}`,
            source: nodeId,
            target: pNodeId,
            kind: 'linked_jurisdiction',
            label: 'updates',
          });
          break;
        }
      }
    }
  }

  // 7. Derived SENTINEL Risks
  const risks = compileComplianceRisks(scopedCases, scopedPolicies, scopedDeadlines);
  for (const r of risks.slice(0, 6)) {
    const nodeId = `risk:${r.id}`;
    const entityId = r.linkedCaseId || r.linkedPolicyId || r.linkedDeadlineId || r.id;
    if (
      pushNode({
        id: nodeId,
        entityId,
        kind: 'risk',
        label: truncateLabel(r.title, 24),
        subtitle: `${r.severity.toUpperCase()} · ${r.source}`,
        module: 'sentinel',
        severity: r.severity,
        dataOrigin: r.dataOrigin,
        meta: [
          `Engine: ${r.source}`,
          `Severity: ${r.severity.toUpperCase()}`,
          `Summary: ${r.summary}`,
        ],
      })
    ) {
      if (r.linkedCaseId && nodeIds.has(`case:${r.linkedCaseId}`)) {
        pushEdge({
          id: `e:case:${r.linkedCaseId}->${nodeId}`,
          source: `case:${r.linkedCaseId}`,
          target: nodeId,
          kind: 'triggers_risk',
          label: 'raises risk',
        });
      } else if (r.linkedPolicyId && nodeIds.has(`policy:${r.linkedPolicyId}`)) {
        pushEdge({
          id: `e:policy:${r.linkedPolicyId}->${nodeId}`,
          source: `policy:${r.linkedPolicyId}`,
          target: nodeId,
          kind: 'triggers_risk',
          label: 'raises risk',
        });
      } else if (r.linkedDeadlineId && nodeIds.has(`deadline:${r.linkedDeadlineId}`)) {
        pushEdge({
          id: `e:deadline:${r.linkedDeadlineId}->${nodeId}`,
          source: `deadline:${r.linkedDeadlineId}`,
          target: nodeId,
          kind: 'triggers_risk',
          label: 'raises risk',
        });
      }
    }
  }

  const countsByKind: Record<GraphNodeKind, number> = {
    organisation: 0,
    case: 0,
    document: 0,
    policy: 0,
    deadline: 0,
    risk: 0,
    update: 0,
  };
  let realNodeCount = 0;
  let demoNodeCount = 0;
  for (const n of nodes) {
    countsByKind[n.kind] += 1;
    if (n.dataOrigin === 'real') realNodeCount += 1;
    else demoNodeCount += 1;
  }

  return {
    nodes,
    edges,
    countsByKind,
    realNodeCount,
    demoNodeCount,
  };
}

/**
 * Deterministic 30 / 60 / 90-day risk exposure forecast computed strictly from
 * recorded UTC expiry dates, open filing deadlines, policy review schedules, and
 * unresolved cases. Zero speculative or fabricated AI forecasts.
 */
export function computePredictiveRiskForecast(params: {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  documentsByCase: Record<string, CaseDocument[]>;
  deadlines: ComplianceDeadline[];
  realOnly: boolean;
  referenceDateUtc?: string;
}): PredictiveRiskForecast {
  const refIso = (params.referenceDateUtc || new Date().toISOString()).slice(0, 10);
  const refMs = parseUtcDayMs(refIso) ?? Date.now();

  const scopedCases = params.realOnly
    ? params.cases.filter((c) => c.dataOrigin === 'real')
    : params.cases;
  const scopedPolicies = params.realOnly
    ? params.policies.filter((p) => p.dataOrigin === 'real')
    : params.policies;
  const scopedDeadlines = params.realOnly
    ? params.deadlines.filter((d) => d.dataOrigin === 'real')
    : params.deadlines;

  const triggers: ForecastTrigger[] = [];

  const classifyHorizon = (daysUntil: number): 0 | 30 | 60 | 90 | null => {
    if (daysUntil < 0) return 0;
    if (daysUntil <= 30) return 30;
    if (daysUntil <= 60) return 60;
    if (daysUntil <= 90) return 90;
    return null;
  };

  // Document expiry dates across open cases
  for (const c of scopedCases) {
    if (c.status === 'Resolved') continue;
    const docs = params.documentsByCase[c.id] ?? [];
    let matchedDocExpiry = false;
    for (const d of docs) {
      const expMs = parseUtcDayMs(d.expiryDate);
      if (expMs === null) continue;
      matchedDocExpiry = true;
      const daysUntil = Math.round((expMs - refMs) / 86_400_000);
      const horizon = classifyHorizon(daysUntil);
      if (horizon === null) continue;
      triggers.push({
        id: `doc-exp:${d.id}`,
        horizonDays: horizon,
        source: 'EVIDENCE',
        title: `Evidence expiry: ${d.fileName}`,
        detail:
          daysUntil < 0
            ? `Expired ${Math.abs(daysUntil)}d ago on case ${c.caseNumber}`
            : `Expires in ${daysUntil}d on case ${c.caseNumber}`,
        dueDate: d.expiryDate.slice(0, 10),
        daysUntil,
        severity: daysUntil <= 14 ? 'high' : daysUntil <= 45 ? 'medium' : 'low',
        penaltyImpactPts: 8,
        dataOrigin: c.dataOrigin,
        entityId: c.id,
      });
    }
    if (!matchedDocExpiry) {
      const caseExpMs = parseUtcDayMs(c.expiryDate);
      if (caseExpMs !== null) {
        const daysUntil = Math.round((caseExpMs - refMs) / 86_400_000);
        const horizon = classifyHorizon(daysUntil);
        if (horizon !== null) {
          triggers.push({
            id: `case-exp:${c.id}`,
            horizonDays: horizon,
            source: 'VERITAS',
            title: `Document validity: ${c.caseNumber}`,
            detail:
              daysUntil < 0
                ? `Past expiry by ${Math.abs(daysUntil)}d (${c.entityName})`
                : `Expires in ${daysUntil}d (${c.entityName})`,
            dueDate: c.expiryDate.slice(0, 10),
            daysUntil,
            severity: daysUntil <= 14 ? 'high' : 'medium',
            penaltyImpactPts: 8,
            dataOrigin: c.dataOrigin,
            entityId: c.id,
          });
        }
      }
    }
  }

  // Open CHRONOS filing deadlines
  for (const d of scopedDeadlines) {
    if (d.status !== 'open') continue;
    const dueMs = parseUtcDayMs(d.dueDate);
    if (dueMs === null) continue;
    const daysUntil = Math.round((dueMs - refMs) / 86_400_000);
    const horizon = classifyHorizon(daysUntil);
    if (horizon === null) continue;
    triggers.push({
      id: `dl:${d.id}`,
      horizonDays: horizon,
      source: 'CHRONOS',
      title: d.title,
      detail:
        daysUntil < 0
          ? `Overdue by ${Math.abs(daysUntil)}d · ${d.authority}`
          : `Due in ${daysUntil}d · ${d.authority}`,
      dueDate: d.dueDate.slice(0, 10),
      daysUntil,
      severity: daysUntil <= 14 ? 'high' : daysUntil <= 45 ? 'medium' : 'low',
      penaltyImpactPts: 5,
      dataOrigin: d.dataOrigin,
      entityId: d.id,
    });
  }

  // REGULUS policy review dates
  for (const p of scopedPolicies) {
    const revMs = parseUtcDayMs(p.nextReviewDate);
    if (revMs === null) continue;
    const daysUntil = Math.round((revMs - refMs) / 86_400_000);
    const horizon = classifyHorizon(daysUntil);
    if (horizon === null) continue;
    triggers.push({
      id: `pol:${p.id}`,
      horizonDays: horizon,
      source: 'REGULUS',
      title: `Policy review: ${p.code || p.title}`,
      detail:
        daysUntil < 0
          ? `Review overdue by ${Math.abs(daysUntil)}d (${p.state || p.jurisdiction})`
          : `Scheduled review in ${daysUntil}d (${p.state || p.jurisdiction})`,
      dueDate: p.nextReviewDate.slice(0, 10),
      daysUntil,
      severity: daysUntil < 0 ? 'high' : daysUntil <= 30 ? 'medium' : 'low',
      penaltyImpactPts: 3,
      dataOrigin: p.dataOrigin,
      entityId: p.id,
    });
  }

  triggers.sort((a, b) => a.daysUntil - b.daysUntil);

  const buildBucket = (horizonDays: 30 | 60 | 90, label: string): ForecastBucket => {
    const cumulative = triggers.filter((t) => t.horizonDays <= horizonDays);
    const highSeverityCount = cumulative.filter((t) => t.severity === 'high').length;
    const estimatedScorePenalty = cumulative.reduce((sum, t) => sum + t.penaltyImpactPts, 0);
    const riskIndex = Math.min(100, estimatedScorePenalty * 2 + highSeverityCount * 6);
    return {
      label,
      horizonDays,
      projectedTriggerCount: cumulative.length,
      highSeverityCount,
      estimatedScorePenalty,
      riskIndex,
    };
  };

  return {
    referenceDateUtc: refIso,
    buckets: [
      buildBucket(30, 'Next 30 Days'),
      buildBucket(60, 'Next 60 Days'),
      buildBucket(90, 'Next 90 Days'),
    ],
    triggers,
    currentOverdueCount: triggers.filter((t) => t.horizonDays === 0).length,
    upcoming90DayCount: triggers.filter((t) => t.horizonDays > 0).length,
    methodologyNote: `Deterministic UTC schedule projection from ${refIso} across active document expiry dates (−8 pts), open filing deadlines (−5 pts), and policy reviews (−3 pts). No speculative AI claims.`,
  };
}
