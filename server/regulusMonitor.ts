import crypto from 'node:crypto';
import type { GeminiServiceManager, QuotaFailureReason } from './geminiService.ts';
import { GeminiServiceError, USER_MESSAGES } from './geminiService.ts';

export type RegulatorySourceId = 'rbi_press' | 'rbi_notifications' | 'sebi' | 'pib_finance';

export interface OfficialSourceDefinition {
  id: RegulatorySourceId;
  authority: string;
  label: string;
  url: string;
  allowedHost: string;
  defaultJurisdiction: string;
  defaultState: string;
  defaultIndustries: string[];
}

/**
 * Verified live official Indian regulatory RSS feeds (strict HTTPS allowlist;
 * zero user-supplied URLs accepted to prevent unsafe outbound requests).
 */
export const OFFICIAL_REGULATORY_SOURCES: readonly OfficialSourceDefinition[] = [
  {
    id: 'rbi_press',
    authority: 'Reserve Bank of India (RBI)',
    label: 'RBI Press Releases',
    url: 'https://www.rbi.org.in/pressreleases_rss.xml',
    allowedHost: 'www.rbi.org.in',
    defaultJurisdiction: 'India - Central',
    defaultState: 'Central',
    defaultIndustries: ['Banking', 'Financial Services', 'FinTech', 'General Commercial'],
  },
  {
    id: 'rbi_notifications',
    authority: 'Reserve Bank of India (RBI)',
    label: 'RBI Notifications & Circulars',
    url: 'https://www.rbi.org.in/notifications_rss.xml',
    allowedHost: 'www.rbi.org.in',
    defaultJurisdiction: 'India - Central',
    defaultState: 'Central',
    defaultIndustries: ['Banking', 'Financial Services', 'NBFC', 'General Commercial'],
  },
  {
    id: 'sebi',
    authority: 'SEBI',
    label: 'SEBI Circulars & Updates',
    url: 'https://www.sebi.gov.in/sebirss.xml',
    allowedHost: 'www.sebi.gov.in',
    defaultJurisdiction: 'India - Central',
    defaultState: 'Central',
    defaultIndustries: ['Capital Markets', 'Listed Entities', 'Financial Services'],
  },
  {
    id: 'pib_finance',
    authority: 'Press Information Bureau (GoI)',
    label: 'PIB Official Releases',
    url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3',
    allowedHost: 'pib.gov.in',
    defaultJurisdiction: 'India - Central',
    defaultState: 'Central',
    defaultIndustries: ['General Commercial', 'MSME', 'Taxation', 'Corporate'],
  },
] as const;

export interface RawSourceItem {
  sourceId: RegulatorySourceId;
  authority: string;
  title: string;
  summary: string;
  link: string;
  publicationDate: string;
  jurisdiction: string;
  state: string;
  contentHash: string;
  retrievedAt: string;
}

export interface MonitoredRegulatoryCandidate {
  title: string;
  authority: string;
  jurisdiction: string;
  country: string;
  state: string;
  industry: string;
  changeType: 'new_regulation' | 'amendment' | 'deadline_notice' | 'circular';
  publicationDate: string;
  summary: string;
  explanation: string;
  supportingEvidence: string[];
  sourceUrl: string;
  affectedIndustries: string[];
  confidence: 'high' | 'medium' | 'low';
  retrievedAt: string;
  retrievalMode: 'official_source_ai' | 'official_source_only' | 'google_search_grounded';
  aiAnalysisStatus: 'analyzed' | 'pending_quota' | 'skipped_unchanged' | 'unavailable';
  contentHash: string;
  version: number;
}

export interface SourceFetchOutcome {
  sourceId: RegulatorySourceId;
  label: string;
  ok: boolean;
  itemCount: number;
  status: number | null;
  error?: string;
}

export interface DeferredAnalysisJob {
  jobKey: string;
  scopeKey: string;
  contentHash: string;
  item: RawSourceItem;
  industry: string;
  focusTopic: string;
  enqueuedAt: string;
  attempts: number;
}

export interface MonitorScopeInput {
  country: string;
  states: string[];
  industries: string[];
  focusTopic?: string;
  forceRefresh?: boolean;
  useSearchGrounding?: boolean;
  manualRetry?: boolean;
}

export interface MonitorStatusSnapshot {
  status: 'idle' | 'ok' | 'degraded_source_only' | 'quota_paused' | 'error';
  sourceStatus: 'idle' | 'ok' | 'partial' | 'error';
  aiAnalysisStatus: 'idle' | 'ok' | 'quota_paused' | 'not_configured' | 'error';
  searchGroundingStatus: 'available' | 'quota_paused' | 'unavailable';
  lastSuccessfulScanAt: string | null;
  lastSuccessfulSourceScanAt: string | null;
  lastSuccessfulAiAnalysisAt: string | null;
  lastAttemptAt: string | null;
  lastErrorMessage: string | null;
  lastErrorCode: string | null;
  failureReason: QuotaFailureReason | null;
  hardPaused: boolean;
  requiresManualProbe: boolean;
  nextEligibleRetryAt: string | null;
  cooldownRemainingSeconds: number;
  openUntil: string | null;
  lastUpdateCount: number;
  lastSkippedUnchangedCount: number;
  lastScopeLabel: string | null;
  queuedJobCount: number;
  activeScopeJobs: number;
  cachedItemCount: number;
  geminiConfigured: boolean;
  standardCircuitState: 'closed' | 'open';
  searchCircuitState: 'closed' | 'open';
  sourceOutcomes: SourceFetchOutcome[];
}

export interface MonitorRunResult {
  updates: MonitoredRegulatoryCandidate[];
  citations: Array<{ url: string; title?: string }>;
  scanNotes: string;
  retrievedAt: string;
  disclaimer: string;
  cached: boolean;
  deduplicated: boolean;
  cacheAgeSeconds: number;
  skippedUnchangedCount: number;
  queuedForAiCount: number;
  sourceOutcomes: SourceFetchOutcome[];
  parseError?: boolean;
  monitorStatus: MonitorStatusSnapshot;
}

interface StoredVersionRecord {
  contentHash: string;
  version: number;
  firstSeenAt: string;
  lastSeenAt: string;
  candidate: MonitoredRegulatoryCandidate;
}

interface ScopeCacheEntry {
  result: Omit<MonitorRunResult, 'monitorStatus' | 'deduplicated' | 'cached' | 'cacheAgeSeconds'>;
  storedAtMs: number;
  expiresAtMs: number;
}

export interface RegulusMonitorDeps {
  geminiService: GeminiServiceManager;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sources?: readonly OfficialSourceDefinition[];
  sourceTimeoutMs?: number;
  sourceCacheTtlMs?: number;
  maxFeedBytes?: number;
  maxItemsPerFeed?: number;
  maxAiItemsPerRun?: number;
  maxQueuedJobs?: number;
}

const ALLOWED_SOURCE_HOSTS = new Set(OFFICIAL_REGULATORY_SOURCES.map((s) => s.allowedHost));

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripTagsAndClean(raw: string, maxLen: number): string {
  const decoded = decodeXmlEntities(raw);
  return decoded
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeOfficialUrl(raw: string, allowedHost?: string): string {
  const trimmed = decodeXmlEntities(raw).trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (allowedHost && parsed.hostname !== allowedHost && !parsed.hostname.endsWith(`.${allowedHost}`)) {
      return '';
    }
    return parsed.toString().slice(0, 500);
  } catch {
    return '';
  }
}

function normalizePubDate(raw: string): string {
  const cleaned = stripTagsAndClean(raw, 80);
  if (!cleaned) return 'Not specified in source';
  const parsed = Date.parse(cleaned);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return cleaned.slice(0, 40);
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = block.match(re);
  return match ? match[1] : '';
}

export function parseRssItems(
  xml: string,
  source: OfficialSourceDefinition,
  retrievedAt: string,
  maxItems = 8
): RawSourceItem[] {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  const items: RawSourceItem[] = [];

  for (const block of blocks) {
    if (items.length >= maxItems) break;
    const title = stripTagsAndClean(extractTag(block, 'title'), 220);
    if (title.length < 4) continue;
    const rawLink = extractTag(block, 'link') || extractTag(block, 'guid');
    const link = sanitizeOfficialUrl(rawLink) || source.url;
    const summary = stripTagsAndClean(
      extractTag(block, 'description') || extractTag(block, 'content:encoded'),
      800
    );
    const publicationDate = normalizePubDate(
      extractTag(block, 'pubDate') || extractTag(block, 'dc:date')
    );
    const contentHash = sha256Hex(`${source.id}|${title.toLowerCase()}|${link}|${publicationDate}|${summary.toLowerCase()}`);

    items.push({
      sourceId: source.id,
      authority: source.authority,
      title,
      summary: summary || title,
      link,
      publicationDate,
      jurisdiction: source.defaultJurisdiction,
      state: source.defaultState,
      contentHash,
      retrievedAt,
    });
  }
  return items;
}

function inferChangeType(title: string, summary: string): MonitoredRegulatoryCandidate['changeType'] {
  const combined = `${title} ${summary}`.toLowerCase();
  if (/\b(deadline|last date|due date|extension|extended|timeline)\b/.test(combined)) {
    return 'deadline_notice';
  }
  if (/\b(amendment|amended|revision|revised|modification|corrigendum)\b/.test(combined)) {
    return 'amendment';
  }
  if (/\b(circular|notification|master direction|guideline|directive|advisory)\b/.test(combined)) {
    return 'circular';
  }
  return 'new_regulation';
}

function scoreItemRelevance(item: RawSourceItem, industry: string, focusTopic: string, states: string[]): number {
  const haystack = `${item.title} ${item.summary} ${item.authority}`.toLowerCase();
  let score = 1; // baseline for verified official regulator release
  const tokens = `${industry} ${focusTopic} ${states.join(' ')}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !['general', 'commercial', 'central', 'india', 'and', 'the', 'for'].includes(t));

  for (const tok of tokens) {
    if (haystack.includes(tok)) score += 3;
  }
  if (/\b(circular|notification|direction|guideline|amendment|compliance|deadline|tax|gst|mca|sebi|rbi|fema|kyc|msme|labour|license|licence)\b/.test(haystack)) {
    score += 2;
  }
  return score;
}

export function buildScopeKey(input: {
  country: string;
  states: string[];
  industries: string[];
  focusTopic?: string;
}): string {
  const c = input.country.trim().toLowerCase() || 'india';
  const s = [...input.states].map((x) => x.trim().toLowerCase()).filter(Boolean).sort().join(',');
  const i = [...input.industries].map((x) => x.trim().toLowerCase()).filter(Boolean).sort().join(',');
  const t = (input.focusTopic || '').trim().toLowerCase();
  return sha256Hex(`${c}|${s}|${i}|${t}`).slice(0, 24);
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      const parsed = JSON.parse(cleaned.slice(first, last + 1));
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    }
    throw new Error('Invalid JSON response from Gemini.');
  }
}

export class RegulusMonitorPipeline {
  private readonly geminiService: GeminiServiceManager;
  private readonly fetchImpl: typeof fetch;
  private readonly nowFn: () => number;
  private readonly sources: readonly OfficialSourceDefinition[];
  private readonly sourceTimeoutMs: number;
  private readonly sourceCacheTtlMs: number;
  private readonly maxFeedBytes: number;
  private readonly maxItemsPerFeed: number;
  private readonly maxAiItemsPerRun: number;
  private readonly maxQueuedJobs: number;

  // Per-scope active job lock guarantees at most 1 running monitor job per scope.
  private readonly activeJobs = new Map<string, Promise<MonitorRunResult>>();
  // Cached scope snapshots so repeated requests do not re-fetch or re-call Gemini.
  private readonly scopeCache = new Map<string, ScopeCacheEntry>();
  // Incremental version store keyed by item link/title identity -> latest contentHash & version.
  private readonly versionStore = new Map<string, StoredVersionRecord>();
  // Deduplicated queue for fetched official items awaiting Gemini AI analysis after quota restoration.
  private readonly deferredAiQueue = new Map<string, DeferredAnalysisJob>();

  private status: MonitorStatusSnapshot['status'] = 'idle';
  private sourceStatus: MonitorStatusSnapshot['sourceStatus'] = 'idle';
  private aiAnalysisStatus: MonitorStatusSnapshot['aiAnalysisStatus'] = 'idle';
  private lastSuccessfulScanAt: string | null = null;
  private lastSuccessfulSourceScanAt: string | null = null;
  private lastSuccessfulAiAnalysisAt: string | null = null;
  private lastAttemptAt: string | null = null;
  private lastErrorMessage: string | null = null;
  private lastErrorCode: string | null = null;
  private lastUpdateCount = 0;
  private lastSkippedUnchangedCount = 0;
  private lastScopeLabel: string | null = null;
  private lastSourceOutcomes: SourceFetchOutcome[] = [];

  constructor(deps: RegulusMonitorDeps) {
    this.geminiService = deps.geminiService;
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    this.nowFn = deps.now ?? (() => Date.now());
    this.sources = deps.sources ?? OFFICIAL_REGULATORY_SOURCES;
    this.sourceTimeoutMs = deps.sourceTimeoutMs ?? 6_000;
    this.sourceCacheTtlMs = deps.sourceCacheTtlMs ?? 15 * 60 * 1000;
    this.maxFeedBytes = deps.maxFeedBytes ?? 1_500_000;
    this.maxItemsPerFeed = deps.maxItemsPerFeed ?? 6;
    this.maxAiItemsPerRun = deps.maxAiItemsPerRun ?? 6;
    this.maxQueuedJobs = deps.maxQueuedJobs ?? 40;
  }

  private itemIdentityKey(item: RawSourceItem): string {
    return sha256Hex(`${item.sourceId}|${item.link}|${item.title.toLowerCase()}`).slice(0, 24);
  }

  private enqueueForDeferredAi(scopeKey: string, item: RawSourceItem, industry: string, focusTopic: string): boolean {
    const jobKey = `${scopeKey}:${item.contentHash.slice(0, 16)}`;
    if (this.deferredAiQueue.has(jobKey)) return false;
    if (this.deferredAiQueue.size >= this.maxQueuedJobs) {
      const oldest = this.deferredAiQueue.keys().next().value;
      if (oldest) this.deferredAiQueue.delete(oldest);
    }
    this.deferredAiQueue.set(jobKey, {
      jobKey,
      scopeKey,
      contentHash: item.contentHash,
      item,
      industry,
      focusTopic,
      enqueuedAt: new Date(this.nowFn()).toISOString(),
      attempts: 0,
    });
    return true;
  }

  private async fetchSingleSource(source: OfficialSourceDefinition, retrievedAt: string): Promise<{
    outcome: SourceFetchOutcome;
    items: RawSourceItem[];
  }> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(source.url);
    } catch {
      return {
        outcome: { sourceId: source.id, label: source.label, ok: false, itemCount: 0, status: null, error: 'Invalid source URL' },
        items: [],
      };
    }

    if (parsedUrl.protocol !== 'https:' || !ALLOWED_SOURCE_HOSTS.has(parsedUrl.hostname)) {
      return {
        outcome: { sourceId: source.id, label: source.label, ok: false, itemCount: 0, status: null, error: 'Source host not allowlisted' },
        items: [],
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.sourceTimeoutMs);
    try {
      const res = await this.fetchImpl(parsedUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
          'User-Agent': 'AEGIS-RegulusMonitor/1.0',
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        return {
          outcome: {
            sourceId: source.id,
            label: source.label,
            ok: false,
            itemCount: 0,
            status: res.status,
            error: `HTTP ${res.status}`,
          },
          items: [],
        };
      }
      const rawText = await res.text();
      if (rawText.length > this.maxFeedBytes) {
        return {
          outcome: {
            sourceId: source.id,
            label: source.label,
            ok: false,
            itemCount: 0,
            status: res.status,
            error: 'Feed exceeded maximum byte limit',
          },
          items: [],
        };
      }
      const items = parseRssItems(rawText, source, retrievedAt, this.maxItemsPerFeed);
      return {
        outcome: {
          sourceId: source.id,
          label: source.label,
          ok: true,
          itemCount: items.length,
          status: res.status,
        },
        items,
      };
    } catch (err) {
      return {
        outcome: {
          sourceId: source.id,
          label: source.label,
          ok: false,
          itemCount: 0,
          status: null,
          error: err instanceof Error && err.name === 'AbortError' ? 'Timeout' : 'Source unreachable',
        },
        items: [],
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchOfficialSources(retrievedAt: string): Promise<{
    items: RawSourceItem[];
    outcomes: SourceFetchOutcome[];
  }> {
    const settled = await Promise.all(
      this.sources.map((src) => this.fetchSingleSource(src, retrievedAt))
    );
    const items: RawSourceItem[] = [];
    const outcomes: SourceFetchOutcome[] = [];
    for (const s of settled) {
      outcomes.push(s.outcome);
      items.push(...s.items);
    }
    return { items, outcomes };
  }

  private buildSourceOnlyCandidate(
    item: RawSourceItem,
    industry: string,
    version: number,
    aiStatus: MonitoredRegulatoryCandidate['aiAnalysisStatus'],
    note: string
  ): MonitoredRegulatoryCandidate {
    return {
      title: item.title,
      authority: item.authority,
      jurisdiction: item.jurisdiction,
      country: 'India',
      state: item.state,
      industry: industry || 'General Commercial',
      changeType: inferChangeType(item.title, item.summary),
      publicationDate: item.publicationDate,
      summary: item.summary.slice(0, 600),
      explanation: note,
      supportingEvidence: [item.title],
      sourceUrl: item.link,
      affectedIndustries: [industry || 'General Commercial'],
      confidence: 'medium',
      retrievedAt: item.retrievedAt,
      retrievalMode: 'official_source_only',
      aiAnalysisStatus: aiStatus,
      contentHash: item.contentHash,
      version,
    };
  }

  private async analyzeNewItemsWithGemini(params: {
    items: RawSourceItem[];
    industry: string;
    states: string[];
    focusTopic: string;
    allowManualProbe?: boolean;
  }): Promise<{
    enriched: Map<string, { summary: string; explanation: string; changeType: MonitoredRegulatoryCandidate['changeType']; affectedIndustries: string[]; confidence: 'high' | 'medium' | 'low' }>;
    quotaError: GeminiServiceError | null;
    otherError: string | null;
  }> {
    const enriched = new Map<
      string,
      {
        summary: string;
        explanation: string;
        changeType: MonitoredRegulatoryCandidate['changeType'];
        affectedIndustries: string[];
        confidence: 'high' | 'medium' | 'low';
      }
    >();

    if (params.items.length === 0) {
      return { enriched, quotaError: null, otherError: null };
    }

    const digestList = params.items.map((it, idx) => ({
      id: idx,
      authority: it.authority,
      title: it.title,
      publicationDate: it.publicationDate,
      excerpt: it.summary.slice(0, 420),
    }));

    const cacheKeyParts = [
      params.items.map((i) => i.contentHash).sort(),
      params.industry.toLowerCase(),
      params.focusTopic.toLowerCase(),
    ];

    try {
      const aiRes = await this.geminiService.execute({
        operation: 'regulus_analyze_sources',
        module: 'REGULUS',
        model: 'gemini-3.5-flash-lite',
        quotaScope: 'standard',
        cacheKeyParts,
        cacheTtlMs: 60 * 60 * 1000,
        timeoutMs: 22_000,
        maxRetries: 1,
        allowManualProbe: params.allowManualProbe,
        task: async (ai) => {
          const interaction = await ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: `Analyze ONLY these already-retrieved official Indian regulatory releases (do NOT invent laws, URLs, or dates).
Scope: Industry="${params.industry || 'General Commercial'}", States="${params.states.join(', ') || 'Central'}"${params.focusTopic ? `, Focus="${params.focusTopic}"` : ''}.

Items:
${JSON.stringify(digestList)}

Return ONLY valid JSON:
{
  "analyses": [
    {
      "id": 0,
      "changeType": "new_regulation | amendment | deadline_notice | circular",
      "summary": "1-2 concise factual sentences grounded strictly in the item",
      "explanation": "operational impact and what human compliance reviewers should verify",
      "affectedIndustries": ["industry label"],
      "confidence": "high | medium | low"
    }
  ]
}`,
            system_instruction:
              'You are REGULUS Change Analyzer. Summarize and assess impact strictly from the supplied official releases. Never fabricate citations, dates, or legal conclusions.',
            store: false,
          });
          const raw = interaction.output_text?.trim() || '{}';
          return safeParseJsonObject(raw);
        },
      });

      const arr = Array.isArray(aiRes.data.analyses) ? aiRes.data.analyses : [];
      const allowedTypes = new Set(['new_regulation', 'amendment', 'deadline_notice', 'circular']);
      const allowedConf = new Set(['high', 'medium', 'low']);

      for (const entry of arr) {
        const rec = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null;
        if (!rec) continue;
        const idx = typeof rec.id === 'number' ? rec.id : -1;
        const item = params.items[idx];
        if (!item) continue;
        const rawType = String(rec.changeType || '').toLowerCase().trim();
        const rawConf = String(rec.confidence || 'medium').toLowerCase().trim();
        enriched.set(item.contentHash, {
          changeType: (allowedTypes.has(rawType) ? rawType : inferChangeType(item.title, item.summary)) as MonitoredRegulatoryCandidate['changeType'],
          summary: String(rec.summary || item.summary).trim().slice(0, 700),
          explanation: String(rec.explanation || 'Review official release to determine entity applicability.').trim().slice(0, 700),
          affectedIndustries: Array.isArray(rec.affectedIndustries)
            ? rec.affectedIndustries.map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 8)
            : [params.industry || 'General Commercial'],
          confidence: (allowedConf.has(rawConf) ? rawConf : 'medium') as 'high' | 'medium' | 'low',
        });
      }

      return { enriched, quotaError: null, otherError: null };
    } catch (err) {
      if (err instanceof GeminiServiceError && err.code === 'GEMINI_QUOTA_EXCEEDED') {
        return { enriched, quotaError: err, otherError: null };
      }
      return {
        enriched,
        quotaError: null,
        otherError: err instanceof Error ? err.message : USER_MESSAGES.serviceUnavailable,
      };
    }
  }

  getStatusSnapshot(): MonitorStatusSnapshot {
    const ai = this.geminiService.getStatus();
    const searchCircuit = ai.circuits.google_search;
    const standardCircuit = ai.circuits.standard;

    // Determine AI analysis availability independently from source retrieval.
    const aiAnalysisStatus: MonitorStatusSnapshot['aiAnalysisStatus'] = !ai.configured
      ? 'not_configured'
      : standardCircuit.state === 'open'
        ? 'quota_paused'
        : this.aiAnalysisStatus;

    const searchGroundingStatus: MonitorStatusSnapshot['searchGroundingStatus'] = !ai.configured
      ? 'unavailable'
      : searchCircuit.state === 'open'
        ? 'quota_paused'
        : 'available';

    const effectiveHardPaused = searchCircuit.hardPaused || standardCircuit.hardPaused;
    const effectiveRequiresManualProbe =
      searchCircuit.requiresManualProbe || standardCircuit.requiresManualProbe;
    const effectiveReason = standardCircuit.state === 'open'
      ? standardCircuit.failureReason
      : searchCircuit.state === 'open'
        ? searchCircuit.failureReason
        : null;
    const effectiveNextRetry = standardCircuit.state === 'open'
      ? standardCircuit.nextEligibleRetryAt
      : searchCircuit.state === 'open'
        ? searchCircuit.nextEligibleRetryAt
        : null;
    const effectiveCooldown = standardCircuit.state === 'open'
      ? standardCircuit.cooldownRemainingSeconds
      : searchCircuit.state === 'open'
        ? searchCircuit.cooldownRemainingSeconds
        : 0;

    let effectiveStatus = this.status;
    if (aiAnalysisStatus === 'quota_paused' && this.sourceStatus === 'ok') {
      effectiveStatus = 'degraded_source_only';
    } else if (standardCircuit.state === 'open' || (searchCircuit.state === 'open' && this.sourceStatus === 'idle')) {
      effectiveStatus = 'quota_paused';
    }

    return {
      status: effectiveStatus,
      sourceStatus: this.sourceStatus,
      aiAnalysisStatus,
      searchGroundingStatus,
      lastSuccessfulScanAt: this.lastSuccessfulScanAt,
      lastSuccessfulSourceScanAt: this.lastSuccessfulSourceScanAt,
      lastSuccessfulAiAnalysisAt: this.lastSuccessfulAiAnalysisAt,
      lastAttemptAt: this.lastAttemptAt,
      lastErrorMessage: this.lastErrorMessage,
      lastErrorCode: this.lastErrorCode,
      failureReason: effectiveReason,
      hardPaused: effectiveHardPaused,
      requiresManualProbe: effectiveRequiresManualProbe,
      nextEligibleRetryAt: effectiveNextRetry,
      cooldownRemainingSeconds: effectiveCooldown,
      openUntil: standardCircuit.openUntil ?? searchCircuit.openUntil,
      lastUpdateCount: this.lastUpdateCount,
      lastSkippedUnchangedCount: this.lastSkippedUnchangedCount,
      lastScopeLabel: this.lastScopeLabel,
      queuedJobCount: this.deferredAiQueue.size,
      activeScopeJobs: this.activeJobs.size,
      cachedItemCount: this.versionStore.size,
      geminiConfigured: ai.configured,
      standardCircuitState: standardCircuit.state,
      searchCircuitState: searchCircuit.state,
      sourceOutcomes: [...this.lastSourceOutcomes],
    };
  }

  /**
   * Primary monitoring entry point:
   * - Single job lock per scope (concurrent identical calls share one execution).
   * - Cache hit within TTL returns instantly without re-fetching or calling Gemini.
   * - Decoupled official source retrieval (RBI/SEBI/PIB) runs independent of Gemini quota.
   * - Incremental SHA-256 comparison skips Gemini analysis for unchanged items.
   * - Never enters retry loops on hard quota exhaustion; queues eligible work cleanly.
   */
  async runMonitor(input: MonitorScopeInput): Promise<MonitorRunResult> {
    const safeCountry = String(input.country || 'India').trim().slice(0, 80) || 'India';
    const safeStates = Array.isArray(input.states)
      ? input.states.map((s) => String(s).trim().slice(0, 60)).filter(Boolean).slice(0, 8)
      : [];
    const safeIndustries = Array.isArray(input.industries)
      ? input.industries.map((i) => String(i).trim().slice(0, 80)).filter(Boolean).slice(0, 6)
      : [];
    const safeTopic = String(input.focusTopic || '').trim().slice(0, 200);
    const primaryIndustry = safeIndustries[0] || 'General Commercial';
    const scopeLabel = `${safeCountry} · ${safeStates.join(', ') || 'Central'} · ${primaryIndustry}`;
    const scopeKey = buildScopeKey({
      country: safeCountry,
      states: safeStates,
      industries: safeIndustries,
      focusTopic: safeTopic,
    });

    // 1) Serve cached scope snapshot when fresh and not explicitly refreshed.
    const cached = this.scopeCache.get(scopeKey);
    const nowMs = this.nowFn();
    if (cached && cached.expiresAtMs > nowMs && !input.forceRefresh && !input.manualRetry) {
      const ageSec = Math.max(0, Math.round((nowMs - cached.storedAtMs) / 1000));
      return {
        ...cached.result,
        cached: true,
        deduplicated: false,
        cacheAgeSeconds: ageSec,
        monitorStatus: this.getStatusSnapshot(),
      };
    }

    // 2) Enforce single in-flight monitoring job per scope.
    const existingJob = this.activeJobs.get(scopeKey);
    if (existingJob) {
      const res = await existingJob;
      return {
        ...res,
        deduplicated: true,
        monitorStatus: this.getStatusSnapshot(),
      };
    }

    const jobPromise = this.executeScopeMonitor({
      scopeKey,
      scopeLabel,
      country: safeCountry,
      states: safeStates,
      industry: primaryIndustry,
      focusTopic: safeTopic,
      manualRetry: Boolean(input.manualRetry),
    });

    this.activeJobs.set(scopeKey, jobPromise);
    try {
      return await jobPromise;
    } finally {
      this.activeJobs.delete(scopeKey);
    }
  }

  private async executeScopeMonitor(params: {
    scopeKey: string;
    scopeLabel: string;
    country: string;
    states: string[];
    industry: string;
    focusTopic: string;
    manualRetry: boolean;
  }): Promise<MonitorRunResult> {
    const retrievedAt = new Date(this.nowFn()).toISOString();
    this.lastAttemptAt = retrievedAt;
    this.lastScopeLabel = params.scopeLabel;

    // Step 1: Retrieve directly from verified official government RSS feeds (ZERO Gemini quota consumed).
    const { items: rawItems, outcomes } = await this.fetchOfficialSources(retrievedAt);
    this.lastSourceOutcomes = outcomes;
    const okCount = outcomes.filter((o) => o.ok).length;
    if (okCount === outcomes.length && okCount > 0) {
      this.sourceStatus = 'ok';
      this.lastSuccessfulSourceScanAt = retrievedAt;
    } else if (okCount > 0) {
      this.sourceStatus = 'partial';
      this.lastSuccessfulSourceScanAt = retrievedAt;
    } else {
      this.sourceStatus = 'error';
    }

    // Rank items by scope relevance and bound per-run count.
    const ranked = [...rawItems]
      .sort(
        (a, b) =>
          scoreItemRelevance(b, params.industry, params.focusTopic, params.states) -
          scoreItemRelevance(a, params.industry, params.focusTopic, params.states)
      )
      .slice(0, this.maxAiItemsPerRun);

    // Step 2: Incremental version comparison — skip Gemini analysis for unchanged items!
    const changedItems: RawSourceItem[] = [];
    const unchangedCandidates: MonitoredRegulatoryCandidate[] = [];
    let skippedUnchangedCount = 0;

    for (const item of ranked) {
      const idKey = this.itemIdentityKey(item);
      const prev = this.versionStore.get(idKey);
      if (prev && prev.contentHash === item.contentHash) {
        prev.lastSeenAt = retrievedAt;
        skippedUnchangedCount += 1;
        unchangedCandidates.push({
          ...prev.candidate,
          retrievedAt: prev.candidate.retrievedAt,
          aiAnalysisStatus:
            prev.candidate.aiAnalysisStatus === 'analyzed' ? 'skipped_unchanged' : prev.candidate.aiAnalysisStatus,
        });
      } else {
        changedItems.push(item);
      }
    }

    // Step 3: Optionally run healthy Gemini reasoning (standard pool, NO google_search tool!).
    let quotaError: GeminiServiceError | null = null;
    let otherAiError: string | null = null;
    let enriched = new Map<
      string,
      {
        summary: string;
        explanation: string;
        changeType: MonitoredRegulatoryCandidate['changeType'];
        affectedIndustries: string[];
        confidence: 'high' | 'medium' | 'low';
      }
    >();
    let queuedForAiCount = 0;

    if (changedItems.length > 0) {
      const standardOpen = this.geminiService.isScopeOpen('standard');
      if (standardOpen && !params.manualRetry) {
        quotaError = new GeminiServiceError({
          message: USER_MESSAGES.regulusQuotaExceeded,
          status: 429,
          code: 'GEMINI_QUOTA_EXCEEDED',
          retryable: false,
          quotaScope: 'standard',
          failureReason: this.geminiService.getStatus().circuits.standard.failureReason,
          requiresManualProbe: this.geminiService.getStatus().circuits.standard.requiresManualProbe,
          nextEligibleRetryAt: this.geminiService.getStatus().circuits.standard.nextEligibleRetryAt,
        });
      } else {
        const analysis = await this.analyzeNewItemsWithGemini({
          items: changedItems,
          industry: params.industry,
          states: params.states,
          focusTopic: params.focusTopic,
          allowManualProbe: params.manualRetry,
        });
        enriched = analysis.enriched;
        quotaError = analysis.quotaError;
        otherAiError = analysis.otherError;
      }
    }

    // Step 4: Assemble final candidates & update version store without deleting prior records.
    const freshCandidates: MonitoredRegulatoryCandidate[] = [];
    for (const item of changedItems) {
      const idKey = this.itemIdentityKey(item);
      const prev = this.versionStore.get(idKey);
      const nextVersion = prev ? prev.version + 1 : 1;
      const aiData = enriched.get(item.contentHash);

      let candidate: MonitoredRegulatoryCandidate;
      if (aiData) {
        candidate = {
          title: item.title,
          authority: item.authority,
          jurisdiction: item.jurisdiction,
          country: params.country,
          state: item.state,
          industry: params.industry,
          changeType: aiData.changeType,
          publicationDate: item.publicationDate,
          summary: aiData.summary,
          explanation: aiData.explanation,
          supportingEvidence: [item.title],
          sourceUrl: item.link,
          affectedIndustries: aiData.affectedIndustries,
          confidence: aiData.confidence,
          retrievedAt,
          retrievalMode: 'official_source_ai',
          aiAnalysisStatus: 'analyzed',
          contentHash: item.contentHash,
          version: nextVersion,
        };
      } else if (quotaError) {
        if (this.enqueueForDeferredAi(params.scopeKey, item, params.industry, params.focusTopic)) {
          queuedForAiCount += 1;
        }
        candidate = this.buildSourceOnlyCandidate(
          item,
          params.industry,
          nextVersion,
          'pending_quota',
          'Retrieved directly from official regulator feed. AI impact analysis is queued until AI quota is restored.'
        );
      } else {
        candidate = this.buildSourceOnlyCandidate(
          item,
          params.industry,
          nextVersion,
          'unavailable',
          'Retrieved directly from official regulator feed. Automated AI impact summary was skipped; review official source directly.'
        );
      }

      this.versionStore.set(idKey, {
        contentHash: item.contentHash,
        version: nextVersion,
        firstSeenAt: prev?.firstSeenAt ?? retrievedAt,
        lastSeenAt: retrievedAt,
        candidate,
      });
      freshCandidates.push(candidate);
    }

    const allUpdates = [...freshCandidates, ...unchangedCandidates];
    this.lastUpdateCount = allUpdates.length;
    this.lastSkippedUnchangedCount = skippedUnchangedCount;

    // Step 5: Update independent source vs AI health state (NEVER mark failed AI as success).
    if (quotaError) {
      this.aiAnalysisStatus = 'quota_paused';
      this.lastErrorCode = 'GEMINI_QUOTA_EXCEEDED';
      this.lastErrorMessage = USER_MESSAGES.regulusQuotaExceeded;
      this.status = okCount > 0 ? 'degraded_source_only' : 'quota_paused';
    } else if (otherAiError) {
      this.aiAnalysisStatus = 'error';
      this.lastErrorCode = 'UPSTREAM_ERROR';
      this.lastErrorMessage = otherAiError;
      this.status = okCount > 0 ? 'degraded_source_only' : 'error';
    } else if (okCount > 0) {
      this.aiAnalysisStatus = changedItems.length > 0 ? 'ok' : this.aiAnalysisStatus === 'idle' ? 'ok' : this.aiAnalysisStatus;
      if (changedItems.length > 0) {
        this.lastSuccessfulAiAnalysisAt = retrievedAt;
      }
      this.lastSuccessfulScanAt = retrievedAt;
      this.lastErrorCode = null;
      this.lastErrorMessage = null;
      this.status = 'ok';
    } else {
      this.status = 'error';
      this.lastErrorCode = 'SOURCE_UNAVAILABLE';
      this.lastErrorMessage = 'Official regulatory feeds were temporarily unreachable. Previously saved records remain available.';
    }

    const citationsMap = new Map<string, { url: string; title?: string }>();
    for (const u of allUpdates) {
      if (u.sourceUrl && !citationsMap.has(u.sourceUrl)) {
        citationsMap.set(u.sourceUrl, { url: u.sourceUrl, title: `${u.authority}: ${u.title}` });
      }
    }

    const notesParts: string[] = [];
    notesParts.push(`Fetched ${okCount}/${outcomes.length} official regulator feeds (${rawItems.length} total items).`);
    if (skippedUnchangedCount > 0) {
      notesParts.push(`Skipped AI re-analysis on ${skippedUnchangedCount} unchanged item(s).`);
    }
    if (quotaError) {
      notesParts.push(USER_MESSAGES.regulusQuotaExceeded);
      if (queuedForAiCount > 0) {
        notesParts.push(`Queued ${queuedForAiCount} changed item(s) for safe processing once quota is restored.`);
      }
    } else if (changedItems.length > 0 && enriched.size > 0) {
      notesParts.push(`Analyzed ${enriched.size} newly detected/updated item(s) via standard AI reasoning (no Google Search grounding quota used).`);
    } else if (changedItems.length === 0 && allUpdates.length > 0) {
      notesParts.push('All displayed items match previously stored versions (0 AI calls spent).');
    }

    const payload: Omit<MonitorRunResult, 'monitorStatus' | 'deduplicated' | 'cached' | 'cacheAgeSeconds'> = {
      updates: allUpdates,
      citations: Array.from(citationsMap.values()),
      scanNotes: notesParts.join(' '),
      retrievedAt,
      disclaimer:
        'Decoupled official-source monitoring (RBI, SEBI, PIB) with optional AI impact summarization. Always verify official gazettes before compliance changes.',
      skippedUnchangedCount,
      queuedForAiCount,
      sourceOutcomes: outcomes,
    };

    // Only cache successful source retrievals (never lock out recovery on total feed failure).
    if (okCount > 0) {
      const nowMs = this.nowFn();
      this.scopeCache.set(params.scopeKey, {
        result: payload,
        storedAtMs: nowMs,
        expiresAtMs: nowMs + this.sourceCacheTtlMs,
      });
    }

    return {
      ...payload,
      cached: false,
      deduplicated: false,
      cacheAgeSeconds: 0,
      monitorStatus: this.getStatusSnapshot(),
    };
  }

  /**
   * Drains deduplicated queued items once standard AI reasoning availability is restored.
   * Stops immediately if quota trips again (never loops).
   */
  async processDeferredQueue(maxBatch = 4, allowManualProbe = false): Promise<{
    processed: number;
    remaining: number;
    pausedByQuota: boolean;
  }> {
    if (this.deferredAiQueue.size === 0) {
      return { processed: 0, remaining: 0, pausedByQuota: this.geminiService.isScopeOpen('standard') };
    }
    const batch = Array.from(this.deferredAiQueue.values()).slice(0, Math.max(1, maxBatch));
    const items = batch.map((j) => j.item);
    const analysis = await this.analyzeNewItemsWithGemini({
      items,
      industry: batch[0].industry,
      states: ['Central'],
      focusTopic: batch[0].focusTopic,
      allowManualProbe,
    });

    if (analysis.quotaError) {
      this.aiAnalysisStatus = 'quota_paused';
      this.lastErrorCode = 'GEMINI_QUOTA_EXCEEDED';
      this.lastErrorMessage = USER_MESSAGES.regulusQuotaExceeded;
      return { processed: 0, remaining: this.deferredAiQueue.size, pausedByQuota: true };
    }

    let processed = 0;
    const nowIso = new Date(this.nowFn()).toISOString();
    for (const job of batch) {
      const aiData = analysis.enriched.get(job.contentHash);
      if (!aiData) {
        job.attempts += 1;
        if (job.attempts >= 2) this.deferredAiQueue.delete(job.jobKey);
        continue;
      }
      const idKey = this.itemIdentityKey(job.item);
      const existing = this.versionStore.get(idKey);
      if (existing) {
        existing.candidate = {
          ...existing.candidate,
          changeType: aiData.changeType,
          summary: aiData.summary,
          explanation: aiData.explanation,
          affectedIndustries: aiData.affectedIndustries,
          confidence: aiData.confidence,
          retrievalMode: 'official_source_ai',
          aiAnalysisStatus: 'analyzed',
          retrievedAt: nowIso,
        };
      }
      this.deferredAiQueue.delete(job.jobKey);
      processed += 1;
    }

    if (processed > 0) {
      this.aiAnalysisStatus = 'ok';
      this.lastSuccessfulAiAnalysisAt = nowIso;
      this.lastErrorCode = null;
      this.lastErrorMessage = null;
    }

    return {
      processed,
      remaining: this.deferredAiQueue.size,
      pausedByQuota: false,
    };
  }

  getCachedCandidates(): MonitoredRegulatoryCandidate[] {
    return Array.from(this.versionStore.values())
      .sort((a, b) => (a.lastSeenAt < b.lastSeenAt ? 1 : -1))
      .map((r) => r.candidate);
  }
}
