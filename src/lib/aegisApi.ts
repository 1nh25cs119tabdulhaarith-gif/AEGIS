import {
  ALLOWED_UPLOAD_EXTENSIONS,
  FIELD_LIMITS,
  type AssistantResponsePayload,
  type AtlasComparisonResult,
  type ConfidenceLevel,
  type ExtractedDocumentPayload,
  type GenesisExtractionResult,
  type GroundedCitation,
  type RegulatoryChangeType,
  type VoiceTranscriptionResult,
} from '../types/aegis';

export const CLIENT_ERROR_MESSAGES = {
  quotaExceeded:
    'AI service quota temporarily exceeded. Previously saved information remains available. New AI analysis will resume when the API quota becomes available.',
  serviceUnavailable: 'AI service temporarily unavailable. Please try again later.',
  networkFailure: 'Unable to connect to the AI service. Please check your connection.',
} as const;

export class AegisApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  readonly quotaScope?: string;

  constructor(params: {
    message: string;
    status: number;
    code?: string;
    retryable?: boolean;
    retryAfterSeconds?: number | null;
    quotaScope?: string;
  }) {
    super(params.message);
    this.name = 'AegisApiError';
    this.status = params.status;
    this.code = params.code;
    this.retryable = Boolean(params.retryable);
    this.retryAfterSeconds = params.retryAfterSeconds ?? null;
    this.quotaScope = params.quotaScope;
  }
}

// Client-side in-flight deduplication prevents accidental double-clicks from firing duplicate AI requests.
const inFlightRequests = new Map<string, Promise<unknown>>();

async function aegisFetchJson<T>(
  url: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    timeoutMs?: number;
    dedupKey?: string;
    fallbackError?: string;
  } = {}
): Promise<T> {
  const method = options.method ?? 'POST';
  const timeoutMs = options.timeoutMs ?? 45_000;
  const dedupKey = options.dedupKey;

  if (dedupKey) {
    const active = inFlightRequests.get(dedupKey);
    if (active) {
      return active as Promise<T>;
    }
  }

  const run = (async (): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      throw new AegisApiError({
        message: isAbort
          ? 'Unable to connect to the AI service. Please check your connection.'
          : CLIENT_ERROR_MESSAGES.networkFailure,
        status: isAbort ? 504 : 0,
        code: isAbort ? 'CLIENT_TIMEOUT' : 'NETWORK_ERROR',
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }

    if (!res.ok) {
      const retryHeader = res.headers.get('Retry-After');
      const headerSeconds = retryHeader && Number.isFinite(Number(retryHeader)) ? Number(retryHeader) : null;
      const bodyRetrySeconds =
        typeof payload.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : headerSeconds;

      const defaultMsg =
        res.status === 429
          ? CLIENT_ERROR_MESSAGES.quotaExceeded
          : res.status >= 500
            ? CLIENT_ERROR_MESSAGES.serviceUnavailable
            : options.fallbackError || 'Request failed.';

      throw new AegisApiError({
        message:
          typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : defaultMsg,
        status: res.status,
        code: typeof payload.code === 'string' ? payload.code : undefined,
        retryable: typeof payload.retryable === 'boolean' ? payload.retryable : res.status === 429 || res.status >= 500,
        retryAfterSeconds: bodyRetrySeconds,
        quotaScope: typeof payload.quotaScope === 'string' ? payload.quotaScope : undefined,
      });
    }

    return payload as T;
  })();

  if (dedupKey) {
    inFlightRequests.set(dedupKey, run);
  }

  try {
    return await run;
  } finally {
    if (dedupKey) inFlightRequests.delete(dedupKey);
  }
}

export function validateUploadFile(file: File): string | null {
  if (file.size === 0) {
    return 'The selected file is empty (0 bytes).';
  }
  if (file.size > FIELD_LIMITS.maxUploadBytes) {
    return `File exceeds the ${Math.round(FIELD_LIMITS.maxUploadBytes / (1024 * 1024))} MB limit.`;
  }
  const lower = file.name.toLowerCase();
  const allowed = ALLOWED_UPLOAD_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!allowed) {
    return `Unsupported file format. Allowed: ${ALLOWED_UPLOAD_EXTENSIONS.join(', ')}.`;
  }
  return null;
}

export async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 64);
  }
  return `fallback-${file.size}-${Date.now().toString(16)}`.slice(0, 64);
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file bytes.'));
    reader.readAsDataURL(file);
  });
}

function isTextLikeFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    file.type.startsWith('text/') ||
    file.type === 'application/json' ||
    name.endsWith('.txt') ||
    name.endsWith('.csv') ||
    name.endsWith('.md') ||
    name.endsWith('.json') ||
    name.endsWith('.log')
  );
}

export async function extractDocumentViaServer(
  file: File,
  mode: 'auto' | 'deterministic' = 'auto'
): Promise<ExtractedDocumentPayload & { cached?: boolean; cacheAgeSeconds?: number }> {
  const validationErr = validateUploadFile(file);
  if (validationErr) throw new Error(validationErr);

  const textLike = isTextLikeFile(file);

  if (mode === 'deterministic') {
    if (!textLike) {
      throw new Error(
        'Deterministic text parsing only supports plain-text files (.txt, .csv, .md, .json). Use Extract File for PDF/image files.'
      );
    }
    const text = await file.text();
    return aegisFetchJson<ExtractedDocumentPayload>('/api/veritas/parse-text', {
      body: { text, fileName: file.name },
      fallbackError: 'Local document text parsing failed.',
    });
  }

  let body: Record<string, unknown>;
  if (textLike) {
    const textContent = await file.text();
    body = {
      fileName: file.name,
      mimeType: file.type || 'text/plain',
      textContent,
    };
  } else {
    const base64Data = await fileToBase64(file);
    body = {
      fileName: file.name,
      mimeType: file.type || 'application/pdf',
      base64Data,
    };
  }

  return aegisFetchJson<ExtractedDocumentPayload & { cached?: boolean; cacheAgeSeconds?: number }>(
    '/api/veritas/extract',
    {
      body,
      timeoutMs: 45_000,
      dedupKey: `veritas_extract:${file.name}:${file.size}:${file.lastModified}`,
      fallbackError: 'Document extraction failed.',
    }
  );
}

export interface RegulusResearchResponse {
  query: string;
  country: string;
  state: string;
  industry: string;
  summaryMarkdown: string;
  citations: GroundedCitation[];
  retrievedAt: string;
  disclaimer: string;
  cached?: boolean;
  cacheAgeSeconds?: number;
}

export async function runRegulusResearch(params: {
  query: string;
  country: string;
  state: string;
  industry: string;
  forceRefresh?: boolean;
}): Promise<RegulusResearchResponse> {
  return aegisFetchJson<RegulusResearchResponse>('/api/regulus/research', {
    body: params,
    timeoutMs: 45_000,
    dedupKey: `regulus_research:${params.query.trim().toLowerCase()}:${params.country}:${params.state}:${params.industry}`,
    fallbackError: 'Regulatory research failed.',
  });
}

export async function transcribeAudioViaServer(params: {
  audioBlob: Blob;
  languageCode: string;
  languageName: string;
}): Promise<VoiceTranscriptionResult> {
  const base64Audio = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio recording.'));
    reader.readAsDataURL(params.audioBlob);
  });

  return aegisFetchJson<VoiceTranscriptionResult>('/api/voice/transcribe', {
    body: {
      base64Audio,
      mimeType: params.audioBlob.type || 'audio/webm',
      languageCode: params.languageCode,
      languageName: params.languageName,
    },
    timeoutMs: 40_000,
    fallbackError: 'Voice transcription failed.',
  });
}

export async function extractGenesisProfileViaServer(params: {
  text: string;
  languageCode: string;
}): Promise<GenesisExtractionResult> {
  return aegisFetchJson<GenesisExtractionResult>('/api/genesis/extract', {
    body: params,
    timeoutMs: 30_000,
    dedupKey: `genesis_extract:${params.languageCode}:${params.text.trim().slice(0, 120)}`,
    fallbackError: 'Business profile extraction failed.',
  });
}

export async function compareStatesViaServer(params: {
  primaryState: string;
  targetState: string;
  industry: string;
  businessActivity?: string;
  forceRefresh?: boolean;
}): Promise<AtlasComparisonResult & { cached?: boolean; cacheAgeSeconds?: number }> {
  return aegisFetchJson<AtlasComparisonResult & { cached?: boolean; cacheAgeSeconds?: number }>(
    '/api/atlas/compare',
    {
      body: params,
      timeoutMs: 45_000,
      dedupKey: `atlas_compare:${params.primaryState}:${params.targetState}:${params.industry}:${params.businessActivity || ''}`,
      fallbackError: 'State comparison failed.',
    }
  );
}

export interface ScribeDraftResponse {
  draftType: string;
  draftMarkdown: string;
  generatedAt: string;
  disclaimer: string;
  cached?: boolean;
}

export async function generateScribeDraftViaServer(params: {
  draftType: string;
  entityName: string;
  primaryState: string;
  extractedSummary: string;
  additionalContext: string;
}): Promise<ScribeDraftResponse> {
  return aegisFetchJson<ScribeDraftResponse>('/api/scribe/draft', {
    body: params,
    timeoutMs: 35_000,
    dedupKey: `scribe_draft:${params.draftType}:${params.entityName}:${params.primaryState}:${params.extractedSummary.slice(0, 100)}`,
    fallbackError: 'Draft generation failed.',
  });
}

export interface ConversationResponse {
  reply: string;
  languageCode: string;
  suggestedModule: string | null;
  repliedAt: string;
  disclaimer: string;
}

export async function sendConversationMessageViaServer(params: {
  message: string;
  languageCode: string;
  languageName: string;
  workspaceSummary: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<ConversationResponse> {
  return aegisFetchJson<ConversationResponse>('/api/conversation', {
    body: params,
    timeoutMs: 30_000,
    dedupKey: `conversation:${params.languageCode}:${params.message.trim().slice(0, 120)}`,
    fallbackError: 'Conversation request failed.',
  });
}

export interface MonitoredUpdateCandidate {
  title: string;
  authority: string;
  jurisdiction: string;
  country: string;
  state: string;
  industry: string;
  changeType: RegulatoryChangeType;
  publicationDate: string;
  summary: string;
  explanation: string;
  supportingEvidence: string[];
  sourceUrl: string;
  affectedIndustries: string[];
  confidence: ConfidenceLevel;
  retrievedAt: string;
  retrievalMode?: 'official_source_ai' | 'official_source_only' | 'google_search_grounded';
  aiAnalysisStatus?: 'analyzed' | 'pending_quota' | 'skipped_unchanged' | 'unavailable';
  contentHash?: string;
  version?: number;
}

export interface RegulusSourceOutcome {
  sourceId: string;
  label: string;
  ok: boolean;
  itemCount: number;
  status: number | null;
  error?: string;
}

export interface RegulusMonitorStatusSnapshot {
  status: 'idle' | 'ok' | 'degraded_source_only' | 'quota_paused' | 'error';
  sourceStatus?: 'idle' | 'ok' | 'partial' | 'error';
  aiAnalysisStatus?: 'idle' | 'ok' | 'quota_paused' | 'not_configured' | 'error';
  searchGroundingStatus?: 'available' | 'quota_paused' | 'unavailable';
  lastSuccessfulScanAt: string | null;
  lastSuccessfulSourceScanAt?: string | null;
  lastSuccessfulAiAnalysisAt?: string | null;
  lastAttemptAt: string | null;
  lastErrorMessage: string | null;
  lastErrorCode: string | null;
  failureReason?:
    | 'temporary_rate_limit'
    | 'daily_quota_exhausted'
    | 'billing_or_plan_quota'
    | 'search_grounding_quota'
    | null;
  hardPaused?: boolean;
  requiresManualProbe?: boolean;
  nextEligibleRetryAt?: string | null;
  lastUpdateCount: number;
  lastSkippedUnchangedCount?: number;
  lastScopeLabel: string | null;
  queuedJobCount?: number;
  activeScopeJobs?: number;
  cachedItemCount?: number;
  cooldownRemainingSeconds: number;
  openUntil: string | null;
  geminiConfigured: boolean;
  standardCircuitState: 'closed' | 'open';
  searchCircuitState: 'closed' | 'open';
  sourceOutcomes?: RegulusSourceOutcome[];
}

export interface RegulatoryMonitorResponse {
  updates: MonitoredUpdateCandidate[];
  citations: GroundedCitation[];
  scanNotes: string;
  retrievedAt: string;
  disclaimer: string;
  cached?: boolean;
  deduplicated?: boolean;
  cacheAgeSeconds?: number;
  skippedUnchangedCount?: number;
  queuedForAiCount?: number;
  sourceOutcomes?: RegulusSourceOutcome[];
  parseError?: boolean;
  monitorStatus?: RegulusMonitorStatusSnapshot;
}

export async function fetchRegulusMonitorStatus(): Promise<RegulusMonitorStatusSnapshot> {
  return aegisFetchJson<RegulusMonitorStatusSnapshot>('/api/regulus/monitor/status', {
    method: 'GET',
    timeoutMs: 10_000,
    dedupKey: 'regulus_monitor_status',
    fallbackError: 'Unable to fetch monitoring status.',
  });
}

export async function fetchAiServiceStatus(): Promise<Record<string, unknown>> {
  return aegisFetchJson<Record<string, unknown>>('/api/ai/status', {
    method: 'GET',
    timeoutMs: 10_000,
    dedupKey: 'ai_service_status',
    fallbackError: 'Unable to fetch AI service status.',
  });
}

export async function runRegulatoryMonitorViaServer(params: {
  country: string;
  states: string[];
  industries: string[];
  focusTopic?: string;
  forceRefresh?: boolean;
  useSearchGrounding?: boolean;
  manualRetry?: boolean;
}): Promise<RegulatoryMonitorResponse> {
  const dedupKey = `regulus_monitor:${Boolean(params.useSearchGrounding)}:${params.country}:${[...params.states].sort().join(',')}:${[...params.industries].sort().join(',')}:${(params.focusTopic || '').trim().toLowerCase()}`;
  return aegisFetchJson<RegulatoryMonitorResponse>('/api/regulus/monitor', {
    body: params,
    timeoutMs: 35_000,
    dedupKey,
    fallbackError: 'Live regulatory monitoring failed.',
  });
}

export async function probeRegulusQuotaViaServer(scope: 'standard' | 'google_search' = 'standard'): Promise<{
  ok: boolean;
  scope: 'standard' | 'google_search';
  restored: boolean;
  queueResult?: { processed: number; remaining: number; pausedByQuota: boolean };
  monitorStatus?: RegulusMonitorStatusSnapshot;
  error?: string;
}> {
  return aegisFetchJson('/api/regulus/monitor/probe', {
    body: { scope },
    timeoutMs: 25_000,
    dedupKey: `regulus_probe:${scope}`,
    fallbackError: 'Quota availability check failed.',
  });
}

export type AssistantDetailMode = 'concise' | 'detailed';

export interface AssistantStreamMeta {
  model?: string;
  routingTier?: string;
  cached?: boolean;
  cacheAgeSeconds?: number;
  ttftMs?: number;
  totalMs?: number;
  totalTokens?: number | null;
  estimatedInputTokens?: number;
}

export interface AssistantStreamAck {
  status: 'streaming' | 'cached';
  model: string;
  routingTier: string;
  label: string;
  routingNote?: string | null;
  estimatedInputTokens?: number;
  cached?: boolean;
}

export type AssistantResponseWithMeta = AssistantResponsePayload & AssistantStreamMeta;

export async function askCentralAssistantViaServer(params: {
  question: string;
  activeModule: string;
  orgScopeLabel: string;
  workspaceContext: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  useWebSearch?: boolean;
  detailMode?: AssistantDetailMode;
}): Promise<AssistantResponseWithMeta> {
  const mode = params.detailMode === 'detailed' ? 'detailed' : 'concise';
  return aegisFetchJson<AssistantResponseWithMeta>('/api/assistant', {
    body: { ...params, detailMode: mode },
    timeoutMs: params.useWebSearch ? 45_000 : 28_000,
    dedupKey: `assistant:${params.activeModule}:${Boolean(params.useWebSearch)}:${mode}:${params.question.trim().toLowerCase().slice(0, 120)}`,
    fallbackError: 'Central AI Assistant request failed.',
  });
}

export async function streamCentralAssistantViaServer(
  params: {
    question: string;
    activeModule: string;
    orgScopeLabel: string;
    workspaceContext: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    useWebSearch?: boolean;
    detailMode?: AssistantDetailMode;
  },
  handlers: {
    signal?: AbortSignal;
    onAck?: (ack: AssistantStreamAck) => void;
    onDelta?: (text: string, ttftMs?: number) => void;
    onDone?: (payload: AssistantResponseWithMeta) => void;
  }
): Promise<AssistantResponseWithMeta> {
  const mode = params.detailMode === 'detailed' ? 'detailed' : 'concise';
  let res: Response;
  try {
    res = await fetch('/api/assistant/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ ...params, detailMode: mode }),
      signal: handlers.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    throw new AegisApiError({
      message: CLIENT_ERROR_MESSAGES.networkFailure,
      status: 0,
      code: 'NETWORK_ERROR',
      retryable: true,
    });
  }

  if (!res.ok) {
    let payload: Record<string, unknown> = {};
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }
    throw new AegisApiError({
      message:
        typeof payload.error === 'string' && payload.error.trim()
          ? payload.error.trim()
          : res.status === 429
            ? CLIENT_ERROR_MESSAGES.quotaExceeded
            : CLIENT_ERROR_MESSAGES.serviceUnavailable,
      status: res.status,
      code: typeof payload.code === 'string' ? payload.code : undefined,
      retryable: res.status === 429 || res.status >= 500,
    });
  }

  if (!res.body) {
    throw new AegisApiError({
      message: CLIENT_ERROR_MESSAGES.serviceUnavailable,
      status: 502,
      code: 'STREAM_UNSUPPORTED',
      retryable: true,
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalPayload: AssistantResponseWithMeta | null = null;

  const processBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, '');
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (!dataLines.length) return;
    const rawData = dataLines.join('\n');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'ack') {
      handlers.onAck?.(parsed as unknown as AssistantStreamAck);
    } else if (eventName === 'delta') {
      const text = typeof parsed.text === 'string' ? parsed.text : '';
      const ttftMs = typeof parsed.ttftMs === 'number' ? parsed.ttftMs : undefined;
      if (text) handlers.onDelta?.(text, ttftMs);
    } else if (eventName === 'done') {
      finalPayload = parsed as unknown as AssistantResponseWithMeta;
      handlers.onDone?.(finalPayload);
    } else if (eventName === 'error') {
      throw new AegisApiError({
        message:
          typeof parsed.error === 'string' && parsed.error.trim()
            ? parsed.error.trim()
            : CLIENT_ERROR_MESSAGES.serviceUnavailable,
        status: typeof parsed.status === 'number' ? parsed.status : 502,
        code: typeof parsed.code === 'string' ? parsed.code : undefined,
        retryable: typeof parsed.retryable === 'boolean' ? parsed.retryable : false,
        retryAfterSeconds:
          typeof parsed.retryAfterSeconds === 'number' ? parsed.retryAfterSeconds : null,
        quotaScope: typeof parsed.quotaScope === 'string' ? parsed.quotaScope : undefined,
      });
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        if (block.trim()) processBlock(block);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const block of buffer.split('\n\n')) {
        if (block.trim()) processBlock(block);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors
      }
      throw err;
    }
    throw err;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore already-released lock
    }
  }

  if (!finalPayload) {
    throw new AegisApiError({
      message: 'Response stream ended before completion. Please try again.',
      status: 502,
      code: 'STREAM_INCOMPLETE',
      retryable: true,
    });
  }

  return finalPayload;
}
