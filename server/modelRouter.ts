export type QueryComplexityTier =
  | 'simple'
  | 'summary'
  | 'extraction'
  | 'complex'
  | 'deep_reasoning';

export interface ModelRouteDecision {
  tier: QueryComplexityTier;
  model: 'gemini-3.5-flash-lite' | 'gemini-helium';
  thinkingLevel: 'minimal' | 'low' | 'medium';
  maxHistoryTurns: number;
  maxHistoryCharsPerTurn: number;
  maxWorkspaceChars: number;
  systemInstruction: string;
  label: string;
  fallbackModel?: 'gemini-3.5-flash-lite';
  usedFallback?: boolean;
  routingNote?: string;
}

const SIMPLE_PATTERNS =
  /^(hi|hello|hey|thanks|thank you|ok|what is|what does|define|meaning of|stand for|which module|where do i|how do i open)\b/i;

const DEEP_REASONING_PATTERNS =
  /\b(contradict|contradiction|multi[- ]document|reconcile|mismatch|conflict between|legal discrepancy|cross[- ]verify|audit trail|evidence chain|root cause)\b/i;

const COMPLEX_PATTERNS =
  /\b(compare|inter[- ]?state|expansion|expand|strategy|workflow|roadmap|regulation|compliance plan|risk assessment|penalty|deadline impact|readiness score|analyze|analyse|obligation|maharashtra|karnataka|tamil nadu|delhi|gujarat|telangana)\b/i;

const SUMMARY_PATTERNS =
  /\b(summariz|summaris|recap|overview|brief me|list all|top priorities|status of|what are my|pending)\b/i;

const EXTRACTION_PATTERNS =
  /\b(extract|parse|pull fields|get dates|expiry date from|entity name from)\b/i;

const MODULE_SLUGS = [
  'veritas',
  'regulus',
  'scribe',
  'atlas',
  'chronos',
  'sentinel',
  'oracle',
  'nexus',
  'lexicon',
  'prism',
  'vault',
  'genesis',
] as const;

export function detectSuggestedModule(text: string, fallback = 'overview'): string {
  const upper = text.toUpperCase();
  for (const slug of MODULE_SLUGS) {
    if (upper.includes(slug.toUpperCase())) return slug;
  }
  return fallback;
}

/**
 * Deterministic zero-token query classifier that picks the fastest capable supported
 * Gemini model and tightens prompt/history budgets per task complexity.
 */
export function routeAssistantQuery(params: {
  question: string;
  activeModule?: string;
  useWebSearch?: boolean;
  detailMode?: 'concise' | 'detailed';
  heliumCircuitOpen?: boolean;
  workspaceContext?: string;
}): ModelRouteDecision {
  const q = params.question.trim();
  const detailed = params.detailMode === 'detailed';
  const wordCount = q.split(/\s+/).filter(Boolean).length;
  const hasRealWorkspaceContent =
    Boolean(params.workspaceContext) &&
    !/no (real |live )?workspace records/i.test(params.workspaceContext || '');

  // Keep concise system prompt to cut input tokens & latency.
  const baseGuard =
    'You are AEGIS OneVoice, a grounded regulatory assistant for Indian businesses. Cite only provided workspace facts; never invent laws, dates, URLs, or case numbers. Not legal advice. Mention relevant modules (VERITAS, REGULUS, ORACLE, ATLAS, CHRONOS, SENTINEL, SCRIBE, VAULT, PRISM, GENESIS, NEXUS, LEXICON) in uppercase.';

  if (DEEP_REASONING_PATTERNS.test(q) && (wordCount >= 8 || hasRealWorkspaceContent)) {
    // Prefer gemini-helium only when its quota circuit is closed; fall back honestly to flash-lite otherwise.
    if (!params.heliumCircuitOpen && !params.useWebSearch) {
      return {
        tier: 'deep_reasoning',
        model: 'gemini-helium',
        thinkingLevel: 'low',
        fallbackModel: 'gemini-3.5-flash-lite',
        maxHistoryTurns: 4,
        maxHistoryCharsPerTurn: 300,
        maxWorkspaceChars: detailed ? 3200 : 2200,
        label: 'Advanced reasoning model',
        systemInstruction: `${baseGuard} For conflicts, remain strictly neutral and list missing evidence before suggesting human review.`,
      };
    }
    return {
      tier: 'deep_reasoning',
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'low',
      usedFallback: Boolean(params.heliumCircuitOpen),
      maxHistoryTurns: 4,
      maxHistoryCharsPerTurn: 280,
      maxWorkspaceChars: detailed ? 2800 : 2000,
      label: params.heliumCircuitOpen
        ? 'Fast model (advanced model quota paused)'
        : 'Efficient reasoning model',
      routingNote: params.heliumCircuitOpen
        ? 'Routed to gemini-3.5-flash-lite because gemini-helium quota is temporarily paused.'
        : undefined,
      systemInstruction: `${baseGuard} Remain strictly neutral on conflicts and highlight evidence gaps requiring human review.`,
    };
  }

  if (EXTRACTION_PATTERNS.test(q)) {
    return {
      tier: 'extraction',
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'minimal',
      maxHistoryTurns: 2,
      maxHistoryCharsPerTurn: 220,
      maxWorkspaceChars: 1800,
      label: 'Fast extraction model',
      systemInstruction: `${baseGuard} Extract exact stated fields only; mark missing items clearly.`,
    };
  }

  if (COMPLEX_PATTERNS.test(q) || wordCount >= 18 || detailed) {
    return {
      tier: 'complex',
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'low',
      maxHistoryTurns: 4,
      maxHistoryCharsPerTurn: 260,
      maxWorkspaceChars: detailed ? 2800 : 2000,
      label: 'Fast reasoning model',
      systemInstruction: `${baseGuard} ${
        detailed
          ? 'Provide structured bullet points, exact risks, missing evidence, and concrete next steps.'
          : 'Stay concise (max 5 short bullets) with exact next module and action.'
      }`,
    };
  }

  if (SUMMARY_PATTERNS.test(q)) {
    return {
      tier: 'summary',
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'minimal',
      maxHistoryTurns: 3,
      maxHistoryCharsPerTurn: 220,
      maxWorkspaceChars: 1800,
      label: 'Fast summary model',
      systemInstruction: `${baseGuard} Summarize concisely with scannable bullets using only supplied facts.`,
    };
  }

  const looksSimple = SIMPLE_PATTERNS.test(q) || wordCount <= 10;
  return {
    tier: looksSimple ? 'simple' : 'summary',
    model: 'gemini-3.5-flash-lite',
    thinkingLevel: 'minimal',
    maxHistoryTurns: 2,
    maxHistoryCharsPerTurn: 180,
    maxWorkspaceChars: hasRealWorkspaceContent ? 1000 : 240,
    label: 'Fast lightweight model',
    systemInstruction: `${baseGuard} Answer in 2-4 crisp sentences unless more detail is explicitly requested.`,
  };
}

export function compactConversationHistory(
  history: unknown,
  maxTurns: number,
  maxCharsPerTurn: number
): string {
  if (!Array.isArray(history) || history.length === 0 || maxTurns <= 0) return '';
  return history
    .slice(-maxTurns)
    .map((m) => {
      const rec = m && typeof m === 'object' ? (m as Record<string, unknown>) : {};
      const role = rec.role === 'assistant' ? 'A' : 'U';
      const text = String(rec.content ?? '').replace(/\s+/g, ' ').trim().slice(0, maxCharsPerTurn);
      return text ? `${role}: ${text}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

export function compactWorkspaceContext(raw: string, maxChars: number): string {
  const trimmed = String(raw || '').replace(/\n{3,}/g, '\n\n').trim();
  if (!trimmed) return 'No workspace records loaded.';
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars).trim()}…`;
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}
