import type {
  AuditLog,
  CaseDocument,
  ComplianceDeadline,
  DataOrigin,
  GlobalSearchResult,
  Organisation,
  RegulatoryChangeRecord,
  RegulusAuditLog,
  RegulusPolicy,
  ResearchRecord,
  RiskItem,
  SeverityLevel,
  SystemAuditEvent,
  VeritasCase,
} from '../types/aegis';

export interface SearchableModuleDef {
  id: string;
  name: string;
  tagline: string;
  category: string;
  keywords: string[];
}

export const SEARCHABLE_MODULES: SearchableModuleDef[] = [
  { id: 'overview', name: 'Overview Dashboard', tagline: 'Unified compliance summary, alerts, reports, and activity', category: 'Workspace', keywords: ['home', 'dashboard', 'kpi', 'report', 'pdf', 'excel'] },
  { id: 'genesis', name: 'GENESIS', tagline: 'Business profile & voice-assisted onboarding', category: 'Onboarding', keywords: ['profile', 'setup', 'onboarding', 'voice', 'company'] },
  { id: 'regulus', name: 'REGULUS', tagline: 'Live regulatory monitoring, policies & grounded research', category: 'Intelligence', keywords: ['policy', 'law', 'regulation', 'amendment', 'monitor', 'research'] },
  { id: 'oracle', name: 'ORACLE', tagline: 'Indian licensing & registration eligibility engine', category: 'Intelligence', keywords: ['gst', 'fssai', 'pf', 'esi', 'license', 'registration', 'eligibility'] },
  { id: 'atlas', name: 'ATLAS', tagline: 'Cross-state & jurisdiction regulatory comparison', category: 'Intelligence', keywords: ['state', 'compare', 'karnataka', 'maharashtra', 'jurisdiction'] },
  { id: 'veritas', name: 'VERITAS', tagline: 'Evidence contradiction checks & human review gates', category: 'Verification', keywords: ['contradiction', 'mismatch', 'expired', 'evidence', 'approval', 'case'] },
  { id: 'scribe', name: 'SCRIBE', tagline: 'Evidence-grounded compliance document drafter', category: 'Operations', keywords: ['draft', 'document', 'letter', 'addendum', 'sop'] },
  { id: 'nexus', name: 'NEXUS', tagline: 'Multi-step compliance workflow orchestrator', category: 'Operations', keywords: ['workflow', 'pipeline', 'gate', 'orchestrate'] },
  { id: 'chronos', name: 'CHRONOS', tagline: 'Filing deadlines, urgency alerts & compliance calendar', category: 'Operations', keywords: ['deadline', 'due', 'calendar', 'overdue', 'filing'] },
  { id: 'sentinel', name: 'SENTINEL', tagline: 'Consolidated risk & escalation register', category: 'Governance', keywords: ['risk', 'escalation', 'severity', 'high', 'alert'] },
  { id: 'prism', name: 'PRISM', tagline: 'Audit-readiness scoring & formula breakdown', category: 'Governance', keywords: ['score', 'readiness', 'audit', 'metrics'] },
  { id: 'archive', name: 'VAULT', tagline: 'SHA-256 evidence metadata archive & report exports', category: 'Governance', keywords: ['vault', 'archive', 'hash', 'sha256', 'document', 'export'] },
  { id: 'lexicon', name: 'LEXICON', tagline: 'Multilingual voice & grounded AI compliance Q&A', category: 'Intelligence', keywords: ['voice', 'hindi', 'kannada', 'chat', 'assistant', 'language'] },
  { id: 'audit', name: 'Audit, RBAC & Recovery', tagline: 'Complete audit trail, team roles, org settings & backups', category: 'Governance', keywords: ['audit', 'rbac', 'role', 'backup', 'restore', 'team', 'settings'] },
];

export interface GlobalSearchFilters {
  category?: GlobalSearchResult['category'] | 'all';
  origin?: DataOrigin | 'all';
  severity?: SeverityLevel | 'all';
  orgId?: string;
}

export interface GlobalSearchData {
  cases: VeritasCase[];
  documentsByCase: Record<string, CaseDocument[]>;
  policies: RegulusPolicy[];
  researchRecords: ResearchRecord[];
  regulatoryUpdates: RegulatoryChangeRecord[];
  deadlines: ComplianceDeadline[];
  risks: RiskItem[];
  organisations: Organisation[];
  systemAuditLogs?: SystemAuditEvent[];
  auditsByCase?: Record<string, AuditLog[]>;
  regulusAuditLogs?: RegulusAuditLog[];
}

function scoreText(queryLower: string, tokens: string[], primary: string, secondary = ''): number {
  if (!queryLower) return 1;
  const p = primary.toLowerCase();
  const s = secondary.toLowerCase();
  let score = 0;
  if (p === queryLower) score += 120;
  else if (p.startsWith(queryLower)) score += 80;
  else if (p.includes(queryLower)) score += 50;
  if (s.includes(queryLower)) score += 20;

  let matchedTokens = 0;
  for (const tok of tokens) {
    if (p.includes(tok)) {
      score += 18;
      matchedTokens += 1;
    } else if (s.includes(tok)) {
      score += 8;
      matchedTokens += 1;
    }
  }
  if (tokens.length > 0 && matchedTokens === 0) return 0;
  if (tokens.length > 1 && matchedTokens === tokens.length) score += 25;
  return score;
}

export function runGlobalSearch(
  rawQuery: string,
  data: GlobalSearchData,
  filters: GlobalSearchFilters = {}
): GlobalSearchResult[] {
  const queryLower = rawQuery.trim().toLowerCase();
  const tokens = queryLower.split(/\s+/).filter(Boolean);
  const category = filters.category || 'all';
  const origin = filters.origin || 'all';
  const severity = filters.severity || 'all';
  const orgId = filters.orgId && filters.orgId !== 'all' ? filters.orgId : null;

  const results: GlobalSearchResult[] = [];

  if (category === 'all' || category === 'module') {
    for (const mod of SEARCHABLE_MODULES) {
      const score = scoreText(
        queryLower,
        tokens,
        mod.name,
        `${mod.tagline} ${mod.category} ${mod.keywords.join(' ')}`
      );
      if (score > 0 && origin === 'all' && severity === 'all') {
        results.push({
          id: `mod-${mod.id}`,
          category: 'module',
          title: mod.name,
          subtitle: `${mod.category} module`,
          snippet: mod.tagline,
          targetModule: mod.id,
          score,
        });
      }
    }
  }

  if (category === 'all' || category === 'organisation') {
    for (const org of data.organisations) {
      if (orgId && org.id !== orgId) continue;
      if (origin !== 'all' && origin !== 'real') continue;
      if (severity !== 'all') continue;
      const score = scoreText(
        queryLower,
        tokens,
        org.name,
        `${org.jurisdiction} ${org.state || ''} ${org.industry} ${org.entityType || ''}`
      );
      if (score > 0) {
        results.push({
          id: `org-${org.id}`,
          category: 'organisation',
          title: org.name,
          subtitle: `${org.state || org.jurisdiction} · ${org.industry}`,
          snippet: org.entityType || 'Organisation workspace',
          targetModule: 'genesis',
          entityId: org.id,
          dataOrigin: 'real',
          score,
        });
      }
    }
  }

  if (category === 'all' || category === 'case') {
    for (const c of data.cases) {
      if (orgId && c.orgId && c.orgId !== orgId) continue;
      if (origin !== 'all' && c.dataOrigin !== origin) continue;
      if (severity !== 'all' && c.severity !== severity) continue;
      const score = scoreText(
        queryLower,
        tokens,
        `${c.caseNumber} ${c.title}`,
        `${c.entityName} ${c.status} ${c.category} ${c.claimValue} ${c.evidenceValue} ${c.neutralFinding} ${c.documentName}`
      );
      if (score > 0) {
        results.push({
          id: `case-${c.id}`,
          category: 'case',
          title: `${c.caseNumber}: ${c.title}`,
          subtitle: `${c.entityName} · ${c.status} · ${c.severity.toUpperCase()}`,
          snippet: c.neutralFinding,
          targetModule: 'veritas',
          entityId: c.id,
          severity: c.severity,
          dataOrigin: c.dataOrigin,
          score,
        });
      }
    }
  }

  if (category === 'all' || category === 'document') {
    const caseMap = new Map(data.cases.map((c) => [c.id, c]));
    for (const [caseId, docs] of Object.entries(data.documentsByCase)) {
      const parent = caseMap.get(caseId);
      if (orgId && parent?.orgId && parent.orgId !== orgId) continue;
      if (origin !== 'all' && parent && parent.dataOrigin !== origin) continue;
      if (severity !== 'all' && parent && parent.severity !== severity) continue;
      for (const d of docs) {
        const score = scoreText(
          queryLower,
          tokens,
          d.fileName,
          `${d.docRole} ${d.sha256} ${d.extractedLocation} ${d.extractedExcerpt} ${parent?.caseNumber || ''}`
        );
        if (score > 0) {
          results.push({
            id: `doc-${d.id}`,
            category: 'document',
            title: d.fileName,
            subtitle: `${parent?.caseNumber || caseId} · v${d.version} · ${d.docRole.replace(/_/g, ' ')}`,
            snippet: d.extractedExcerpt.slice(0, 140) || `SHA-256: ${d.sha256.slice(0, 16)}…`,
            targetModule: 'archive',
            entityId: caseId,
            dataOrigin: parent?.dataOrigin,
            score,
          });
        }
      }
    }
  }

  if (category === 'all' || category === 'policy') {
    for (const p of data.policies) {
      if (origin !== 'all' && p.dataOrigin !== origin) continue;
      if (severity !== 'all') continue;
      const score = scoreText(
        queryLower,
        tokens,
        `${p.code} ${p.title}`,
        `${p.jurisdiction} ${p.state || ''} ${p.industry || ''} ${p.category} ${p.status} ${p.summary}`
      );
      if (score > 0) {
        results.push({
          id: `pol-${p.id}`,
          category: 'policy',
          title: `${p.code}: ${p.title}`,
          subtitle: `${p.jurisdiction} · ${p.status}`,
          snippet: p.summary,
          targetModule: 'regulus',
          entityId: p.id,
          dataOrigin: p.dataOrigin,
          score,
        });
      }
    }
  }

  if (category === 'all' || category === 'research') {
    for (const r of data.researchRecords) {
      if (origin !== 'all' && origin !== 'real') continue;
      if (severity !== 'all') continue;
      const score = scoreText(
        queryLower,
        tokens,
        r.query,
        `${r.country} ${r.state} ${r.industry} ${r.summaryMarkdown}`
      );
      if (score > 0) {
        results.push({
          id: `res-${r.id}`,
          category: 'research',
          title: r.query,
          subtitle: `${r.state || r.country} · ${r.citationsCount} citations`,
          snippet: r.summaryMarkdown.replace(/[#*`]/g, '').slice(0, 150),
          targetModule: 'regulus',
          entityId: r.id,
          dataOrigin: 'real',
          score,
        });
      }
    }
  }

  if (category === 'all' || category === 'regulatory_update') {
    for (const u of data.regulatoryUpdates) {
      if (orgId && u.affectedOrgIds.length > 0 && !u.affectedOrgIds.includes(orgId)) continue;
      if (origin !== 'all' && u.dataOrigin !== origin) continue;
      if (severity !== 'all') continue;
      const score = scoreText(
        queryLower,
        tokens,
        u.title,
        `${u.authority} ${u.jurisdiction} ${u.state} ${u.industry} ${u.summary} ${u.explanation}`
      );
      if (score > 0) {
        results.push({
          id: `upd-${u.id}`,
          category: 'regulatory_update',
          title: u.title,
          subtitle: `${u.authority} · ${u.publicationDate} · ${u.humanVerificationStatus.replace(/_/g, ' ')}`,
          snippet: u.summary,
          targetModule: 'regulus',
          entityId: u.id,
          dataOrigin: u.dataOrigin,
          score,
        });
      }
    }
  }

  if (category === 'all' || category === 'deadline') {
    for (const dl of data.deadlines) {
      if (origin !== 'all' && dl.dataOrigin !== origin) continue;
      if (severity !== 'all') continue;
      const score = scoreText(
        queryLower,
        tokens,
        dl.title,
        `${dl.authority} ${dl.jurisdiction} ${dl.dueDate} ${dl.status} ${dl.notes}`
      );
      if (score > 0) {
        results.push({
          id: `dl-${dl.id}`,
          category: 'deadline',
          title: dl.title,
          subtitle: `${dl.authority} · Due ${dl.dueDate} · ${dl.status}`,
          snippet: dl.notes || `${dl.jurisdiction} (${dl.deadlineType})`,
          targetModule: 'chronos',
          entityId: dl.id,
          dataOrigin: dl.dataOrigin,
          score,
        });
      }
    }
  }

  if (category === 'all' || category === 'risk') {
    for (const rk of data.risks) {
      if (origin !== 'all' && rk.dataOrigin !== origin) continue;
      if (severity !== 'all' && rk.severity !== severity) continue;
      const score = scoreText(
        queryLower,
        tokens,
        rk.title,
        `${rk.source} ${rk.severity} ${rk.summary} ${rk.escalationPath}`
      );
      if (score > 0) {
        results.push({
          id: `rk-${rk.id}`,
          category: 'risk',
          title: rk.title,
          subtitle: `${rk.source} · ${rk.severity.toUpperCase()}`,
          snippet: rk.summary,
          targetModule: 'sentinel',
          entityId: rk.linkedCaseId,
          severity: rk.severity,
          dataOrigin: rk.dataOrigin,
          score,
        });
      }
    }
  }

  if (category === 'all' || category === 'audit') {
    if (origin === 'all' || origin === 'real') {
      if (severity === 'all') {
        for (const ev of data.systemAuditLogs || []) {
          if (orgId && ev.orgId && ev.orgId !== orgId) continue;
          const score = scoreText(
            queryLower,
            tokens,
            `${ev.module} ${ev.action.replace(/_/g, ' ')}`,
            `${ev.category} ${ev.actorName} ${ev.actorRole} ${ev.entityRef} ${ev.details}`
          );
          if (score > 0) {
            results.push({
              id: `aud-sys-${ev.id}`,
              category: 'audit',
              title: `${ev.module}: ${ev.action.replace(/_/g, ' ')}`,
              subtitle: `${ev.actorName} (${ev.actorRole}) · ${ev.category.replace(/_/g, ' ')}`,
              snippet: ev.details,
              targetModule: 'audit',
              entityId: ev.id,
              dataOrigin: 'real',
              score: Math.max(1, score - 5),
            });
          }
        }
        for (const [caseId, logs] of Object.entries(data.auditsByCase || {})) {
          if (origin === 'real' && caseId.startsWith('demo-')) continue;
          for (const log of logs) {
            const score = scoreText(
              queryLower,
              tokens,
              `VERITAS ${log.action.replace(/_/g, ' ')}`,
              `${log.actorName} ${log.previousStatus} ${log.newStatus} ${log.details} ${caseId}`
            );
            if (score > 0) {
              results.push({
                id: `aud-v-${log.id}`,
                category: 'audit',
                title: `VERITAS: ${log.action.replace(/_/g, ' ')}`,
                subtitle: `${log.actorName} · ${log.previousStatus ? `${log.previousStatus} → ${log.newStatus}` : log.newStatus}`,
                snippet: log.details,
                targetModule: 'audit',
                entityId: caseId,
                dataOrigin: caseId.startsWith('demo-') ? 'demo' : 'real',
                score: Math.max(1, score - 8),
              });
            }
          }
        }
        for (const rlog of data.regulusAuditLogs || []) {
          const score = scoreText(
            queryLower,
            tokens,
            `REGULUS ${rlog.action.replace(/_/g, ' ')}`,
            `${rlog.actorName} ${rlog.previousStatus} ${rlog.newStatus} ${rlog.details}`
          );
          if (score > 0) {
            results.push({
              id: `aud-r-${rlog.id}`,
              category: 'audit',
              title: `REGULUS: ${rlog.action.replace(/_/g, ' ')}`,
              subtitle: `${rlog.actorName} · ${rlog.previousStatus ? `${rlog.previousStatus} → ${rlog.newStatus}` : rlog.newStatus}`,
              snippet: rlog.details,
              targetModule: 'audit',
              entityId: rlog.policyId,
              dataOrigin: 'real',
              score: Math.max(1, score - 8),
            });
          }
        }
      }
    }
  }

  return results.sort((a, b) => b.score - a.score).slice(0, 60);
}
