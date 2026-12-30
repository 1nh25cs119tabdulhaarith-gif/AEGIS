import type { ModuleSlug } from './modules';

export type VoiceTarget =
  | ModuleSlug
  | 'overview'
  | 'audit'
  | 'search'
  | 'notifications'
  | 'assistant'
  | null;

export type VoiceActionType =
  | 'navigate'
  | 'check_status'
  | 'upcoming_deadlines'
  | 'analyze_document'
  | 'show_high_risks'
  | 'generate_report'
  | 'check_regulatory_changes'
  | 'open_search'
  | 'open_notifications'
  | 'draft_document'
  | 'compare_states'
  | 'check_eligibility'
  | 'onboard_org'
  | 'run_automation'
  | 'query_ai';

export interface VoiceIntentResult {
  rawText: string;
  normalizedText: string;
  action: VoiceActionType;
  target: VoiceTarget;
  moduleSlug: ModuleSlug | null;
  label: string;
  requiresConfirmation: boolean;
  confidence: 'high' | 'medium' | 'low';
  spokenAcknowledgement: string;
  isCommand: boolean;
}

export interface VoiceQuickCommand {
  label: string;
  phrase: string;
  target: VoiceTarget;
}

export const VOICE_QUICK_COMMANDS: readonly VoiceQuickCommand[] = [
  { label: 'Compliance status', phrase: 'Check my compliance status', target: 'prism' },
  { label: 'Upcoming deadlines', phrase: 'Find upcoming deadlines', target: 'chronos' },
  { label: 'Analyse document', phrase: 'Analyse this document', target: 'veritas' },
  { label: 'High-risk issues', phrase: 'Show high-risk compliance issues', target: 'sentinel' },
  { label: 'Compliance report', phrase: 'Generate a compliance report', target: 'vault' },
  { label: 'Regulatory changes', phrase: 'Check regulatory changes', target: 'regulus' },
] as const;

const MODULE_DISPLAY_NAMES: Record<Exclude<VoiceTarget, null>, string> = {
  regulus: 'REGULUS (Regulatory Intelligence)',
  veritas: 'VERITAS (Evidence Intelligence)',
  scribe: 'SCRIBE (Document Intelligence)',
  atlas: 'ATLAS (Expansion Intelligence)',
  chronos: 'CHRONOS (Deadline Intelligence)',
  sentinel: 'SENTINEL (Risk Intelligence)',
  oracle: 'ORACLE (Eligibility Intelligence)',
  nexus: 'NEXUS (Workflow Intelligence)',
  lexicon: 'LEXICON (Voice Intelligence)',
  prism: 'PRISM (Analytical Intelligence)',
  vault: 'VAULT (Document Vault & Reports)',
  genesis: 'GENESIS (Business Onboarding)',
  overview: 'Workspace Overview & Risk',
  audit: 'Audit, Access & Workspaces',
  search: 'Global Search',
  notifications: 'Smart Notifications',
  assistant: 'Central AI Assistant',
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getVoiceTargetLabel(target: VoiceTarget): string {
  if (!target) return 'AEGIS Assistant';
  return MODULE_DISPLAY_NAMES[target];
}

export function isVoiceTargetModuleSlug(target: VoiceTarget): target is ModuleSlug {
  if (!target) return false;
  return (
    target !== 'overview' &&
    target !== 'audit' &&
    target !== 'search' &&
    target !== 'notifications' &&
    target !== 'assistant'
  );
}

/**
 * Deterministic zero-token voice command classifier mapping natural-language
 * regulatory commands to all 12 AEGIS modules and core shell actions.
 * Sensitive or heavy actions set `requiresConfirmation: true`.
 */
export function parseVoiceIntent(rawText: string): VoiceIntentResult {
  const normalizedText = normalize(rawText);
  const base = (
    action: VoiceActionType,
    target: VoiceTarget,
    label: string,
    requiresConfirmation: boolean,
    confidence: 'high' | 'medium' | 'low',
    spokenAcknowledgement: string,
    isCommand = true
  ): VoiceIntentResult => ({
    rawText: rawText.trim(),
    normalizedText,
    action,
    target,
    moduleSlug: isVoiceTargetModuleSlug(target) ? target : null,
    label,
    requiresConfirmation,
    confidence,
    spokenAcknowledgement,
    isCommand,
  });

  if (!normalizedText) {
    return base(
      'query_ai',
      null,
      'Ask AEGIS Assistant',
      false,
      'low',
      'I did not catch that. Please speak or type your question.',
      false
    );
  }

  // 0. Explicit Global Search & Smart Notifications take precedence over keyword heuristics
  if (/\b(global search|search workspace|find record|search for)\b/.test(normalizedText)) {
    return base(
      'open_search',
      'search',
      'Open Global Search across all 12 modules',
      false,
      'high',
      'Opening Global Search across all 12 modules.'
    );
  }
  if (/\b(open|show|check|view)\b.*\b(notification|notifications|unread alert|inbox)\b/.test(normalizedText) || /\b(notifications|unread alerts)\b/.test(normalizedText)) {
    return base(
      'open_notifications',
      'notifications',
      'Open Smart Notifications',
      false,
      'high',
      'Opening Smart Notifications.'
    );
  }

  // 1. Report generation (mutating / export action -> require confirmation)
  if (
    /\b(generate|create|export|download|prepare|build)\b.*\b(report|pdf|excel|xlsx|summary export|compliance report|audit report|archive)\b/.test(
      normalizedText
    ) ||
    /\b(compliance report|audit report|export report)\b/.test(normalizedText)
  ) {
    return base(
      'generate_report',
      'vault',
      'Open VAULT to generate and export a compliance report',
      true,
      'high',
      'This will open VAULT where you can generate and export a verified compliance report. Say yes or click confirm to proceed.'
    );
  }

  // 1b. Eligibility rules / ORACLE (must precede generic VERITAS "check ... gst" check)
  if (
    /\b(eligib|applicable registration|which registration|threshold|oracle|gst threshold|fssai|epf|esi)\b/.test(
      normalizedText
    )
  ) {
    return base(
      'check_eligibility',
      'oracle',
      'Open ORACLE to evaluate registration eligibility',
      false,
      'high',
      'Opening ORACLE Eligibility Intelligence to evaluate applicable registrations.'
    );
  }

  // 2. Document analysis (heavy verification workflow -> require confirmation)
  if (
    /\b(analy[sz]e|inspect|verify|scan|check|audit|review)\b.*\b(this |the |my )?(document|pdf|file|lease|license|licence|certificate|evidence|upload|gst)\b/.test(
      normalizedText
    ) ||
    /\b(mismatch|contradiction|trade licen[cs]e|expired doc|expired document)\b/.test(normalizedText)
  ) {
    return base(
      'analyze_document',
      'veritas',
      'Open VERITAS to analyse and verify evidence documents',
      true,
      'high',
      'I can open VERITAS Evidence Intelligence to analyse documents and contradictions. Please confirm to switch.'
    );
  }

  // 3. Regulatory changes & live monitoring (heavy scan -> require confirmation)
  if (
    /\b(check|find|scan|fetch|monitor|show|latest|new)\b.*\b(regulatory|regulation|circular|amendment|rbi|sebi|pib|gazette|law)\b.*\b(change|update|notice|alert|news|monitor)?\b/.test(
      normalizedText
    ) ||
    /\b(regulatory change|regulatory update|regulus scan|live monitor)\b/.test(normalizedText)
  ) {
    return base(
      'check_regulatory_changes',
      'regulus',
      'Open REGULUS to check live regulatory changes and circulars',
      true,
      'high',
      'I can open REGULUS to review official RBI, SEBI, and PIB regulatory updates. Please confirm to proceed.'
    );
  }

  // 4. Draft document / SCRIBE (mutating/drafting workflow -> require confirmation)
  if (
    /\b(draft|write|prepare|compose)\b.*\b(addendum|letter|notice|response|application|document|filing|memo|email)\b/.test(
      normalizedText
    )
  ) {
    return base(
      'draft_document',
      'scribe',
      'Open SCRIBE to prepare a document draft',
      true,
      'high',
      'I can open SCRIBE Document Intelligence to draft that document. Please confirm to proceed.'
    );
  }

  // 5. Multi-state comparison / ATLAS (heavy research workflow -> require confirmation)
  if (
    /\b(compare|expand|expansion|relocat|branch)\b.*\b(state|karnataka|maharashtra|tamil nadu|telangana|kerala|delhi|gujarat|west bengal|india)\b/.test(
      normalizedText
    ) ||
    /\b(expansion intelligence|state comparison|open atlas)\b/.test(normalizedText)
  ) {
    return base(
      'compare_states',
      'atlas',
      'Open ATLAS to compare state regulatory requirements',
      true,
      'high',
      'I can open ATLAS Expansion Intelligence to compare state requirements. Please confirm to continue.'
    );
  }

  // 6. Workflow automation / NEXUS (action trigger -> require confirmation)
  if (
    /\b(run|trigger|start|execute|open)\b.*\b(workflow|automation|pipeline|nexus|orchestrat)\b/.test(
      normalizedText
    )
  ) {
    return base(
      'run_automation',
      'nexus',
      'Open NEXUS workflow automation console',
      true,
      'high',
      'I can open NEXUS to review and run cross-module compliance workflows. Please confirm to proceed.'
    );
  }

  // 7. Upcoming / overdue deadlines / CHRONOS (read-only)
  if (
    /\b(deadline|deadlines|overdue|due date|due soon|upcoming|calendar|renewal date|ics|chronos)\b/.test(
      normalizedText
    )
  ) {
    return base(
      'upcoming_deadlines',
      'chronos',
      'Open CHRONOS to view upcoming and overdue deadlines',
      false,
      'high',
      'Opening CHRONOS Deadline Intelligence to show your upcoming and overdue deadlines.'
    );
  }

  // 8. High-risk compliance issues / SENTINEL (read-only)
  if (
    /\b(high[- ]?risk|critical risk|risks|risk register|escalat|compliance gap|gaps|alerts|issues|sentinel)\b/.test(
      normalizedText
    )
  ) {
    return base(
      'show_high_risks',
      'sentinel',
      'Open SENTINEL to inspect high-risk compliance issues',
      false,
      'high',
      'Opening SENTINEL Risk Intelligence to display high-severity compliance issues.'
    );
  }

  // 9. Compliance status / readiness / PRISM (read-only)
  if (
    /\b(compliance status|readiness|score|posture|metrics|analytics|health|how compliant|check my compliance|prism)\b/.test(
      normalizedText
    )
  ) {
    return base(
      'check_status',
      'prism',
      'Open PRISM to check compliance status and readiness score',
      false,
      'high',
      'Opening PRISM Analytical Intelligence to review your compliance status and readiness score.'
    );
  }

  // 10. Business onboarding / GENESIS
  if (/\b(onboard|add organisation|add organization|new company|new business|business profile|genesis)\b/.test(normalizedText)) {
    return base(
      'onboard_org',
      'genesis',
      'Open GENESIS to onboard or update a business profile',
      false,
      'high',
      'Opening GENESIS Business Onboarding.'
    );
  }

  // 12. Audit log & RBAC settings (sensitive view -> require confirmation)
  if (/\b(audit log|audit trail|access control|permissions|roles|backup|restore|settings)\b/.test(normalizedText)) {
    return base(
      'navigate',
      'audit',
      'Open Audit, Access & Workspaces settings',
      true,
      'medium',
      'I can open the Audit, Access, and Workspaces panel. Please confirm to switch.'
    );
  }

  // 13. Overview / home / direct module navigation ("open <module>", "go to <module>", "show <module>")
  if (/\b(open|go to|switch to|show|navigate to|take me to)\b/.test(normalizedText)) {
    const directMap: Array<[RegExp, VoiceTarget]> = [
      [/\bregulus\b/, 'regulus'],
      [/\bveritas\b/, 'veritas'],
      [/\bscribe\b/, 'scribe'],
      [/\batlas\b/, 'atlas'],
      [/\bchronos\b/, 'chronos'],
      [/\bsentinel\b/, 'sentinel'],
      [/\boracle\b/, 'oracle'],
      [/\bnexus\b/, 'nexus'],
      [/\blexicon\b/, 'lexicon'],
      [/\bprism\b/, 'prism'],
      [/\b(vault|archive)\b/, 'vault'],
      [/\bgenesis\b/, 'genesis'],
      [/\b(overview|dashboard|workspace|home)\b/, 'overview'],
    ];

    for (const [pattern, target] of directMap) {
      if (pattern.test(normalizedText) && target) {
        const label = getVoiceTargetLabel(target);
        return base(
          'navigate',
          target,
          `Open ${label}`,
          false,
          'high',
          `Opening ${label}.`
        );
      }
    }
  }

  // 15. General regulatory question -> route to AI conversation / streaming assistant
  return base(
    'query_ai',
    null,
    'Answer with AEGIS AI Assistant',
    false,
    'low',
    '',
    false
  );
}

/**
 * Classifies a short spoken reply when a confirmation prompt is pending.
 */
export function isConfirmationReply(rawText: string): 'confirm' | 'cancel' | 'unknown' {
  const clean = normalize(rawText);
  if (!clean) return 'unknown';

  const confirmWords = [
    'yes',
    'yeah',
    'yep',
    'confirm',
    'confirmed',
    'proceed',
    'go ahead',
    'do it',
    'ok',
    'okay',
    'sure',
    'continue',
    'haan',
    'ha',
    'yes proceed',
    'yes confirm',
    'yes please',
  ];
  const cancelWords = [
    'no',
    'nope',
    'cancel',
    'stop',
    'abort',
    'never mind',
    'nevermind',
    'dont',
    "don't",
    'skip',
    'dismiss',
    'nahi',
    'no thanks',
    'no cancel',
  ];

  if (cancelWords.some((w) => clean === w || clean.startsWith(`${w} `))) {
    return 'cancel';
  }
  if (confirmWords.some((w) => clean === w || clean.startsWith(`${w} `))) {
    return 'confirm';
  }
  return 'unknown';
}

/**
 * Strips Markdown markup, code fences, and raw URLs so browser speech synthesis
 * reads AI responses cleanly and professionally.
 */
export function sanitizeTextForSpeech(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, ' ') // fenced code blocks
    .replace(/`([^`]+)`/g, '$1') // inline code
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ') // images
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // markdown links -> label
    .replace(/https?:\/\/\S+/g, ' ') // bare URLs
    .replace(/^#{1,6}\s+/gm, '') // headings
    .replace(/^\s*[-*•]\s+/gm, '') // bullet markers
    .replace(/^\s*\d+\.\s+/gm, '') // numbered markers
    .replace(/[*_~>]+/g, ' ') // emphasis / blockquote chars
    .replace(/\|/g, ', ') // table pipes
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Maps browser microphone/media errors to clear, actionable messages.
 */
export function classifyMicError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission denied/i.test(msg)) {
    return 'Microphone permission was blocked. Allow microphone access in your browser site settings, or type your question below.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /no.*device|not found/i.test(msg)) {
    return 'No microphone was detected on this device. Connect a microphone or type your question below.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy in another app or browser tab. Close other audio apps and try again.';
  }
  if (name === 'AbortError') {
    return 'Microphone recording was cancelled.';
  }
  if (name === 'SecurityError') {
    return 'Microphone access requires a secure HTTPS connection.';
  }
  return msg.trim() || 'Unable to start microphone recording. You can continue using text input.';
}

/**
 * Prevents accidental duplicate voice submissions within a short window.
 */
export function isDuplicateVoiceSubmission(
  lastText: string,
  lastAtMs: number,
  nextText: string,
  nowMs: number,
  windowMs = 2500
): boolean {
  const prev = normalize(lastText);
  const curr = normalize(nextText);
  if (!prev || !curr) return false;
  return prev === curr && Math.abs(nowMs - lastAtMs) < windowMs;
}
