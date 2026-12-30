import crypto from 'node:crypto';
import {
  GeminiServiceError,
  USER_MESSAGES,
  type GeminiServiceManager,
} from './geminiService.ts';
import {
  compactConversationHistory,
  compactWorkspaceContext,
  detectSuggestedModule,
  routeAssistantQuery,
} from './modelRouter.ts';
import { hasPermission, normalizeRole } from '../src/lib/rbac.ts';
import type {
  AegisOneActionType,
  AegisOneAgentId,
  AegisOneAgentReport,
  AegisOneCitation,
  AegisOneIntent,
  AegisOneOrchestrateRequest,
  AegisOneOrchestrateResponse,
  AegisOneProposedAction,
  AegisOneRecommendation,
} from '../src/lib/aegisOneTypes.ts';
import type { AegisRole, ConfidenceLevel, SeverityLevel } from '../src/types/aegis.ts';

const AGENT_META: Record<AegisOneAgentId, { name: string; roleTitle: string; modules: string[] }> = {
  regulatory: {
    name: 'Regulatory Agent',
    roleTitle: 'REGULUS / ORACLE / ATLAS specialist',
    modules: ['regulus', 'oracle', 'atlas'],
  },
  compliance: {
    name: 'Compliance Agent',
    roleTitle: 'CHRONOS / NEXUS / GENESIS specialist',
    modules: ['chronos', 'nexus', 'genesis', 'prism'],
  },
  risk: {
    name: 'Risk Agent',
    roleTitle: 'SENTINEL / Audit escalation specialist',
    modules: ['sentinel', 'audit', 'prism'],
  },
  document: {
    name: 'Document Agent',
    roleTitle: 'VERITAS / SCRIBE / VAULT specialist',
    modules: ['veritas', 'scribe', 'vault', 'archive'],
  },
};

const VALID_INTENTS: ReadonlySet<AegisOneIntent> = new Set([
  'regulatory_check',
  'compliance_status',
  'risk_triage',
  'document_evidence',
  'cross_module_workflow',
  'general_guidance',
]);

const VALID_ACTION_TYPES: ReadonlySet<AegisOneActionType> = new Set([
  'navigate_module',
  'inspect_case',
  'create_deadline',
  'verify_regulatory_update',
  'open_search',
]);

const VALID_CONFIDENCE: ReadonlySet<ConfidenceLevel> = new Set(['high', 'medium', 'low']);
const VALID_SEVERITY: ReadonlySet<SeverityLevel> = new Set(['high', 'medium', 'low']);

const CONSEQUENTIAL_ACTION_TYPES: ReadonlySet<AegisOneActionType> = new Set([
  'create_deadline',
  'verify_regulatory_update',
]);

export function sanitizeOrchestratorUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

export function classifyAegisOneIntent(question: string, activeModule: string): AegisOneIntent {
  const q = question.toLowerCase();
  if (/\b(law|regulation|circular|amendment|rbi|sebi|gst|fssai|pf|esi|regulus|oracle|atlas|state|expansion|maharashtra|karnataka|licence|license)\b/.test(q)) {
    return 'regulatory_check';
  }
  if (/\b(document|lease|pdf|sha|hash|vault|archive|veritas|contradict|mismatch|expired|evidence|scribe|draft|addendum)\b/.test(q)) {
    return 'document_evidence';
  }
  if (/\b(risk|severity|sentinel|escalat|critical|alert|audit|high[- ]risk)\b/.test(q)) {
    return 'risk_triage';
  }
  if (/\b(workflow|nexus|sequence|next step|automate|gate|orchestrat|approve|approval)\b/.test(q)) {
    return 'cross_module_workflow';
  }
  if (/\b(deadline|due|overdue|chronos|status|readiness|prism|score|summary|pending|overview)\b/.test(q)) {
    return 'compliance_status';
  }

  const mod = activeModule.toLowerCase();
  if (mod === 'regulus' || mod === 'oracle' || mod === 'atlas') return 'regulatory_check';
  if (mod === 'veritas' || mod === 'scribe' || mod === 'vault' || mod === 'archive') return 'document_evidence';
  if (mod === 'sentinel' || mod === 'audit') return 'risk_triage';
  if (mod === 'nexus') return 'cross_module_workflow';
  if (mod === 'chronos' || mod === 'prism' || mod === 'overview') return 'compliance_status';
  return 'general_guidance';
}

export function planSpecialistAgents(params: {
  question: string;
  activeModule: string;
  multiAgent: boolean;
  restrictedModules: string[];
}): { intent: AegisOneIntent; activated: AegisOneAgentId[]; restricted: AegisOneAgentId[] } {
  const intent = classifyAegisOneIntent(params.question, params.activeModule);
  const restrictedSet = new Set(params.restrictedModules.map((m) => m.toLowerCase()));
  const q = params.question.toLowerCase();

  const candidateSet = new Set<AegisOneAgentId>();
  if (params.multiAgent) {
    if (intent === 'regulatory_check') {
      candidateSet.add('regulatory');
      candidateSet.add('compliance');
    } else if (intent === 'document_evidence') {
      candidateSet.add('document');
      candidateSet.add('risk');
    } else if (intent === 'risk_triage') {
      candidateSet.add('risk');
      candidateSet.add('compliance');
      candidateSet.add('document');
    } else if (intent === 'cross_module_workflow') {
      candidateSet.add('compliance');
      candidateSet.add('regulatory');
      candidateSet.add('document');
      candidateSet.add('risk');
    } else if (intent === 'compliance_status') {
      candidateSet.add('compliance');
      candidateSet.add('risk');
    } else {
      candidateSet.add('compliance');
      candidateSet.add('regulatory');
    }

    // Add specialist when query explicitly mentions their domain
    if (/\b(law|regulation|regulus|oracle|atlas|policy|update|amendment|circular|gst|fssai)\b/.test(q)) {
      candidateSet.add('regulatory');
    }
    if (/\b(deadline|chronos|nexus|workflow|schedule|due|overdue|genesis|prism)\b/.test(q)) {
      candidateSet.add('compliance');
    }
    if (/\b(risk|sentinel|alert|escalat|audit|severity|critical)\b/.test(q)) {
      candidateSet.add('risk');
    }
    if (/\b(veritas|document|evidence|lease|expired|mismatch|contradict|vault|scribe|pdf|hash)\b/.test(q)) {
      candidateSet.add('document');
    }
  } else {
    // Fast single-specialist focus
    const single: AegisOneAgentId =
      intent === 'regulatory_check'
        ? 'regulatory'
        : intent === 'document_evidence'
          ? 'document'
          : intent === 'risk_triage'
            ? 'risk'
            : 'compliance';
    candidateSet.add(single);
  }

  const activated: AegisOneAgentId[] = [];
  const restricted: AegisOneAgentId[] = [];

  for (const agentId of ['regulatory', 'compliance', 'risk', 'document'] as AegisOneAgentId[]) {
    if (!candidateSet.has(agentId)) continue;
    const mods = AGENT_META[agentId].modules;
    // Mark agent restricted only if ALL its primary modules are restricted for the caller's role.
    const allRestricted = mods.every((m) => restrictedSet.has(m));
    if (allRestricted) {
      restricted.push(agentId);
    } else {
      activated.push(agentId);
    }
  }

  if (activated.length === 0) {
    activated.push('compliance');
  }

  return { intent, activated, restricted };
}

export function enforceAegisOneRbac(params: {
  rawRole: string | undefined;
  isPlatformAdmin: boolean;
  restrictedModules: string[];
}): {
  role: AegisRole;
  allowed: boolean;
  denialReason?: string;
  rbacNotice?: string;
} {
  const role = normalizeRole(params.rawRole, Boolean(params.isPlatformAdmin));
  const canRunAi = hasPermission(role, 'runAiAnalysis', Boolean(params.isPlatformAdmin));
  if (!canRunAi) {
    return {
      role,
      allowed: false,
      denialReason: `Role "${role}" is read-only and cannot invoke AI orchestration. Use Global Search to inspect verified records and audit logs.`,
    };
  }

  const cleanedRestricted = params.restrictedModules
    .map((m) => String(m).toUpperCase())
    .slice(0, 6);
  const rbacNotice =
    cleanedRestricted.length > 0
      ? `Context scoped for role "${role}". Restricted modules excluded from AI prompt: ${cleanedRestricted.join(', ')}.`
      : undefined;

  return { role, allowed: true, rbacNotice };
}

export function sanitizeAgentReports(params: {
  rawReports: unknown;
  activatedIds: AegisOneAgentId[];
  restrictedIds: AegisOneAgentId[];
  allowlistedUrls: Set<string>;
  hasRetrievedRecords: boolean;
}): AegisOneAgentReport[] {
  const rawList = Array.isArray(params.rawReports) ? params.rawReports : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of rawList) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const id = String(rec.agentId || '').toLowerCase().trim();
      if (id) byId.set(id, rec);
    }
  }

  const reports: AegisOneAgentReport[] = [];
  for (const id of ['regulatory', 'compliance', 'risk', 'document'] as AegisOneAgentId[]) {
    const meta = AGENT_META[id];
    if (params.restrictedIds.includes(id)) {
      reports.push({
        agentId: id,
        name: meta.name,
        roleTitle: meta.roleTitle,
        status: 'restricted',
        summary: `Excluded by role permissions (${meta.modules.map((m) => m.toUpperCase()).join(', ')}).`,
        findings: [],
        confidence: 'low',
        sourceOrigin: 'verified_record',
        citations: [],
      });
      continue;
    }

    if (!params.activatedIds.includes(id)) continue;

    const raw = byId.get(id);
    const findings = Array.isArray(raw?.findings)
      ? raw!.findings
          .map((f) => String(f || '').trim().slice(0, 260))
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const summary =
      typeof raw?.summary === 'string' && raw.summary.trim()
        ? raw.summary.trim().slice(0, 360)
        : findings[0] || 'Reviewed scoped workspace records for this domain.';
    const rawConf = String(raw?.confidence || '').toLowerCase() as ConfidenceLevel;
    const confidence: ConfidenceLevel = VALID_CONFIDENCE.has(rawConf) ? rawConf : 'medium';

    const citations: AegisOneCitation[] = [];
    if (Array.isArray(raw?.citations)) {
      for (const c of raw.citations.slice(0, 4)) {
        if (!c || typeof c !== 'object') continue;
        const cRec = c as Record<string, unknown>;
        const label = String(cRec.label || cRec.recordRef || '').trim().slice(0, 140);
        if (!label) continue;
        const safeUrl = sanitizeOrchestratorUrl(cRec.url);
        const verifiedUrl = safeUrl && params.allowlistedUrls.has(safeUrl) ? safeUrl : undefined;
        citations.push({
          label,
          ...(verifiedUrl ? { url: verifiedUrl } : {}),
          ...(typeof cRec.recordRef === 'string' && cRec.recordRef.trim()
            ? { recordRef: cRec.recordRef.trim().slice(0, 80) }
            : {}),
          module: typeof cRec.module === 'string' ? cRec.module.trim().slice(0, 32) : undefined,
          sourceOrigin: verifiedUrl ? 'web_grounded' : params.hasRetrievedRecords ? 'verified_record' : 'ai_analysis',
        });
      }
    }

    reports.push({
      agentId: id,
      name: meta.name,
      roleTitle: meta.roleTitle,
      status: 'active',
      summary,
      findings,
      confidence,
      sourceOrigin: citations.some((c) => c.sourceOrigin === 'web_grounded')
        ? 'web_grounded'
        : params.hasRetrievedRecords && citations.length > 0
          ? 'verified_record'
          : 'ai_analysis',
      citations,
    });
  }

  return reports;
}

export function sanitizeRecommendations(
  rawRecs: unknown,
  fallbackModule: string
): AegisOneRecommendation[] {
  if (!Array.isArray(rawRecs)) return [];
  const out: AegisOneRecommendation[] = [];
  for (let i = 0; i < rawRecs.length && out.length < 5; i += 1) {
    const item = rawRecs[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = String(rec.title || '').trim().slice(0, 140);
    const rationale = String(rec.rationale || '').trim().slice(0, 360);
    if (!title || !rationale) continue;
    const rawPri = String(rec.priority || 'medium').toLowerCase() as SeverityLevel;
    const priority: SeverityLevel = VALID_SEVERITY.has(rawPri) ? rawPri : 'medium';
    const module = String(rec.module || fallbackModule || 'overview').toLowerCase().trim().slice(0, 32);
    const evidenceRefs = Array.isArray(rec.evidenceRefs)
      ? rec.evidenceRefs.map((e) => String(e || '').trim().slice(0, 120)).filter(Boolean).slice(0, 5)
      : [];
    out.push({
      id: `rec-${i + 1}`,
      title,
      rationale,
      module,
      priority,
      evidenceRefs,
      sourceOrigin: evidenceRefs.length > 0 ? 'verified_record' : 'ai_analysis',
      requiresApproval: Boolean(rec.requiresApproval) || priority === 'high',
    });
  }
  return out;
}

export function sanitizeProposedActions(params: {
  rawActions: unknown;
  traceId: string;
  createdAt: string;
  restrictedModules: string[];
}): AegisOneProposedAction[] {
  if (!Array.isArray(params.rawActions)) return [];
  const restrictedSet = new Set(params.restrictedModules.map((m) => m.toLowerCase()));
  const out: AegisOneProposedAction[] = [];

  for (let i = 0; i < params.rawActions.length && out.length < 4; i += 1) {
    const item = params.rawActions[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawType = String(rec.actionType || 'navigate_module').trim().toLowerCase() as AegisOneActionType;
    const actionType: AegisOneActionType = VALID_ACTION_TYPES.has(rawType)
      ? rawType
      : 'navigate_module';
    const targetModule = String(rec.targetModule || 'overview').toLowerCase().trim().slice(0, 32);
    if (restrictedSet.has(targetModule)) continue;

    const title = String(rec.title || '').trim().slice(0, 140);
    const description = String(rec.description || '').trim().slice(0, 300);
    if (!title) continue;

    const rawRisk = String(rec.riskLevel || 'low').toLowerCase() as SeverityLevel;
    const riskLevel: SeverityLevel = VALID_SEVERITY.has(rawRisk) ? rawRisk : 'low';
    const requiresHumanApproval =
      CONSEQUENTIAL_ACTION_TYPES.has(actionType) || riskLevel === 'high' || Boolean(rec.requiresHumanApproval);

    const payloadRaw = rec.payload && typeof rec.payload === 'object' ? (rec.payload as Record<string, unknown>) : {};
    const payload: AegisOneProposedAction['payload'] = {};
    if (typeof payloadRaw.caseId === 'string' && payloadRaw.caseId.trim()) {
      payload.caseId = payloadRaw.caseId.trim().slice(0, 128);
    }
    if (typeof payloadRaw.updateId === 'string' && payloadRaw.updateId.trim()) {
      payload.updateId = payloadRaw.updateId.trim().slice(0, 128);
    }
    if (typeof payloadRaw.deadlineTitle === 'string' && payloadRaw.deadlineTitle.trim()) {
      payload.deadlineTitle = payloadRaw.deadlineTitle.trim().slice(0, 140);
    }
    if (typeof payloadRaw.deadlineAuthority === 'string' && payloadRaw.deadlineAuthority.trim()) {
      payload.deadlineAuthority = payloadRaw.deadlineAuthority.trim().slice(0, 120);
    }
    if (typeof payloadRaw.deadlineJurisdiction === 'string' && payloadRaw.deadlineJurisdiction.trim()) {
      payload.deadlineJurisdiction = payloadRaw.deadlineJurisdiction.trim().slice(0, 100);
    }
    if (typeof payloadRaw.deadlineDueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payloadRaw.deadlineDueDate.trim())) {
      payload.deadlineDueDate = payloadRaw.deadlineDueDate.trim();
    }
    if (typeof payloadRaw.deadlineNotes === 'string' && payloadRaw.deadlineNotes.trim()) {
      payload.deadlineNotes = payloadRaw.deadlineNotes.trim().slice(0, 400);
    }
    if (typeof payloadRaw.searchQuery === 'string' && payloadRaw.searchQuery.trim()) {
      payload.searchQuery = payloadRaw.searchQuery.trim().slice(0, 120);
    }

    out.push({
      id: `${params.traceId}-act-${i + 1}`,
      title,
      description: description || `Proposed action in ${targetModule.toUpperCase()} awaiting human confirmation.`,
      actionType,
      targetModule,
      riskLevel,
      requiresHumanApproval,
      status: 'pending_approval',
      createdAt: params.createdAt,
      traceId: params.traceId,
      ...(Object.keys(payload).length > 0 ? { payload } : {}),
    });
  }
  return out;
}

export function sanitizeVerifiedCitations(params: {
  rawRefs: unknown;
  groundedUrls: AegisOneCitation[];
  allowlistedUrls: Set<string>;
}): AegisOneCitation[] {
  const seenUrls = new Set<string>();
  const seenLabels = new Set<string>();
  const out: AegisOneCitation[] = [];

  for (const g of params.groundedUrls) {
    if (g.url && !seenUrls.has(g.url)) {
      seenUrls.add(g.url);
      out.push(g);
    }
  }

  if (Array.isArray(params.rawRefs)) {
    for (const r of params.rawRefs.slice(0, 10)) {
      if (!r || typeof r !== 'object') continue;
      const rec = r as Record<string, unknown>;
      const label = String(rec.label || rec.recordRef || '').trim().slice(0, 140);
      if (!label) continue;
      const safeUrl = sanitizeOrchestratorUrl(rec.url);
      // Anti-fabrication gate: NEVER keep a URL unless it came from allowlisted verified workspace records or live search grounding annotations.
      const validUrl = safeUrl && params.allowlistedUrls.has(safeUrl) ? safeUrl : undefined;
      if (validUrl && seenUrls.has(validUrl)) continue;
      if (!validUrl && seenLabels.has(label.toLowerCase())) continue;
      if (validUrl) seenUrls.add(validUrl);
      seenLabels.add(label.toLowerCase());
      out.push({
        label,
        ...(validUrl ? { url: validUrl } : {}),
        ...(typeof rec.recordRef === 'string' && rec.recordRef.trim()
          ? { recordRef: rec.recordRef.trim().slice(0, 80) }
          : {}),
        module: typeof rec.module === 'string' ? rec.module.trim().slice(0, 32) : undefined,
        sourceOrigin: validUrl ? 'web_grounded' : 'verified_record',
      });
    }
  }
  return out.slice(0, 10);
}

function parseJsonSafe(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function runAegisOneOrchestration(
  geminiService: GeminiServiceManager,
  req: AegisOneOrchestrateRequest
): Promise<AegisOneOrchestrateResponse> {
  const startMs = Date.now();
  const traceId = `aegis1-${startMs.toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const question = String(req.question || '').trim().slice(0, 1400);
  const activeModule = String(req.activeModule || 'overview').toLowerCase().trim().slice(0, 32);
  const orgScopeLabel = String(req.orgScopeLabel || 'All Workspaces').trim().slice(0, 100);
  const restrictedModules = Array.isArray(req.restrictedModules)
    ? req.restrictedModules.map((m) => String(m).toLowerCase().trim()).filter(Boolean).slice(0, 12)
    : [];
  const wantSearch = Boolean(req.useWebSearch);
  const multiAgent = req.multiAgent !== false;
  const detailMode: 'concise' | 'detailed' = req.detailMode === 'detailed' ? 'detailed' : 'concise';

  const rbac = enforceAegisOneRbac({
    rawRole: req.userRole,
    isPlatformAdmin: Boolean(req.isPlatformAdmin),
    restrictedModules,
  });
  if (!rbac.allowed) {
    throw new GeminiServiceError({
      message: rbac.denialReason || 'Insufficient role permissions for AI orchestration.',
      status: 403,
      code: 'GEMINI_AUTH_ERROR',
      retryable: false,
      quotaScope: 'standard',
      upstreamMessage: rbac.denialReason,
    });
  }

  const plan = planSpecialistAgents({
    question,
    activeModule,
    multiAgent,
    restrictedModules,
  });

  const allowlistedUrls = new Set<string>();
  for (const rawUrl of Array.isArray(req.verifiedContextUrls) ? req.verifiedContextUrls.slice(0, 40) : []) {
    const clean = sanitizeOrchestratorUrl(rawUrl);
    if (clean) allowlistedUrls.add(clean);
  }

  const retrievedList = Array.isArray(req.retrievedRecords) ? req.retrievedRecords.slice(0, 12) : [];
  const hasRetrievedRecords = retrievedList.length > 0;
  const route = routeAssistantQuery({
    question,
    activeModule,
    useWebSearch: wantSearch,
    detailMode,
    heliumCircuitOpen: geminiService.isScopeOpen('helium_daily'),
    workspaceContext: req.workspaceContext,
  });

  const compactContext = compactWorkspaceContext(String(req.workspaceContext || ''), detailMode === 'detailed' ? 3600 : 2600);
  const compactHist = compactConversationHistory(req.history, 5, 280);
  const retrievedSummary = retrievedList.length
    ? retrievedList
        .map(
          (r) =>
            `- [${r.module.toUpperCase()} | ${r.category} | ${r.dataOrigin || 'unknown'}] ${r.title}: ${String(r.snippet || '').slice(0, 140)}`
        )
        .join('\n')
    : 'No matching workspace records retrieved for this query.';

  const systemInstruction = [
    'You are AEGIS ONE, the unified multi-agent regulatory intelligence orchestrator for Indian enterprises.',
    'Coordinate the specified specialist agents in ONE concise, evidence-grounded JSON response.',
    'NON-NEGOTIABLE RULES:',
    '- NEVER invent laws, dates, URLs, SHA-256 hashes, case numbers, or completed actions.',
    '- Only cite URLs explicitly present in the Verified Allowlisted URLs list or live search grounding.',
    '- Label gaps honestly in missingData and limitations. Distinguish verified records from AI reasoning.',
    '- Any action creating a deadline or verifying a regulatory update MUST have requiresHumanApproval=true; never claim you executed it.',
    '- Return STRICT JSON ONLY (no markdown fences) matching this exact schema:',
    '{"reply":"concise markdown answer","intent":"regulatory_check|compliance_status|risk_triage|document_evidence|cross_module_workflow|general_guidance","confidence":"high|medium|low","agentReports":[{"agentId":"regulatory|compliance|risk|document","summary":"1-2 sentences","findings":["bullet"],"confidence":"high|medium|low","citations":[{"label":"...","recordRef":"optional id","url":"optional allowlisted url","module":"slug"}]}],"recommendations":[{"title":"short title","rationale":"grounded reason","module":"slug","priority":"high|medium|low","evidenceRefs":["case/policy ref"],"requiresApproval":true}],"proposedActions":[{"title":"short action","description":"why","actionType":"navigate_module|inspect_case|create_deadline|verify_regulatory_update|open_search","targetModule":"slug","riskLevel":"high|medium|low","requiresHumanApproval":true,"payload":{"caseId":"","updateId":"","deadlineTitle":"","deadlineAuthority":"","deadlineJurisdiction":"","deadlineDueDate":"YYYY-MM-DD","deadlineNotes":"","searchQuery":""}}],"sourceReferences":[{"label":"...","recordRef":"...","url":"optional allowlisted url","module":"slug"}],"limitations":["..."],"missingData":["..."],"followUpSuggestions":["short follow-up question"]}',
  ].join('\n');

  const promptText = [
    `Active Module: ${activeModule.toUpperCase()} | Scope: ${orgScopeLabel} | Role: ${rbac.role}`,
    `Intent: ${plan.intent} | Activated Specialist Agents: ${plan.activated.join(', ')}${plan.restricted.length ? ` | Restricted: ${plan.restricted.join(', ')}` : ''}`,
    `Retrieved Cross-Module Records:\n${retrievedSummary}`,
    `Workspace Context:\n${compactContext}`,
    `Verified Allowlisted URLs:\n${allowlistedUrls.size ? Array.from(allowlistedUrls).join('\n') : '(none supplied)'}`,
    compactHist ? `Recent Conversation:\n${compactHist}` : '',
    `User Query: ${question}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const contextDigest = crypto
    .createHash('sha256')
    .update(`${compactContext}\0${retrievedSummary}\0${compactHist}\0${rbac.role}\0${restrictedModules.join(',')}`)
    .digest('hex')
    .slice(0, 24);

  const primaryModel = wantSearch ? 'gemini-helium' : route.model;
  const primaryScope = wantSearch ? 'google_search' : primaryModel === 'gemini-helium' ? 'helium_daily' : 'standard';

  const invokeModel = async (modelId: 'gemini-3.5-flash-lite' | 'gemini-helium', quotaScope: 'standard' | 'helium_daily' | 'google_search') => {
    return geminiService.execute({
      operation: wantSearch ? 'aegis_one_orchestrate_search' : 'aegis_one_orchestrate',
      module: 'AEGIS_ONE',
      model: modelId,
      quotaScope,
      cacheKeyParts: [
        question.toLowerCase().slice(0, 400),
        activeModule,
        orgScopeLabel,
        rbac.role,
        multiAgent,
        detailMode,
        wantSearch,
        contextDigest,
      ],
      cacheTtlMs: wantSearch ? 5 * 60_000 : 5 * 60_000,
      timeoutMs: wantSearch ? 38_000 : 25_000,
      maxRetries: modelId === 'gemini-helium' ? 0 : 1,
      task: async (ai) => {
        const interaction = await ai.interactions.create({
          model: modelId,
          input: promptText,
          system_instruction: systemInstruction,
          ...(modelId === 'gemini-helium' ? { generation_config: { thinking_level: 'low' as const } } : {}),
          ...(wantSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
          store: false,
        });

        const rawText = interaction.output_text?.trim() || '';
        if (!rawText) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.serviceUnavailable,
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: true,
            quotaScope,
            upstreamMessage: 'AEGIS ONE orchestrator returned empty output.',
          });
        }

        const groundedCitations: AegisOneCitation[] = [];
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url) {
                    const cleanUrl = sanitizeOrchestratorUrl(ann.url);
                    if (cleanUrl) {
                      allowlistedUrls.add(cleanUrl);
                      if (!groundedCitations.some((c) => c.url === cleanUrl)) {
                        groundedCitations.push({
                          label: (ann.title || cleanUrl).slice(0, 140),
                          url: cleanUrl,
                          module: 'regulus',
                          sourceOrigin: 'web_grounded',
                        });
                      }
                    }
                  }
                }
              }
            }
          }
        }

        return {
          rawText,
          groundedCitations,
          totalTokens: interaction.usage?.total_tokens ?? null,
        };
      },
    });
  };

  let execResult;
  try {
    execResult = await invokeModel(primaryModel, primaryScope);
  } catch (err) {
    // Graceful automatic fallback to gemini-3.5-flash-lite if helium daily quota tripped on non-search query
    if (!wantSearch && primaryModel === 'gemini-helium' && err instanceof GeminiServiceError && err.status === 429) {
      execResult = await invokeModel('gemini-3.5-flash-lite', 'standard');
    } else {
      throw err;
    }
  }

  const parsed = parseJsonSafe(execResult.data.rawText);
  const reply =
    typeof parsed?.reply === 'string' && parsed.reply.trim()
      ? parsed.reply.trim().slice(0, 4000)
      : execResult.data.rawText.slice(0, 3500);

  const rawIntent = String(parsed?.intent || plan.intent).trim().toLowerCase() as AegisOneIntent;
  const intent: AegisOneIntent = VALID_INTENTS.has(rawIntent) ? rawIntent : plan.intent;
  const rawConf = String(parsed?.confidence || 'medium').toLowerCase() as ConfidenceLevel;
  const confidence: ConfidenceLevel = VALID_CONFIDENCE.has(rawConf) ? rawConf : 'medium';

  const activatedAgents = sanitizeAgentReports({
    rawReports: parsed?.agentReports,
    activatedIds: plan.activated,
    restrictedIds: plan.restricted,
    allowlistedUrls,
    hasRetrievedRecords,
  });

  const recommendations = sanitizeRecommendations(parsed?.recommendations, activeModule);
  const proposedActions = sanitizeProposedActions({
    rawActions: parsed?.proposedActions,
    traceId,
    createdAt: execResult.retrievedAt,
    restrictedModules,
  });
  const sourceReferences = sanitizeVerifiedCitations({
    rawRefs: parsed?.sourceReferences,
    groundedUrls: execResult.data.groundedCitations,
    allowlistedUrls,
  });

  const limitations = [
    ...(Array.isArray(parsed?.limitations)
      ? parsed.limitations.map((l) => String(l || '').trim().slice(0, 220)).filter(Boolean).slice(0, 4)
      : []),
    'AI-assisted orchestration synthesizes authorized workspace data and is not formal legal advice.',
  ].slice(0, 5);

  const missingData = Array.isArray(parsed?.missingData)
    ? parsed.missingData.map((m) => String(m || '').trim().slice(0, 220)).filter(Boolean).slice(0, 5)
    : [];

  const followUpSuggestions = Array.isArray(parsed?.followUpSuggestions)
    ? parsed.followUpSuggestions.map((f) => String(f || '').trim().slice(0, 120)).filter(Boolean).slice(0, 3)
    : [];

  const suggestedModule =
    recommendations[0]?.module ||
    detectSuggestedModule(reply, activeModule === 'overview' ? 'overview' : activeModule);

  return {
    traceId,
    reply,
    intent,
    activeModule,
    activatedAgents,
    recommendations,
    proposedActions,
    sourceReferences,
    limitations,
    missingData,
    confidence,
    humanVerificationStatus: 'pending_human_review',
    followUpSuggestions,
    model: execResult.model,
    routingTier: route.tier,
    cached: execResult.cached,
    cacheAgeSeconds: execResult.cacheAgeSeconds,
    totalMs: Date.now() - startMs,
    totalTokens: execResult.data.totalTokens,
    retrievedAt: execResult.retrievedAt,
    ...(rbac.rbacNotice ? { rbacNotice: rbac.rbacNotice } : {}),
    suggestedModule,
  };
}
