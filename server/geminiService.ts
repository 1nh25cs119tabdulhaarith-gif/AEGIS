import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';

export type GeminiQuotaScope = 'standard' | 'helium_daily' | 'google_search';

export type QuotaFailureReason =
  | 'temporary_rate_limit'
  | 'daily_quota_exhausted'
  | 'billing_or_plan_quota'
  | 'search_grounding_quota';

export type GeminiErrorCode =
  | 'GEMINI_NOT_CONFIGURED'
  | 'GEMINI_QUOTA_EXCEEDED'
  | 'GEMINI_AUTH_ERROR'
  | 'GEMINI_NOT_FOUND'
  | 'GEMINI_TIMEOUT'
  | 'GEMINI_NETWORK_ERROR'
  | 'UPSTREAM_ERROR';

export const USER_MESSAGES = {
  quotaExceeded:
    'AI service quota temporarily exceeded. Previously saved information remains available. New AI analysis will resume when the API quota becomes available.',
  regulusQuotaExceeded:
    'REGULUS AI monitoring is temporarily unavailable because the configured AI service quota has been exceeded. Previously verified regulatory records remain accessible.',
  serviceUnavailable: 'AI service temporarily unavailable. Please try again later.',
  networkFailure: 'Unable to connect to the AI service. Please check your connection.',
  notConfigured:
    'AI service is not configured on the server. Previously saved information and deterministic tools remain available.',
  authError:
    'AI service authentication failed. Verify the Gemini API key in Settings > Secrets.',
  notFound: 'Requested AI model or endpoint was not found upstream.',
} as const;

export interface ExtractedUpstreamError {
  status: number | null;
  code: string;
  message: string;
  retryAfterMs: number | null;
  isHardQuota: boolean;
  isRateLimit: boolean;
  isNetwork: boolean;
  isUpstream5xx: boolean;
  failureReason: QuotaFailureReason | null;
}

export class GeminiServiceError extends Error {
  readonly status: number;
  readonly code: GeminiErrorCode;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  readonly quotaScope: GeminiQuotaScope;
  readonly failureReason: QuotaFailureReason | null;
  readonly requiresManualProbe: boolean;
  readonly nextEligibleRetryAt: string | null;
  readonly upstreamMessage: string;

  constructor(params: {
    message: string;
    status: number;
    code: GeminiErrorCode;
    retryable: boolean;
    retryAfterSeconds?: number | null;
    quotaScope?: GeminiQuotaScope;
    failureReason?: QuotaFailureReason | null;
    requiresManualProbe?: boolean;
    nextEligibleRetryAt?: string | null;
    upstreamMessage?: string;
  }) {
    super(params.message);
    this.name = 'GeminiServiceError';
    this.status = params.status;
    this.code = params.code;
    this.retryable = params.retryable;
    this.retryAfterSeconds = params.retryAfterSeconds ?? null;
    this.quotaScope = params.quotaScope ?? 'standard';
    this.failureReason = params.failureReason ?? null;
    this.requiresManualProbe = Boolean(params.requiresManualProbe);
    this.nextEligibleRetryAt = params.nextEligibleRetryAt ?? null;
    this.upstreamMessage = params.upstreamMessage ?? params.message;
  }
}

export interface GeminiExecuteOptions<T> {
  /** Logical operation name for logs & telemetry (e.g., 'regulus_monitor'). */
  operation: string;
  /** Owning AEGIS module name (e.g., 'REGULUS', 'VERITAS'). */
  module: string;
  /** Model identifier passed to @google/genai. */
  model: string;
  /** Quota pool; separating google_search protects standard AI routes when grounding hits 429. */
  quotaScope: GeminiQuotaScope;
  /** Client variant (audio transcription requires v1beta). */
  clientVariant?: 'default' | 'v1beta';
  /** Deterministic cache/deduplication key material (hashed with SHA-256). */
  cacheKeyParts?: unknown[];
  /** TTL in ms for response cache (0 disables caching). */
  cacheTtlMs?: number;
  /** Bypass cache read (still updates cache on success). */
  forceRefresh?: boolean;
  /** Per-attempt timeout in ms. */
  timeoutMs?: number;
  /** Max retries on transient rate limits / 503 / 504 (hard quota errors never retry). */
  maxRetries?: number;
  /** Explicitly permits a single controlled manual probe through a hard-paused circuit (anti-spam throttled). */
  allowManualProbe?: boolean;
  /** Actual Gemini SDK invocation. */
  task: (client: GoogleGenAI) => Promise<T>;
}

export interface GeminiExecuteResult<T> {
  data: T;
  cached: boolean;
  deduplicated: boolean;
  retrievedAt: string;
  cacheAgeSeconds: number;
  attempts: number;
  durationMs: number;
  model: string;
}

export interface CircuitSnapshot {
  scope: GeminiQuotaScope;
  state: 'closed' | 'open';
  hardPaused: boolean;
  requiresManualProbe: boolean;
  failureReason: QuotaFailureReason | null;
  cooldownRemainingSeconds: number;
  openUntil: string | null;
  nextEligibleRetryAt: string | null;
  lastErrorCode: GeminiErrorCode | null;
  lastErrorMessage: string | null;
  lastTriggeredAt: string | null;
  lastManualProbeAt: string | null;
  tripCount: number;
}

export interface AiServiceStatusSnapshot {
  configured: boolean;
  activeRequests: number;
  queueDepth: number;
  maxConcurrent: number;
  minRequestIntervalMs: number;
  cacheEntries: number;
  cacheMaxEntries: number;
  totals: {
    requests: number;
    successes: number;
    cacheHits: number;
    dedupHits: number;
    retries: number;
    quotaErrors429: number;
    circuitBlocked: number;
    timeouts: number;
    otherErrors: number;
  };
  byModule: Record<string, { requests: number; successes: number; cacheHits: number; errors: number; quota429: number }>;
  byModel: Record<string, { requests: number; successes: number; errors: number; quota429: number }>;
  lastSuccessAt: string | null;
  lastQuotaErrorAt: string | null;
  lastErrorAt: string | null;
  circuits: Record<GeminiQuotaScope, CircuitSnapshot>;
  recentEvents: Array<{
    timestamp: string;
    module: string;
    operation: string;
    model: string;
    outcome: 'success' | 'cache_hit' | 'dedup_hit' | 'quota_429' | 'circuit_open' | 'timeout' | 'error';
    status: number;
    durationMs: number;
    attempts: number;
  }>;
}

interface CacheEntry<T> {
  value: T;
  storedAtMs: number;
  retrievedAt: string;
  expiresAtMs: number;
}

interface CircuitState {
  openUntilMs: number;
  hardPaused: boolean;
  requiresManualProbe: boolean;
  failureReason: QuotaFailureReason | null;
  nextEligibleRetryAt: string | null;
  lastErrorCode: GeminiErrorCode | null;
  lastErrorMessage: string | null;
  lastTriggeredAt: string | null;
  lastManualProbeAtMs: number;
  tripCount: number;
}

interface GeminiServiceConfig {
  maxConcurrent?: number;
  minRequestIntervalMs?: number;
  cacheMaxEntries?: number;
  defaultTimeoutMs?: number;
  defaultMaxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  rateLimitCooldownMs?: number;
  hardQuotaCooldownMs?: number;
  manualProbeMinIntervalMs?: number;
  getClient?: (variant: 'default' | 'v1beta') => GoogleGenAI | null;
  isConfigured?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function parseRetryAfterHeader(raw: unknown): number | null {
  if (raw == null) return null;
  let value: string | null = null;
  if (typeof raw === 'string') {
    value = raw.trim();
  } else if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw * 1000);
  } else if (typeof (raw as { get?: unknown }).get === 'function') {
    const headerVal = (raw as { get: (k: string) => string | null }).get('retry-after');
    if (headerVal) value = headerVal.trim();
  } else {
    const rec = asRecord(raw);
    if (rec) {
      const candidate = rec['retry-after'] ?? rec['Retry-After'];
      if (typeof candidate === 'string') value = candidate.trim();
    }
  }
  if (!value) return null;

  const numericSeconds = Number(value);
  if (Number.isFinite(numericSeconds) && numericSeconds >= 0) {
    return Math.min(Math.round(numericSeconds * 1000), 15 * 60 * 1000);
  }

  const parsedDate = Date.parse(value);
  if (!Number.isNaN(parsedDate)) {
    const delta = parsedDate - Date.now();
    return delta > 0 ? Math.min(delta, 15 * 60 * 1000) : 0;
  }
  return null;
}

function parseRetryDelayFromMessage(msg: string): number | null {
  const match = msg.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s/i);
  if (!match) return null;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(Math.round(seconds * 1000), 15 * 60 * 1000);
}

export function extractUpstreamErrorInfo(
  err: unknown,
  fallbackMessage: string,
  quotaScope?: GeminiQuotaScope
): ExtractedUpstreamError {
  if (err instanceof GeminiServiceError) {
    return {
      status: err.status,
      code: err.code,
      message: err.upstreamMessage,
      retryAfterMs: err.retryAfterSeconds !== null ? err.retryAfterSeconds * 1000 : null,
      isHardQuota: err.code === 'GEMINI_QUOTA_EXCEEDED' && err.failureReason !== 'temporary_rate_limit',
      isRateLimit: err.code === 'GEMINI_QUOTA_EXCEEDED' && err.failureReason === 'temporary_rate_limit',
      isNetwork: err.code === 'GEMINI_NETWORK_ERROR' || err.code === 'GEMINI_TIMEOUT',
      isUpstream5xx: err.status === 502 || err.status === 503 || err.status === 504,
      failureReason: err.failureReason,
    };
  }

  const rec = asRecord(err);
  const data = asRecord(rec?.data$);
  const httpMeta = asRecord(data?.httpMeta);
  const httpResp = asRecord(httpMeta?.response);
  const respHeaders = httpResp?.headers ?? rec?.headers;
  const nestedError = asRecord(data?.error) || asRecord(rec?.error);

  const rawStatus =
    (typeof rec?.statusCode === 'number' ? rec.statusCode : null) ??
    (typeof rec?.status === 'number' ? rec.status : null) ??
    (typeof httpResp?.status === 'number' ? httpResp.status : null) ??
    (typeof nestedError?.code === 'number' ? nestedError.code : null);

  const rawCode =
    (typeof nestedError?.status === 'string' ? nestedError.status : '') ||
    (typeof rec?.code === 'string' ? rec.code : '') ||
    (typeof nestedError?.code === 'string' ? nestedError.code : '');

  const rawMessage =
    (typeof nestedError?.message === 'string' && nestedError.message.trim()
      ? nestedError.message.trim()
      : '') ||
    (err instanceof Error && err.message.trim() ? err.message.trim() : '') ||
    (typeof rec?.message === 'string' && rec.message.trim() ? rec.message.trim() : '') ||
    fallbackMessage;

  const normalizedMessage = rawMessage.replace(/\s+/g, ' ').slice(0, 320);
  const combined = `${rawStatus ?? ''} ${rawCode} ${normalizedMessage}`;

  const retryAfterMs =
    parseRetryAfterHeader(respHeaders) ?? parseRetryDelayFromMessage(normalizedMessage);

  const mentionsQuotaOr429 =
    rawStatus === 429 ||
    /RESOURCE_EXHAUSTED|exceeded your current quota|rate[- ]?limit|too many requests|quota/i.test(
      combined
    );

  // Classify 429 causes precisely so billing/plan/grounding/daily caps NEVER auto-retry on a blind 5-min timer.
  const mentionsBillingOrPlan =
    mentionsQuotaOr429 && /check your plan|billing|exceeded your current quota|limit:\s*0/i.test(combined);
  const mentionsDailyCap =
    mentionsQuotaOr429 && /per day|daily|requests per day|rpd/i.test(combined);
  const isSearchGroundingQuota =
    mentionsQuotaOr429 &&
    quotaScope === 'google_search' &&
    (mentionsBillingOrPlan || mentionsDailyCap || /quota exceeded|grounding|search/i.test(combined));

  let failureReason: QuotaFailureReason | null = null;
  if (isSearchGroundingQuota) {
    failureReason = 'search_grounding_quota';
  } else if (mentionsBillingOrPlan) {
    failureReason = 'billing_or_plan_quota';
  } else if (mentionsDailyCap) {
    failureReason = 'daily_quota_exhausted';
  } else if (mentionsQuotaOr429) {
    failureReason = 'temporary_rate_limit';
  }

  const isHardQuota =
    failureReason === 'billing_or_plan_quota' ||
    failureReason === 'daily_quota_exhausted' ||
    failureReason === 'search_grounding_quota';

  const isRateLimit = failureReason === 'temporary_rate_limit';

  const isNetwork =
    /ECONNRESET|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|fetch failed|network error/i.test(
      combined
    ) || rawCode === 'GEMINI_TIMEOUT';

  const isUpstream5xx =
    rawStatus === 502 ||
    rawStatus === 503 ||
    rawStatus === 504 ||
    /\bbad gateway\b|\bgateway timeout\b|\bservice unavailable\b|\b50[234]\b/i.test(combined);

  return {
    status: rawStatus,
    code: rawCode,
    message: normalizedMessage,
    retryAfterMs,
    isHardQuota,
    isRateLimit,
    isNetwork,
    isUpstream5xx,
    failureReason,
  };
}

export function buildDeterministicCacheKey(operation: string, model: string, parts: unknown[]): string {
  const hash = crypto.createHash('sha256');
  hash.update(operation);
  hash.update('\0');
  hash.update(model);
  hash.update('\0');
  for (const part of parts) {
    hash.update(typeof part === 'string' ? part : JSON.stringify(part ?? null));
    hash.update('\0');
  }
  return `${operation}:${hash.digest('hex').slice(0, 32)}`;
}

export class GeminiServiceManager {
  private readonly maxConcurrent: number;
  private readonly minRequestIntervalMs: number;
  private readonly cacheMaxEntries: number;
  private readonly defaultTimeoutMs: number;
  private readonly defaultMaxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly rateLimitCooldownMs: number;
  private readonly hardQuotaCooldownMs: number;
  private readonly manualProbeMinIntervalMs: number;
  private readonly getClientFn: (variant: 'default' | 'v1beta') => GoogleGenAI | null;
  private readonly isConfiguredFn: () => boolean;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;

  private activeRequests = 0;
  private lastDispatchMs = 0;
  private readonly waitQueue: Array<() => void> = [];
  private readonly inFlight = new Map<string, Promise<GeminiExecuteResult<unknown>>>();
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly circuits: Record<GeminiQuotaScope, CircuitState> = {
    standard: {
      openUntilMs: 0,
      hardPaused: false,
      requiresManualProbe: false,
      failureReason: null,
      nextEligibleRetryAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastTriggeredAt: null,
      lastManualProbeAtMs: 0,
      tripCount: 0,
    },
    helium_daily: {
      openUntilMs: 0,
      hardPaused: false,
      requiresManualProbe: false,
      failureReason: null,
      nextEligibleRetryAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastTriggeredAt: null,
      lastManualProbeAtMs: 0,
      tripCount: 0,
    },
    google_search: {
      openUntilMs: 0,
      hardPaused: false,
      requiresManualProbe: false,
      failureReason: null,
      nextEligibleRetryAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastTriggeredAt: null,
      lastManualProbeAtMs: 0,
      tripCount: 0,
    },
  };

  private readonly totals = {
    requests: 0,
    successes: 0,
    cacheHits: 0,
    dedupHits: 0,
    retries: 0,
    quotaErrors429: 0,
    circuitBlocked: 0,
    timeouts: 0,
    otherErrors: 0,
  };
  private readonly byModule: AiServiceStatusSnapshot['byModule'] = {};
  private readonly byModel: AiServiceStatusSnapshot['byModel'] = {};
  private lastSuccessAt: string | null = null;
  private lastQuotaErrorAt: string | null = null;
  private lastErrorAt: string | null = null;
  private readonly recentEvents: AiServiceStatusSnapshot['recentEvents'] = [];

  constructor(config: GeminiServiceConfig = {}) {
    this.maxConcurrent = Math.max(1, config.maxConcurrent ?? 2);
    this.minRequestIntervalMs = Math.max(0, config.minRequestIntervalMs ?? 250);
    this.cacheMaxEntries = Math.max(10, config.cacheMaxEntries ?? 200);
    this.defaultTimeoutMs = Math.max(500, config.defaultTimeoutMs ?? 30_000);
    this.defaultMaxRetries = Math.max(0, config.defaultMaxRetries ?? 2);
    this.baseBackoffMs = Math.max(50, config.baseBackoffMs ?? 800);
    this.maxBackoffMs = Math.max(this.baseBackoffMs, config.maxBackoffMs ?? 12_000);
    this.rateLimitCooldownMs = Math.max(1_000, config.rateLimitCooldownMs ?? 45_000);
    this.hardQuotaCooldownMs = Math.max(1_000, config.hardQuotaCooldownMs ?? 5 * 60_000);
    this.manualProbeMinIntervalMs = Math.max(0, config.manualProbeMinIntervalMs ?? 30_000);
    this.getClientFn = config.getClient ?? defaultClientFactory();
    this.isConfiguredFn =
      config.isConfigured ??
      (() => Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'));
    this.sleepFn = config.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.nowFn = config.now ?? (() => Date.now());
    this.randomFn = config.random ?? (() => Math.random());
  }

  private ensureModuleStats(moduleName: string) {
    if (!this.byModule[moduleName]) {
      this.byModule[moduleName] = { requests: 0, successes: 0, cacheHits: 0, errors: 0, quota429: 0 };
    }
    return this.byModule[moduleName];
  }

  private ensureModelStats(model: string) {
    if (!this.byModel[model]) {
      this.byModel[model] = { requests: 0, successes: 0, errors: 0, quota429: 0 };
    }
    return this.byModel[model];
  }

  private recordEvent(entry: AiServiceStatusSnapshot['recentEvents'][number]) {
    this.recentEvents.unshift(entry);
    if (this.recentEvents.length > 40) this.recentEvents.length = 40;
  }

  private getCircuitSnapshot(scope: GeminiQuotaScope): CircuitSnapshot {
    const state = this.circuits[scope];
    const now = this.nowFn();
    const isHardLocked = state.hardPaused && state.requiresManualProbe;
    const isTimeOpen = Number.isFinite(state.openUntilMs) && state.openUntilMs > now;
    const open = isHardLocked || isTimeOpen;
    const remainingSec = isTimeOpen ? Math.ceil((state.openUntilMs - now) / 1000) : 0;

    return {
      scope,
      state: open ? 'open' : 'closed',
      hardPaused: open ? state.hardPaused : false,
      requiresManualProbe: open ? state.requiresManualProbe : false,
      failureReason: open ? state.failureReason : null,
      cooldownRemainingSeconds: remainingSec,
      openUntil: isTimeOpen ? new Date(state.openUntilMs).toISOString() : null,
      // Only expose nextEligibleRetryAt when actually known from upstream or temporary rate-limit cooldown.
      nextEligibleRetryAt: open ? state.nextEligibleRetryAt : null,
      lastErrorCode: state.lastErrorCode,
      lastErrorMessage: state.lastErrorMessage,
      lastTriggeredAt: state.lastTriggeredAt,
      lastManualProbeAt:
        state.lastManualProbeAtMs > 0 ? new Date(state.lastManualProbeAtMs).toISOString() : null,
      tripCount: state.tripCount,
    };
  }

  private openCircuit(params: {
    scope: GeminiQuotaScope;
    failureReason: QuotaFailureReason;
    retryAfterMs: number | null;
    code: GeminiErrorCode;
    message: string;
  }) {
    const now = this.nowFn();
    const state = this.circuits[params.scope];
    const isHard = params.failureReason !== 'temporary_rate_limit';

    state.lastErrorCode = params.code;
    state.lastErrorMessage = params.message;
    state.lastTriggeredAt = new Date(now).toISOString();
    state.failureReason = params.failureReason;
    state.tripCount += 1;

    if (params.failureReason === 'billing_or_plan_quota' || params.failureReason === 'search_grounding_quota') {
      // Never auto-retry billing/plan/grounding quota restrictions on a blind 5-minute timer.
      state.hardPaused = true;
      state.requiresManualProbe = true;
      if (params.retryAfterMs !== null && params.retryAfterMs > 0) {
        state.openUntilMs = now + params.retryAfterMs;
        state.nextEligibleRetryAt = new Date(now + params.retryAfterMs).toISOString();
      } else {
        state.openUntilMs = 0;
        state.nextEligibleRetryAt = null;
      }
      return;
    }

    if (params.failureReason === 'daily_quota_exhausted') {
      state.hardPaused = true;
      if (params.retryAfterMs !== null && params.retryAfterMs > 0) {
        state.requiresManualProbe = false;
        state.openUntilMs = Math.max(state.openUntilMs, now + params.retryAfterMs);
        state.nextEligibleRetryAt = new Date(state.openUntilMs).toISOString();
      } else {
        // Without an upstream reset hint, hold circuit until a safe manual check succeeds.
        state.requiresManualProbe = true;
        state.openUntilMs = 0;
        state.nextEligibleRetryAt = null;
      }
      return;
    }

    // Temporary rate limit: short bounded cooldown with known retry timestamp.
    const cooldownMs = Math.max(params.retryAfterMs ?? 0, this.rateLimitCooldownMs);
    state.hardPaused = false;
    state.requiresManualProbe = false;
    state.openUntilMs = Math.max(state.openUntilMs, now + cooldownMs);
    state.nextEligibleRetryAt = new Date(state.openUntilMs).toISOString();
  }

  private closeCircuit(scope: GeminiQuotaScope) {
    const state = this.circuits[scope];
    state.openUntilMs = 0;
    state.hardPaused = false;
    state.requiresManualProbe = false;
    state.failureReason = null;
    state.nextEligibleRetryAt = null;
  }

  private readCache<T>(key: string): CacheEntry<T> | null {
    const hit = this.cache.get(key);
    if (!hit) return null;
    if (hit.expiresAtMs <= this.nowFn()) {
      this.cache.delete(key);
      return null;
    }
    // Refresh LRU order
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit as CacheEntry<T>;
  }

  private writeCache<T>(key: string, value: T, ttlMs: number, retrievedAt: string) {
    if (ttlMs <= 0) return;
    while (this.cache.size >= this.cacheMaxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      this.cache.delete(oldestKey);
    }
    const now = this.nowFn();
    this.cache.set(key, {
      value,
      storedAtMs: now,
      retrievedAt,
      expiresAtMs: now + ttlMs,
    });
  }

  private async acquireSlot(): Promise<void> {
    if (this.activeRequests >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }
    this.activeRequests += 1;

    const elapsed = this.nowFn() - this.lastDispatchMs;
    if (this.minRequestIntervalMs > 0 && elapsed < this.minRequestIntervalMs) {
      await this.sleepFn(this.minRequestIntervalMs - elapsed);
    }
    this.lastDispatchMs = this.nowFn();
  }

  private releaseSlot(): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    const next = this.waitQueue.shift();
    if (next) next();
  }

  private computeBackoffMs(attemptIndex: number, retryAfterMs: number | null): number {
    if (retryAfterMs !== null && retryAfterMs > 0) {
      return Math.min(retryAfterMs, this.maxBackoffMs);
    }
    const exp = this.baseBackoffMs * Math.pow(2, attemptIndex);
    const jitter = Math.round(exp * 0.25 * this.randomFn());
    return Math.min(exp + jitter, this.maxBackoffMs);
  }

  private async runWithTimeout<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        fn(),
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => {
            reject(
              new GeminiServiceError({
                message: USER_MESSAGES.networkFailure,
                status: 504,
                code: 'GEMINI_TIMEOUT',
                retryable: true,
                upstreamMessage: `Request timed out after ${timeoutMs}ms`,
              })
            );
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async execute<T>(options: GeminiExecuteOptions<T>): Promise<GeminiExecuteResult<T>> {
    const startMs = this.nowFn();
    const modStats = this.ensureModuleStats(options.module);
    const modelStats = this.ensureModelStats(options.model);
    this.totals.requests += 1;
    modStats.requests += 1;
    modelStats.requests += 1;

    const cacheKey =
      options.cacheKeyParts && options.cacheKeyParts.length > 0
        ? buildDeterministicCacheKey(options.operation, options.model, options.cacheKeyParts)
        : null;

    const ttlMs = options.cacheTtlMs ?? 0;

    // 1) Serve fresh TTL cache hit if allowed (marked explicitly as cached: true).
    if (cacheKey && ttlMs > 0 && !options.forceRefresh) {
      const hit = this.readCache<T>(cacheKey);
      if (hit) {
        this.totals.cacheHits += 1;
        modStats.cacheHits += 1;
        const ageSec = Math.max(0, Math.round((this.nowFn() - hit.storedAtMs) / 1000));
        this.recordEvent({
          timestamp: new Date(this.nowFn()).toISOString(),
          module: options.module,
          operation: options.operation,
          model: options.model,
          outcome: 'cache_hit',
          status: 200,
          durationMs: this.nowFn() - startMs,
          attempts: 0,
        });
        return {
          data: hit.value,
          cached: true,
          deduplicated: false,
          retrievedAt: hit.retrievedAt,
          cacheAgeSeconds: ageSec,
          attempts: 0,
          durationMs: this.nowFn() - startMs,
          model: options.model,
        };
      }
    }

    // 2) Deduplicate identical concurrent in-flight requests.
    if (cacheKey) {
      const existing = this.inFlight.get(cacheKey);
      if (existing) {
        this.totals.dedupHits += 1;
        const result = (await existing) as GeminiExecuteResult<T>;
        this.recordEvent({
          timestamp: new Date(this.nowFn()).toISOString(),
          module: options.module,
          operation: options.operation,
          model: options.model,
          outcome: 'dedup_hit',
          status: 200,
          durationMs: this.nowFn() - startMs,
          attempts: result.attempts,
        });
        return { ...result, deduplicated: true };
      }
    }

    // 3) Enforce circuit breaker before touching Google API.
    const circuit = this.getCircuitSnapshot(options.quotaScope);
    if (circuit.state === 'open') {
      const state = this.circuits[options.quotaScope];
      const nowMs = this.nowFn();
      const canManualProbe =
        Boolean(options.allowManualProbe) &&
        nowMs - state.lastManualProbeAtMs >= this.manualProbeMinIntervalMs;

      if (canManualProbe) {
        state.lastManualProbeAtMs = nowMs;
        console.info(
          `[GeminiService] MANUAL_PROBE module=${options.module} op=${options.operation} scope=${options.quotaScope} reason=${circuit.failureReason ?? 'unknown'}`
        );
      } else {
        this.totals.circuitBlocked += 1;
        this.totals.quotaErrors429 += 1;
        modStats.errors += 1;
        modStats.quota429 += 1;
        modelStats.errors += 1;
        modelStats.quota429 += 1;
        this.recordEvent({
          timestamp: new Date(nowMs).toISOString(),
          module: options.module,
          operation: options.operation,
          model: options.model,
          outcome: 'circuit_open',
          status: 429,
          durationMs: nowMs - startMs,
          attempts: 0,
        });
        const isRegulus = options.module.toUpperCase() === 'REGULUS';
        throw new GeminiServiceError({
          message: isRegulus ? USER_MESSAGES.regulusQuotaExceeded : USER_MESSAGES.quotaExceeded,
          status: 429,
          code: 'GEMINI_QUOTA_EXCEEDED',
          retryable: !circuit.requiresManualProbe,
          retryAfterSeconds: circuit.cooldownRemainingSeconds > 0 ? circuit.cooldownRemainingSeconds : null,
          quotaScope: options.quotaScope,
          failureReason: circuit.failureReason,
          requiresManualProbe: circuit.requiresManualProbe,
          nextEligibleRetryAt: circuit.nextEligibleRetryAt,
          upstreamMessage: circuit.requiresManualProbe
            ? `Circuit hard-paused for ${options.quotaScope} (reason=${circuit.failureReason ?? 'quota_exhausted'}). Manual retry required once quota is restored.`
            : `Circuit breaker open for ${options.quotaScope} (${circuit.cooldownRemainingSeconds}s remaining).`,
        });
      }
    }

    // 4) Verify server API key exists before acquiring queue slot.
    const client = this.getClientFn(options.clientVariant ?? 'default');
    if (!client) {
      this.totals.otherErrors += 1;
      modStats.errors += 1;
      modelStats.errors += 1;
      throw new GeminiServiceError({
        message: USER_MESSAGES.notConfigured,
        status: 503,
        code: 'GEMINI_NOT_CONFIGURED',
        retryable: false,
        quotaScope: options.quotaScope,
      });
    }

    const work = this.runAttemptLoop<T>(client, options, cacheKey, ttlMs, startMs, modStats, modelStats);

    if (cacheKey) {
      this.inFlight.set(cacheKey, work as Promise<GeminiExecuteResult<unknown>>);
    }

    try {
      return await work;
    } finally {
      if (cacheKey) this.inFlight.delete(cacheKey);
    }
  }

  private async runAttemptLoop<T>(
    client: GoogleGenAI,
    options: GeminiExecuteOptions<T>,
    cacheKey: string | null,
    ttlMs: number,
    startMs: number,
    modStats: AiServiceStatusSnapshot['byModule'][string],
    modelStats: AiServiceStatusSnapshot['byModel'][string]
  ): Promise<GeminiExecuteResult<T>> {
    const maxRetries = Math.max(0, options.maxRetries ?? this.defaultMaxRetries);
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    let attempts = 0;

    while (true) {
      attempts += 1;
      await this.acquireSlot();
      let slotReleased = false;
      const releaseOnce = () => {
        if (!slotReleased) {
          slotReleased = true;
          this.releaseSlot();
        }
      };
      try {
        const data = await this.runWithTimeout(() => options.task(client), timeoutMs);
        const retrievedAt = new Date(this.nowFn()).toISOString();
        this.closeCircuit(options.quotaScope);
        this.totals.successes += 1;
        modStats.successes += 1;
        modelStats.successes += 1;
        this.lastSuccessAt = retrievedAt;

        if (cacheKey && ttlMs > 0) {
          this.writeCache(cacheKey, data, ttlMs, retrievedAt);
        }

        const durationMs = this.nowFn() - startMs;
        this.recordEvent({
          timestamp: retrievedAt,
          module: options.module,
          operation: options.operation,
          model: options.model,
          outcome: 'success',
          status: 200,
          durationMs,
          attempts,
        });
        console.info(
          `[GeminiService] OK module=${options.module} op=${options.operation} model=${options.model} attempts=${attempts} ms=${durationMs}`
        );

        return {
          data,
          cached: false,
          deduplicated: false,
          retrievedAt,
          cacheAgeSeconds: 0,
          attempts,
          durationMs,
          model: options.model,
        };
      } catch (err) {
        const info = extractUpstreamErrorInfo(err, 'Upstream Gemini API failure.', options.quotaScope);
        const canRetryTransient =
          attempts <= maxRetries &&
          !options.allowManualProbe &&
          !info.isHardQuota &&
          (info.isRateLimit || info.isUpstream5xx || info.isNetwork);

        if (canRetryTransient) {
          this.totals.retries += 1;
          const waitMs = this.computeBackoffMs(attempts - 1, info.retryAfterMs);
          console.warn(
            `[GeminiService] RETRY module=${options.module} op=${options.operation} status=${info.status ?? 'net'} attempt=${attempts}/${maxRetries + 1} waitMs=${waitMs}`
          );
          releaseOnce();
          await this.sleepFn(waitMs);
          continue;
        }

        const nowIso = new Date(this.nowFn()).toISOString();
        this.lastErrorAt = nowIso;
        modStats.errors += 1;
        modelStats.errors += 1;
        const durationMs = this.nowFn() - startMs;

        if (info.isHardQuota || info.isRateLimit) {
          const reason: QuotaFailureReason =
            info.failureReason ?? (info.isHardQuota ? 'billing_or_plan_quota' : 'temporary_rate_limit');
          this.openCircuit({
            scope: options.quotaScope,
            failureReason: reason,
            retryAfterMs: info.retryAfterMs,
            code: 'GEMINI_QUOTA_EXCEEDED',
            message: info.message,
          });
          const updatedCircuit = this.getCircuitSnapshot(options.quotaScope);
          this.totals.quotaErrors429 += 1;
          modStats.quota429 += 1;
          modelStats.quota429 += 1;
          this.lastQuotaErrorAt = nowIso;
          const retryAfterSeconds =
            updatedCircuit.cooldownRemainingSeconds > 0 ? updatedCircuit.cooldownRemainingSeconds : null;
          console.warn(
            `[GeminiService] QUOTA_429 module=${options.module} op=${options.operation} scope=${options.quotaScope} reason=${reason} hard=${info.isHardQuota} manualProbeRequired=${updatedCircuit.requiresManualProbe} nextRetry=${updatedCircuit.nextEligibleRetryAt ?? 'unknown'}: ${info.message}`
          );
          this.recordEvent({
            timestamp: nowIso,
            module: options.module,
            operation: options.operation,
            model: options.model,
            outcome: 'quota_429',
            status: 429,
            durationMs,
            attempts,
          });
          const isRegulus = options.module.toUpperCase() === 'REGULUS';
          throw new GeminiServiceError({
            message: isRegulus ? USER_MESSAGES.regulusQuotaExceeded : USER_MESSAGES.quotaExceeded,
            status: 429,
            code: 'GEMINI_QUOTA_EXCEEDED',
            retryable: !updatedCircuit.requiresManualProbe,
            retryAfterSeconds,
            quotaScope: options.quotaScope,
            failureReason: reason,
            requiresManualProbe: updatedCircuit.requiresManualProbe,
            nextEligibleRetryAt: updatedCircuit.nextEligibleRetryAt,
            upstreamMessage: info.message,
          });
        }

        if (err instanceof GeminiServiceError && err.code === 'GEMINI_TIMEOUT') {
          this.totals.timeouts += 1;
          console.warn(
            `[GeminiService] TIMEOUT module=${options.module} op=${options.operation} ms=${durationMs}`
          );
          this.recordEvent({
            timestamp: nowIso,
            module: options.module,
            operation: options.operation,
            model: options.model,
            outcome: 'timeout',
            status: 504,
            durationMs,
            attempts,
          });
          throw err;
        }

        this.totals.otherErrors += 1;

        if (info.status === 403 || /PERMISSION_DENIED|API_KEY_INVALID|invalid api key/i.test(`${info.code} ${info.message}`)) {
          const httpStatus = info.status === 400 ? 400 : 403;
          console.error(`[GeminiService] AUTH_ERROR module=${options.module} op=${options.operation} status=${httpStatus}: ${info.message}`);
          this.recordEvent({
            timestamp: nowIso,
            module: options.module,
            operation: options.operation,
            model: options.model,
            outcome: 'error',
            status: httpStatus,
            durationMs,
            attempts,
          });
          throw new GeminiServiceError({
            message: USER_MESSAGES.authError,
            status: httpStatus,
            code: 'GEMINI_AUTH_ERROR',
            retryable: false,
            quotaScope: options.quotaScope,
            upstreamMessage: info.message,
          });
        }

        if (info.status === 404 || /NOT_FOUND/i.test(info.code)) {
          console.error(`[GeminiService] NOT_FOUND module=${options.module} op=${options.operation}: ${info.message}`);
          this.recordEvent({
            timestamp: nowIso,
            module: options.module,
            operation: options.operation,
            model: options.model,
            outcome: 'error',
            status: 404,
            durationMs,
            attempts,
          });
          throw new GeminiServiceError({
            message: USER_MESSAGES.notFound,
            status: 404,
            code: 'GEMINI_NOT_FOUND',
            retryable: false,
            quotaScope: options.quotaScope,
            upstreamMessage: info.message,
          });
        }

        if (info.isNetwork) {
          console.error(`[GeminiService] NETWORK_ERROR module=${options.module} op=${options.operation}: ${info.message}`);
          this.recordEvent({
            timestamp: nowIso,
            module: options.module,
            operation: options.operation,
            model: options.model,
            outcome: 'error',
            status: 503,
            durationMs,
            attempts,
          });
          throw new GeminiServiceError({
            message: USER_MESSAGES.networkFailure,
            status: 503,
            code: 'GEMINI_NETWORK_ERROR',
            retryable: true,
            quotaScope: options.quotaScope,
            upstreamMessage: info.message,
          });
        }

        const errorStatus =
          info.status === 502 || info.status === 503 || info.status === 504
            ? info.status
            : /\bgateway timeout\b|\b504\b/i.test(info.message)
              ? 504
              : /\bservice unavailable\b|\b503\b/i.test(info.message)
                ? 503
                : 502;

        console.error(`[GeminiService] ERROR module=${options.module} op=${options.operation} status=${errorStatus}: ${info.message}`);
        this.recordEvent({
          timestamp: nowIso,
          module: options.module,
          operation: options.operation,
          model: options.model,
          outcome: 'error',
          status: errorStatus,
          durationMs,
          attempts,
        });
        throw new GeminiServiceError({
          message: USER_MESSAGES.serviceUnavailable,
          status: errorStatus,
          code: 'UPSTREAM_ERROR',
          retryable: info.isUpstream5xx,
          quotaScope: options.quotaScope,
          upstreamMessage: info.message,
        });
      } finally {
        releaseOnce();
      }
    }
  }

  getPublicClient(variant: 'default' | 'v1beta' = 'default'): GoogleGenAI | null {
    return this.getClientFn(variant);
  }

  isScopeOpen(scope: GeminiQuotaScope): boolean {
    return this.getCircuitSnapshot(scope).state === 'open';
  }

  readCachedValue<T>(operation: string, model: string, parts: unknown[]): { value: T; retrievedAt: string; cacheAgeSeconds: number } | null {
    const key = buildDeterministicCacheKey(operation, model, parts);
    const hit = this.readCache<T>(key);
    if (!hit) return null;
    this.totals.cacheHits += 1;
    return {
      value: hit.value,
      retrievedAt: hit.retrievedAt,
      cacheAgeSeconds: Math.max(0, Math.round((this.nowFn() - hit.storedAtMs) / 1000)),
    };
  }

  writeCachedValue<T>(operation: string, model: string, parts: unknown[], value: T, ttlMs: number, retrievedAt?: string): void {
    const key = buildDeterministicCacheKey(operation, model, parts);
    this.writeCache(key, value, ttlMs, retrievedAt ?? new Date(this.nowFn()).toISOString());
  }

  async acquireStreamSlot(): Promise<() => void> {
    await this.acquireSlot();
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.releaseSlot();
      }
    };
  }

  recordStreamResult(params: {
    module: string;
    operation: string;
    model: string;
    quotaScope: GeminiQuotaScope;
    outcome: 'success' | 'cache_hit' | 'quota_429' | 'circuit_open' | 'timeout' | 'error';
    status: number;
    durationMs: number;
    errorMessage?: string;
    isHardQuota?: boolean;
    retryAfterMs?: number | null;
  }): number | null {
    const nowIso = new Date(this.nowFn()).toISOString();
    const modStats = this.ensureModuleStats(params.module);
    const modelStats = this.ensureModelStats(params.model);
    this.totals.requests += 1;
    modStats.requests += 1;
    modelStats.requests += 1;

    let retryAfterSeconds: number | null = null;
    if (params.outcome === 'success') {
      this.closeCircuit(params.quotaScope);
      this.totals.successes += 1;
      modStats.successes += 1;
      modelStats.successes += 1;
      this.lastSuccessAt = nowIso;
    } else if (params.outcome === 'cache_hit') {
      this.totals.cacheHits += 1;
      modStats.cacheHits += 1;
    } else if (params.outcome === 'quota_429') {
      const reason: QuotaFailureReason =
        params.quotaScope === 'google_search' && params.isHardQuota
          ? 'search_grounding_quota'
          : params.isHardQuota
            ? /daily|per day/i.test(params.errorMessage ?? '')
              ? 'daily_quota_exhausted'
              : 'billing_or_plan_quota'
            : 'temporary_rate_limit';
      this.openCircuit({
        scope: params.quotaScope,
        failureReason: reason,
        retryAfterMs: params.retryAfterMs ?? null,
        code: 'GEMINI_QUOTA_EXCEEDED',
        message: params.errorMessage ?? 'Quota exceeded',
      });
      const updated = this.getCircuitSnapshot(params.quotaScope);
      this.totals.quotaErrors429 += 1;
      modStats.errors += 1;
      modStats.quota429 += 1;
      modelStats.errors += 1;
      modelStats.quota429 += 1;
      this.lastQuotaErrorAt = nowIso;
      this.lastErrorAt = nowIso;
      retryAfterSeconds = updated.cooldownRemainingSeconds > 0 ? updated.cooldownRemainingSeconds : null;
    } else if (params.outcome === 'circuit_open') {
      this.totals.circuitBlocked += 1;
      this.totals.quotaErrors429 += 1;
      modStats.errors += 1;
      modStats.quota429 += 1;
      modelStats.errors += 1;
      modelStats.quota429 += 1;
      const snap = this.getCircuitSnapshot(params.quotaScope);
      retryAfterSeconds = snap.cooldownRemainingSeconds > 0 ? snap.cooldownRemainingSeconds : null;
    } else if (params.outcome === 'timeout') {
      this.totals.timeouts += 1;
      modStats.errors += 1;
      modelStats.errors += 1;
      this.lastErrorAt = nowIso;
    } else {
      this.totals.otherErrors += 1;
      modStats.errors += 1;
      modelStats.errors += 1;
      this.lastErrorAt = nowIso;
    }

    this.recordEvent({
      timestamp: nowIso,
      module: params.module,
      operation: params.operation,
      model: params.model,
      outcome: params.outcome,
      status: params.status,
      durationMs: params.durationMs,
      attempts: params.outcome === 'cache_hit' || params.outcome === 'circuit_open' ? 0 : 1,
    });
    return retryAfterSeconds;
  }

  getStatus(): AiServiceStatusSnapshot {
    return {
      configured: this.isConfiguredFn(),
      activeRequests: this.activeRequests,
      queueDepth: this.waitQueue.length,
      maxConcurrent: this.maxConcurrent,
      minRequestIntervalMs: this.minRequestIntervalMs,
      cacheEntries: this.cache.size,
      cacheMaxEntries: this.cacheMaxEntries,
      totals: { ...this.totals },
      byModule: Object.fromEntries(
        Object.entries(this.byModule).map(([k, v]) => [k, { ...v }])
      ),
      byModel: Object.fromEntries(
        Object.entries(this.byModel).map(([k, v]) => [k, { ...v }])
      ),
      lastSuccessAt: this.lastSuccessAt,
      lastQuotaErrorAt: this.lastQuotaErrorAt,
      lastErrorAt: this.lastErrorAt,
      circuits: {
        standard: this.getCircuitSnapshot('standard'),
        helium_daily: this.getCircuitSnapshot('helium_daily'),
        google_search: this.getCircuitSnapshot('google_search'),
      },
      recentEvents: [...this.recentEvents],
    };
  }

  clearCache(): void {
    this.cache.clear();
  }
}

function defaultClientFactory(): (variant: 'default' | 'v1beta') => GoogleGenAI | null {
  let sharedAi: GoogleGenAI | null = null;
  let sharedAudioAi: GoogleGenAI | null = null;
  return (variant) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
    if (variant === 'v1beta') {
      if (!sharedAudioAi) {
        sharedAudioAi = new GoogleGenAI({
          apiKey,
          apiVersion: 'v1beta',
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
      }
      return sharedAudioAi;
    }
    if (!sharedAi) {
      sharedAi = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
    return sharedAi;
  };
}
