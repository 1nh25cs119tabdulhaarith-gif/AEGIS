import { AegisApiError, CLIENT_ERROR_MESSAGES } from './aegisApi';
import type {
  AegisOneOrchestrateRequest,
  AegisOneOrchestrateResponse,
} from './aegisOneTypes';

export interface AiCircuitHealthItem {
  scope: string;
  state: 'closed' | 'open';
  hardPaused: boolean;
  requiresManualProbe: boolean;
  failureReason: string | null;
  cooldownRemainingSeconds: number;
  tripCount: number;
}

export interface AiUsageTelemetrySnapshot {
  configured: boolean;
  activeRequests: number;
  queueDepth: number;
  cacheEntries: number;
  totals: {
    requests: number;
    success: number;
    cacheHits: number;
    deduplicated: number;
    retries: number;
    quota429: number;
    timeouts: number;
    circuitBlocked: number;
    errors: number;
  };
  circuits: {
    standard: AiCircuitHealthItem;
    helium_daily: AiCircuitHealthItem;
    google_search: AiCircuitHealthItem;
  };
  byModule: Record<string, { requests: number; success: number; cacheHits: number; quota429: number; errors: number }>;
  byModel: Record<string, { requests: number; success: number; quota429: number; errors: number }>;
  recentEvents: Array<{
    timestamp: string;
    module: string;
    operation: string;
    model: string;
    quotaScope: string;
    outcome: string;
    status: number | null;
    durationMs: number;
    message?: string;
  }>;
}

const inFlightOrchestrations = new Map<string, Promise<AegisOneOrchestrateResponse>>();

export async function orchestrateAegisOne(
  params: AegisOneOrchestrateRequest,
  signal?: AbortSignal
): Promise<AegisOneOrchestrateResponse> {
  const dedupKey = `${params.activeModule}:${params.userRole}:${Boolean(params.useWebSearch)}:${Boolean(params.multiAgent)}:${params.detailMode || 'concise'}:${params.question.trim().toLowerCase().slice(0, 140)}`;
  const existing = inFlightOrchestrations.get(dedupKey);
  if (existing && !signal) {
    return existing;
  }

  const run = (async (): Promise<AegisOneOrchestrateResponse> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.useWebSearch ? 46_000 : 32_000);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const res = await fetch('/api/aegis-one/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: controller.signal,
      });

      let payload: Record<string, unknown> = {};
      try {
        payload = (await res.json()) as Record<string, unknown>;
      } catch {
        payload = {};
      }

      if (!res.ok) {
        const retryHeader = res.headers.get('Retry-After');
        const headerSeconds =
          retryHeader && Number.isFinite(Number(retryHeader)) ? Number(retryHeader) : null;
        const retryAfterSeconds =
          typeof payload.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : headerSeconds;
        throw new AegisApiError({
          message:
            typeof payload.error === 'string' && payload.error.trim()
              ? payload.error.trim()
              : res.status === 429
                ? CLIENT_ERROR_MESSAGES.quotaExceeded
                : res.status === 403
                  ? 'Your current role does not permit running AI orchestration.'
                  : CLIENT_ERROR_MESSAGES.serviceUnavailable,
          status: res.status,
          code: typeof payload.code === 'string' ? payload.code : undefined,
          retryable:
            typeof payload.retryable === 'boolean'
              ? payload.retryable
              : res.status === 429 || res.status >= 500,
          retryAfterSeconds,
          quotaScope: typeof payload.quotaScope === 'string' ? payload.quotaScope : undefined,
        });
      }

      return payload as unknown as AegisOneOrchestrateResponse;
    } catch (err) {
      if (err instanceof AegisApiError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        if (signal?.aborted) throw err;
        throw new AegisApiError({
          message: 'AEGIS ONE request timed out. Saved workspace records remain available — please retry.',
          status: 504,
          code: 'CLIENT_TIMEOUT',
          retryable: true,
        });
      }
      throw new AegisApiError({
        message: CLIENT_ERROR_MESSAGES.networkFailure,
        status: 0,
        code: 'NETWORK_ERROR',
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  })();

  if (!signal) {
    inFlightOrchestrations.set(dedupKey, run);
  }
  try {
    return await run;
  } finally {
    inFlightOrchestrations.delete(dedupKey);
  }
}

export async function fetchAiUsageTelemetry(): Promise<AiUsageTelemetrySnapshot> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch('/api/ai/status', {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Status check returned HTTP ${res.status}`);
    }
    return (await res.json()) as AiUsageTelemetrySnapshot;
  } finally {
    clearTimeout(timer);
  }
}
