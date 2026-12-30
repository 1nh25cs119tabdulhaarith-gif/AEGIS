import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'url';
import {
  compareLocations,
  evaluateDocumentExpiry,
  parseDocumentTextDeterministically,
  parseStrictUtcDate,
} from './src/lib/veritasEngine.ts';
import {
  GeminiServiceError,
  GeminiServiceManager,
  USER_MESSAGES,
  extractUpstreamErrorInfo,
} from './server/geminiService.ts';
import { RegulusMonitorPipeline } from './server/regulusMonitor.ts';
import {
  compactConversationHistory,
  compactWorkspaceContext,
  detectSuggestedModule,
  estimateTokens,
  routeAssistantQuery,
} from './server/modelRouter.ts';
import { runAegisOneOrchestration } from './server/aegisOneOrchestrator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '14mb' }));

const PORT = Number(process.env.PORT || 3000);
const isRunningFromDist = path.basename(__dirname) === 'dist';
const isProduction = process.env.NODE_ENV === 'production' || isRunningFromDist;

const SERVER_START_MS = Date.now();

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=()');
  next();
});

// Single centralized Gemini AI service manager shared by all 12 AEGIS modules.
const geminiService = new GeminiServiceManager({
  maxConcurrent: 2,
  minRequestIntervalMs: 250,
  cacheMaxEntries: 200,
  defaultTimeoutMs: 30_000,
  defaultMaxRetries: 2,
  baseBackoffMs: 800,
  maxBackoffMs: 12_000,
  rateLimitCooldownMs: 45_000,
  hardQuotaCooldownMs: 5 * 60_000,
});

// In-memory cache TTLs (zero fake responses — cached entries always expose cached: true & original retrievedAt).
const CACHE_TTL = {
  veritasExtractMs: 24 * 60 * 60 * 1000, // 24h for unchanged documents
  regulusResearchMs: 30 * 60 * 1000,     // 30m
  regulusMonitorMs: 15 * 60 * 1000,      // 15m
  atlasCompareMs: 60 * 60 * 1000,        // 60m
  genesisExtractMs: 10 * 60 * 1000,      // 10m
  scribeDraftMs: 10 * 60 * 1000,         // 10m
  voiceTranscribeMs: 10 * 60 * 1000,     // 10m
  assistantSearchMs: 5 * 60 * 1000,      // 5m (only when web search grounding is enabled)
  assistantStandardMs: 5 * 60 * 1000,    // 5m keyed by exact workspaceContext SHA-256 (auto-invalidates on change)
} as const;

// Decoupled official-source monitoring pipeline (RBI, SEBI, PIB RSS feeds + incremental Gemini analysis).
const regulusMonitorPipeline = new RegulusMonitorPipeline({
  geminiService,
  sourceTimeoutMs: 6_000,
  sourceCacheTtlMs: CACHE_TTL.regulusMonitorMs,
  maxItemsPerFeed: 6,
  maxAiItemsPerRun: 6,
});

// Optional safe scheduled monitoring (disabled unless REGULUS_MONITOR_INTERVAL_MINUTES >= 15 is explicitly set).
const scheduledIntervalMinutes = Number(process.env.REGULUS_MONITOR_INTERVAL_MINUTES || 0);
if (Number.isFinite(scheduledIntervalMinutes) && scheduledIntervalMinutes >= 15) {
  const intervalMs = Math.round(scheduledIntervalMinutes * 60_000);
  setInterval(() => {
    void regulusMonitorPipeline
      .runMonitor({
        country: 'India',
        states: ['Central'],
        industries: ['General Commercial'],
      })
      .catch((err) => {
        console.warn('[REGULUS Scheduler] Skipped cycle:', err instanceof Error ? err.message : String(err));
      });
  }, intervalMs).unref?.();
}

function digestString(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function sendGeminiError(res: express.Response, err: unknown, label: string) {
  if (err instanceof GeminiServiceError) {
    if (err.retryAfterSeconds !== null && err.retryAfterSeconds > 0) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    res.status(err.status).json({
      error: err.message,
      code: err.code,
      retryable: err.retryable,
      retryAfterSeconds: err.retryAfterSeconds,
      quotaScope: err.quotaScope,
      failureReason: err.failureReason,
      requiresManualProbe: err.requiresManualProbe,
      nextEligibleRetryAt: err.nextEligibleRetryAt,
    });
    return;
  }
  console.error(`[${label}] Unexpected error:`, err instanceof Error ? err.message : String(err));
  res.status(502).json({
    error: USER_MESSAGES.serviceUnavailable,
    code: 'UPSTREAM_ERROR',
    retryable: false,
  });
}

function getRegulusMonitorSnapshot() {
  return regulusMonitorPipeline.getStatusSnapshot();
}

app.get('/api/health', (_req, res) => {
  const aiStatus = geminiService.getStatus();
  res.json({
    ok: true,
    service: 'aegis-onevoice',
    uiTheme: 'aegis-onevoice-dark',
    entryRoute: '/',
    evaluationDateUtc: new Date().toISOString().slice(0, 10),
    uptimeSeconds: Math.floor((Date.now() - SERVER_START_MS) / 1000),
    geminiConfigured: aiStatus.configured,
    aiService: {
      activeRequests: aiStatus.activeRequests,
      queueDepth: aiStatus.queueDepth,
      cacheEntries: aiStatus.cacheEntries,
      standardCircuit: aiStatus.circuits.standard.state,
      heliumCircuit: aiStatus.circuits.helium_daily.state,
      searchCircuit: aiStatus.circuits.google_search.state,
      searchHardPaused: aiStatus.circuits.google_search.hardPaused,
      searchRequiresManualProbe: aiStatus.circuits.google_search.requiresManualProbe,
      searchFailureReason: aiStatus.circuits.google_search.failureReason,
      searchCooldownRemainingSeconds: aiStatus.circuits.google_search.cooldownRemainingSeconds,
    },
    endpoints: [
      '/api/health',
      '/api/ai/status',
      '/api/veritas/analyze',
      '/api/veritas/parse-text',
      '/api/veritas/extract',
      '/api/regulus/research',
      '/api/regulus/monitor',
      '/api/regulus/monitor/status',
      '/api/regulus/monitor/probe',
      '/api/voice/transcribe',
      '/api/genesis/extract',
      '/api/atlas/compare',
      '/api/scribe/draft',
      '/api/conversation',
      '/api/assistant',
      '/api/assistant/stream',
      '/api/aegis-one/orchestrate',
    ],
  });
});

// Sanitized central AI service telemetry (zero secrets or raw prompts).
app.get('/api/ai/status', (_req, res) => {
  res.json({
    ...geminiService.getStatus(),
    regulusMonitor: getRegulusMonitorSnapshot(),
  });
});

// Lightweight REGULUS monitoring status endpoint (never triggers AI calls).
app.get('/api/regulus/monitor/status', (_req, res) => {
  res.json(getRegulusMonitorSnapshot());
});

app.post('/api/veritas/analyze', (req, res) => {
  try {
    const {
      profileLocation = '',
      documentLocation = '',
      profileSource = 'Business Profile',
      documentSource = 'Uploaded Document',
      uploadDate = '',
      expiryDate = '',
      referenceDate = '',
      requiresExpiry = true,
    } = req.body ?? {};

    const location = compareLocations({
      profileLocation: String(profileLocation),
      documentLocation: String(documentLocation),
      profileSource: String(profileSource),
      documentSource: String(documentSource),
    });

    const expiry = evaluateDocumentExpiry({
      uploadDate: String(uploadDate),
      expiryDate: String(expiryDate),
      referenceDate: referenceDate ? String(referenceDate) : undefined,
      requiresExpiry: Boolean(requiresExpiry),
    });

    res.json({
      location,
      expiry,
      evaluatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[VERITAS Analyze] error:', err instanceof Error ? err.message : String(err));
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to analyze document parameters.',
    });
  }
});

app.post('/api/veritas/parse-text', (req, res) => {
  try {
    const { text, fileName } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Plain text content is required for local parsing.' });
      return;
    }
    if (text.length > 250_000) {
      res.status(413).json({ error: 'Text document exceeds maximum 250 KB limit.' });
      return;
    }
    const result = parseDocumentTextDeterministically(text, String(fileName || 'document.txt'));
    res.json(result);
  } catch (err) {
    console.error('[VERITAS Text Parse] error:', err instanceof Error ? err.message : String(err));
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to parse document text.',
    });
  }
});

app.post('/api/veritas/extract', async (req, res) => {
  const { fileName, mimeType, base64Data, textContent, forceRefresh = false } = req.body ?? {};

  if (!fileName || typeof fileName !== 'string') {
    res.status(400).json({ error: 'fileName is required.' });
    return;
  }

  const allowedInlineMimes = new Set([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
  ]);
  const supportedInlineMime = typeof mimeType === 'string' && allowedInlineMimes.has(mimeType);

  let input: unknown;
  let contentDigest = '';
  const extractionPrompt = `Extract factual compliance metadata from the provided document (${fileName}).
Return strictly grounded values directly quoted from the document. Never guess or invent dates, locations, or citations.
If a field is missing or unreadable, return an empty string "" and list it inside missingFields.
Convert explicit dates to ISO YYYY-MM-DD while keeping the exact quote in expiryExcerpt.`;

  if (base64Data && supportedInlineMime) {
    const b64 = String(base64Data);
    if (b64.length > 14_000_000) {
      res.status(413).json({ error: 'Uploaded file exceeds maximum allowed size.' });
      return;
    }
    contentDigest = digestString(`${mimeType}:${b64}`);
    input = [
      {
        type: mimeType.startsWith('image/') ? 'image' : 'document',
        mime_type: mimeType,
        data: b64,
      },
      { type: 'text', text: extractionPrompt },
    ];
  } else if (typeof textContent === 'string' && textContent.trim()) {
    const sliced = textContent.slice(0, 24000);
    contentDigest = digestString(`text:${sliced}`);
    input = `${extractionPrompt}\n\nDocument text:\n${sliced}`;
  } else {
    res.status(400).json({
      error: 'Unsupported document payload. Provide a PDF/image (base64Data) or UTF-8 textContent.',
    });
    return;
  }

  try {
    const result = await geminiService.execute({
      operation: 'veritas_extract',
      module: 'VERITAS',
      model: 'gemini-3.5-flash-lite',
      quotaScope: 'standard',
      cacheKeyParts: [contentDigest],
      cacheTtlMs: CACHE_TTL.veritasExtractMs,
      forceRefresh: Boolean(forceRefresh),
      timeoutMs: 30_000,
      task: async (ai) => {
        const interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: input as string,
          system_instruction:
            'You are a strict compliance document parser. Extract verbatim facts only. Never decide which conflicting record is legally authoritative, and never invent missing fields.',
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                entityName: { type: 'string' },
                documentType: { type: 'string' },
                detectedLocation: { type: 'string' },
                locationExcerpt: { type: 'string' },
                expiryDate: { type: 'string' },
                expiryExcerpt: { type: 'string' },
                issueDate: { type: 'string' },
                summaryExcerpt: { type: 'string' },
                uncertaintyNotes: { type: 'string' },
                missingFields: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: [
                'entityName',
                'documentType',
                'detectedLocation',
                'locationExcerpt',
                'expiryDate',
                'expiryExcerpt',
                'issueDate',
                'summaryExcerpt',
                'uncertaintyNotes',
                'missingFields',
              ],
            },
          },
        });

        const rawJson = interaction.output_text?.trim();
        if (!rawJson) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.serviceUnavailable,
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: true,
            upstreamMessage: 'Model returned an empty extraction payload.',
          });
        }

        const parsed = JSON.parse(rawJson);
        const normalizedExpiry = parsed.expiryDate ? parseStrictUtcDate(parsed.expiryDate)?.iso ?? '' : '';
        const normalizedIssue = parsed.issueDate ? parseStrictUtcDate(parsed.issueDate)?.iso ?? '' : '';

        return {
          entityName: String(parsed.entityName || '').slice(0, 160),
          documentType: String(parsed.documentType || 'Uploaded Document').slice(0, 120),
          detectedLocation: String(parsed.detectedLocation || '').slice(0, 200),
          locationExcerpt: String(parsed.locationExcerpt || '').slice(0, 600),
          expiryDate: normalizedExpiry,
          expiryExcerpt: String(parsed.expiryExcerpt || '').slice(0, 600),
          issueDate: normalizedIssue,
          summaryExcerpt: String(parsed.summaryExcerpt || '').slice(0, 1200),
          uncertaintyNotes: String(parsed.uncertaintyNotes || '').slice(0, 500),
          missingFields: Array.isArray(parsed.missingFields)
            ? parsed.missingFields.map((x: unknown) => String(x).slice(0, 60)).slice(0, 12)
            : [],
          extractionMethod: 'gemini_api' as const,
        };
      },
    });

    res.json({
      ...result.data,
      retrievedAt: result.retrievedAt,
      cached: result.cached,
      cacheAgeSeconds: result.cacheAgeSeconds,
    });
  } catch (err) {
    sendGeminiError(res, err, 'Document extraction');
  }
});

// Grounded REGULUS regulatory research using Google Search citations
app.post('/api/regulus/research', async (req, res) => {
  const { query: userQuery, country = 'India', state = '', industry = '', forceRefresh = false } = req.body ?? {};
  if (typeof userQuery !== 'string' || userQuery.trim().length < 5) {
    res.status(400).json({ error: 'Please provide a regulatory question of at least 5 characters.' });
    return;
  }

  const safeQuery = userQuery.trim().slice(0, 500);
  const safeCountry = String(country || '').slice(0, 80);
  const safeState = String(state || '').slice(0, 80);
  const safeIndustry = String(industry || '').slice(0, 100);
  const scope = [
    safeCountry ? `Country: ${safeCountry}` : '',
    safeState ? `State/Region: ${safeState}` : '',
    safeIndustry ? `Industry: ${safeIndustry}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  try {
    const result = await geminiService.execute({
      operation: 'regulus_research',
      module: 'REGULUS',
      model: 'gemini-helium',
      quotaScope: 'google_search',
      cacheKeyParts: [safeQuery.toLowerCase(), safeCountry.toLowerCase(), safeState.toLowerCase(), safeIndustry.toLowerCase()],
      cacheTtlMs: CACHE_TTL.regulusResearchMs,
      forceRefresh: Boolean(forceRefresh),
      timeoutMs: 40_000,
      task: async (ai) => {
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          input: `Regulatory Research Question: ${safeQuery}\nJurisdiction Scope: ${scope || 'General'}\n\nStructure your answer clearly with these headings:\n1. Official Mandatory Requirements\n2. Non-Mandatory Best Practices / Recommendations\n3. Source Dates & Outdated-Regulation Risk\n4. Plain-Language Summary\n5. Missing Information Needed for Accurate Assessment\n6. Uncertainty & Limitations\n\nRules: Prefer official government and regulatory sources. Do NOT invent laws, URLs, or dates. Explicitly state when publication dates are unavailable. Never claim guaranteed legal compliance or official approval.`,
          system_instruction:
            'You are REGULUS, a regulatory intelligence assistant. Ground strictly in verified search results. Distinguish mandatory legal rules from recommendations. Never claim guaranteed compliance or legal advice.',
          generation_config: { thinking_level: 'low' },
          tools: [{ type: 'google_search' }],
          store: false,
        });

        const summaryMarkdown = interaction.output_text?.trim();
        if (!summaryMarkdown) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.serviceUnavailable,
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: true,
            quotaScope: 'google_search',
            upstreamMessage: 'Regulatory research returned an empty response.',
          });
        }

        const citationMap = new Map<string, { url: string; title?: string }>();
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url && !citationMap.has(ann.url)) {
                    citationMap.set(ann.url, { url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }

        return {
          query: safeQuery,
          country: safeCountry,
          state: safeState,
          industry: safeIndustry,
          summaryMarkdown,
          citations: Array.from(citationMap.values()),
          disclaimer:
            'AI-assisted research summary grounded in retrieved public sources. Not legal advice; does not guarantee compliance or official approval.',
        };
      },
    });

    res.json({
      ...result.data,
      retrievedAt: result.retrievedAt,
      cached: result.cached,
      cacheAgeSeconds: result.cacheAgeSeconds,
    });
  } catch (err) {
    sendGeminiError(res, err, 'Regulatory research');
  }
});

// LEXICON multilingual voice transcription using Gemini 3.5 Transcribe (v1beta)
app.post('/api/voice/transcribe', async (req, res) => {
  const {
    base64Audio,
    mimeType = 'audio/webm',
    languageCode = 'en-IN',
    languageName = 'English (India)',
  } = req.body ?? {};

  if (typeof base64Audio !== 'string' || base64Audio.trim().length < 16) {
    res.status(400).json({ error: 'base64Audio payload is required for transcription.' });
    return;
  }
  if (base64Audio.length > 12_000_000) {
    res.status(413).json({ error: 'Audio recording exceeds the maximum allowed size.' });
    return;
  }

  const allowedAudioMimes = new Set([
    'audio/webm',
    'audio/webm;codecs=opus',
    'audio/mp4',
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/ogg',
    'audio/ogg;codecs=opus',
  ]);
  const normalizedMime = String(mimeType).toLowerCase().trim();
  const baseMime = normalizedMime.split(';')[0];
  if (!allowedAudioMimes.has(normalizedMime) && !allowedAudioMimes.has(baseMime)) {
    res.status(400).json({ error: `Unsupported audio mime type: ${mimeType}.` });
    return;
  }

  const audioDigest = digestString(`${baseMime}:${languageCode}:${base64Audio.trim()}`);

  try {
    const result = await geminiService.execute({
      operation: 'voice_transcribe',
      module: 'LEXICON',
      model: 'gemini-3.5-transcribe',
      clientVariant: 'v1beta',
      quotaScope: 'standard',
      cacheKeyParts: [audioDigest],
      cacheTtlMs: CACHE_TTL.voiceTranscribeMs,
      timeoutMs: 35_000,
      task: async (audioAi) => {
        const interaction = await audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              data: base64Audio.trim(),
              mime_type: baseMime,
            },
            {
              type: 'text',
              text: `Transcribe this spoken business description faithfully. Primary expected language: ${String(languageName).slice(0, 60)} (${String(languageCode).slice(0, 16)}). If the speaker uses another Indian language or English, preserve their spoken words accurately. Return only the transcript text with no commentary.`,
            },
          ],
          store: false,
        });

        const transcript = interaction.output_text?.trim() || '';
        if (!transcript) {
          throw new GeminiServiceError({
            message: 'Transcription returned an empty result. Please speak clearly and try again.',
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: false,
            upstreamMessage: 'Empty transcript returned.',
          });
        }

        return {
          transcript,
          languageCode: String(languageCode).slice(0, 16),
          languageName: String(languageName).slice(0, 60),
          model: 'gemini-3.5-transcribe',
        };
      },
    });

    res.json({
      ...result.data,
      transcribedAt: result.retrievedAt,
      cached: result.cached,
    });
  } catch (err) {
    sendGeminiError(res, err, 'Voice transcription');
  }
});

// GENESIS structured business profile extraction from free-text or voice transcript
app.post('/api/genesis/extract', async (req, res) => {
  const { text, languageCode = 'en-IN' } = req.body ?? {};
  if (typeof text !== 'string' || text.trim().length < 10) {
    res.status(400).json({ error: 'Please provide at least 10 characters describing the business.' });
    return;
  }

  const trimmedText = text.trim().slice(0, 8000);

  try {
    const result = await geminiService.execute({
      operation: 'genesis_extract',
      module: 'GENESIS',
      model: 'gemini-3.5-flash-lite',
      quotaScope: 'standard',
      cacheKeyParts: [digestString(trimmedText), String(languageCode).slice(0, 16)],
      cacheTtlMs: CACHE_TTL.genesisExtractMs,
      timeoutMs: 20_000,
      task: async (ai) => {
        const interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: `Extract structured Indian business onboarding profile fields from the following description (may include English or Indian languages, hint: ${String(languageCode).slice(0, 16)}).\nNever guess or invent unstated numbers, booleans, or states. If unstated, return empty string for strings, null for numbers/booleans, and list unstated items in missingFields.\n\nDescription:\n${trimmedText}`,
          system_instruction:
            'You are GENESIS, a factual compliance onboarding extractor. Output strictly grounded JSON matching the schema. Do not invent facts or assume legal status.',
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                state: { type: 'string' },
                jurisdiction: { type: 'string' },
                industry: { type: 'string' },
                entityType: { type: 'string' },
                annualTurnoverInr: { type: ['number', 'null'] },
                employeeCount: { type: ['number', 'null'] },
                exportsGoods: { type: ['boolean', 'null'] },
                handlesFood: { type: ['boolean', 'null'] },
                hasPhysicalPremises: { type: ['boolean', 'null'] },
                missingFields: { type: 'array', items: { type: 'string' } },
                notes: { type: 'string' },
              },
              required: [
                'name',
                'state',
                'jurisdiction',
                'industry',
                'entityType',
                'annualTurnoverInr',
                'employeeCount',
                'exportsGoods',
                'handlesFood',
                'hasPhysicalPremises',
                'missingFields',
                'notes',
              ],
            },
          },
        });

        const rawJson = interaction.output_text?.trim();
        if (!rawJson) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.serviceUnavailable,
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: true,
            upstreamMessage: 'GENESIS extraction returned an empty response.',
          });
        }

        const parsed = JSON.parse(rawJson);
        return {
          name: String(parsed.name || '').slice(0, 160),
          state: String(parsed.state || '').slice(0, 80),
          jurisdiction: String(parsed.jurisdiction || (parsed.state ? `India (${parsed.state})` : '')).slice(0, 120),
          industry: String(parsed.industry || '').slice(0, 120),
          entityType: String(parsed.entityType || '').slice(0, 60),
          annualTurnoverInr:
            typeof parsed.annualTurnoverInr === 'number' && Number.isFinite(parsed.annualTurnoverInr) && parsed.annualTurnoverInr >= 0
              ? parsed.annualTurnoverInr
              : null,
          employeeCount:
            typeof parsed.employeeCount === 'number' && Number.isFinite(parsed.employeeCount) && parsed.employeeCount >= 0
              ? Math.floor(parsed.employeeCount)
              : null,
          exportsGoods: typeof parsed.exportsGoods === 'boolean' ? parsed.exportsGoods : null,
          handlesFood: typeof parsed.handlesFood === 'boolean' ? parsed.handlesFood : null,
          hasPhysicalPremises:
            typeof parsed.hasPhysicalPremises === 'boolean' ? parsed.hasPhysicalPremises : null,
          missingFields: Array.isArray(parsed.missingFields)
            ? parsed.missingFields.map((x: unknown) => String(x).slice(0, 60)).slice(0, 12)
            : [],
          notes: String(parsed.notes || '').slice(0, 500),
        };
      },
    });

    res.json({
      ...result.data,
      retrievedAt: result.retrievedAt,
      cached: result.cached,
    });
  } catch (err) {
    sendGeminiError(res, err, 'Profile extraction');
  }
});

// ATLAS Indian state-to-state regulatory comparison & document reuse analysis
app.post('/api/atlas/compare', async (req, res) => {
  const {
    primaryState = '',
    targetState = '',
    industry = 'General Commercial',
    businessActivity = '',
    forceRefresh = false,
  } = req.body ?? {};

  const pState = String(primaryState).trim().slice(0, 80);
  const tState = String(targetState).trim().slice(0, 80);
  const safeIndustry = String(industry).slice(0, 100);
  const safeActivity = String(businessActivity).slice(0, 240);

  if (!pState || !tState) {
    res.status(400).json({ error: 'Both primaryState and targetState are required.' });
    return;
  }
  if (pState.toLowerCase() === tState.toLowerCase()) {
    res.status(400).json({ error: 'Select two different states to compare regulatory obligations.' });
    return;
  }

  try {
    const result = await geminiService.execute({
      operation: 'atlas_compare',
      module: 'ATLAS',
      model: 'gemini-helium',
      quotaScope: 'google_search',
      cacheKeyParts: [pState.toLowerCase(), tState.toLowerCase(), safeIndustry.toLowerCase(), safeActivity.toLowerCase()],
      cacheTtlMs: CACHE_TTL.atlasCompareMs,
      forceRefresh: Boolean(forceRefresh),
      timeoutMs: 40_000,
      task: async (ai) => {
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          input: `Compare business regulatory and licensing requirements between ${pState} and ${tState} (India) for industry "${safeIndustry}"${safeActivity ? ` involving: ${safeActivity}` : ''}.

Use these exact headings:
1. Shared Central Requirements (Reusable across both states)
2. Documents That Can Be Reused vs. State-Specific Filings Required
3. Key State Differences (${pState} vs. ${tState}) — Shops & Establishments, Professional Tax, Trade License, GST Additional Place of Business
4. Lease / Address Contradiction Watchpoints
5. Uncertainty, Source Dates & Missing Info

Rules: Ground strictly in official government/regulatory sources found via search. Do NOT invent statutory thresholds, fees, or URLs. Explicitly note when a rule or fee varies by municipality or publication date is unavailable.`,
          system_instruction:
            'You are ATLAS, an Indian inter-state regulatory comparison assistant. Ground strictly in retrieved official sources. Never provide legal advice or guarantee approvals.',
          generation_config: { thinking_level: 'low' },
          tools: [{ type: 'google_search' }],
          store: false,
        });

        const summaryMarkdown = interaction.output_text?.trim();
        if (!summaryMarkdown) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.serviceUnavailable,
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: true,
            quotaScope: 'google_search',
            upstreamMessage: 'ATLAS comparison returned an empty response.',
          });
        }

        const citationMap = new Map<string, { url: string; title?: string }>();
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url && !citationMap.has(ann.url)) {
                    citationMap.set(ann.url, { url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }

        return {
          primaryState: pState,
          targetState: tState,
          industry: safeIndustry,
          businessActivity: safeActivity,
          summaryMarkdown,
          citations: Array.from(citationMap.values()),
          disclaimer:
            'AI-assisted inter-state comparison grounded in public sources. Not legal advice; verify state fees and municipal rules on official portals.',
        };
      },
    });

    res.json({
      ...result.data,
      retrievedAt: result.retrievedAt,
      cached: result.cached,
      cacheAgeSeconds: result.cacheAgeSeconds,
    });
  } catch (err) {
    sendGeminiError(res, err, 'State comparison');
  }
});

// SCRIBE grounded application draft / cover letter generator
app.post('/api/scribe/draft', async (req, res) => {
  const {
    draftType = 'GST Additional Place of Business Cover Letter',
    entityName = '',
    primaryState = '',
    extractedSummary = '',
    additionalContext = '',
  } = req.body ?? {};

  if (!String(entityName).trim() && !String(extractedSummary).trim()) {
    res.status(400).json({ error: 'Provide an entity name or extracted document text to generate a draft.' });
    return;
  }

  const safeDraftType = String(draftType).slice(0, 140);
  const safeEntity = String(entityName || '').slice(0, 160);
  const safeState = String(primaryState || '').slice(0, 80);
  const safeSummary = String(extractedSummary || '').slice(0, 4000);
  const safeContext = String(additionalContext || '').slice(0, 1500);

  try {
    const result = await geminiService.execute({
      operation: 'scribe_draft',
      module: 'SCRIBE',
      model: 'gemini-3.5-flash-lite',
      quotaScope: 'standard',
      cacheKeyParts: [safeDraftType, safeEntity, safeState, digestString(`${safeSummary}\0${safeContext}`)],
      cacheTtlMs: CACHE_TTL.scribeDraftMs,
      timeoutMs: 25_000,
      task: async (ai) => {
        const interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: `Draft a formal, structured compliance document/letter for:
Draft Type: ${safeDraftType}
Entity Name: ${safeEntity || '[REQUIRED: Legal Entity Name]'}
Jurisdiction / State: ${safeState || '[REQUIRED: State / Jurisdiction]'}
Extracted Source Facts:
${safeSummary || 'None attached yet.'}
Additional User Notes:
${safeContext || 'None'}

Rules:
- Use ONLY the facts provided above. NEVER invent GSTINs, CINs, PANs, license numbers, addresses, fees, or dates.
- Insert clear [REQUIRED: ...] placeholders wherever mandatory factual information is missing.
- End with a short Checklist of Missing Information & Attachments Needed Before Submission.`,
          system_instruction:
            'You are SCRIBE, a factual compliance drafting assistant. Produce clean Markdown drafts grounded strictly in provided facts. Never claim legal validity or official approval.',
          store: false,
        });

        const draftMarkdown = interaction.output_text?.trim();
        if (!draftMarkdown) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.serviceUnavailable,
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: true,
            upstreamMessage: 'SCRIBE returned an empty draft.',
          });
        }

        return {
          draftType: safeDraftType,
          draftMarkdown,
          disclaimer:
            'AI-assisted compliance draft using only supplied inputs. Verify all placeholders and statutory requirements before filing.',
        };
      },
    });

    res.json({
      ...result.data,
      generatedAt: result.retrievedAt,
      cached: result.cached,
    });
  } catch (err) {
    sendGeminiError(res, err, 'Draft generation');
  }
});

// LEXICON multilingual voice-first conversation endpoint grounded in workspace summary
app.post('/api/conversation', async (req, res) => {
  const {
    message = '',
    languageCode = 'en-IN',
    languageName = 'English (India)',
    workspaceSummary = '',
    history = [],
  } = req.body ?? {};

  const trimmed = String(message).trim();
  if (trimmed.length < 2) {
    res.status(400).json({ error: 'Please enter or speak a question.' });
    return;
  }

  const safeHistory = Array.isArray(history)
    ? history
        .slice(-6)
        .map((m) => `${m?.role === 'assistant' ? 'Assistant' : 'User'}: ${String(m?.content || '').slice(0, 400)}`)
        .join('\n')
    : '';

  try {
    const result = await geminiService.execute({
      operation: 'lexicon_conversation',
      module: 'LEXICON',
      model: 'gemini-3.5-flash-lite',
      quotaScope: 'standard',
      cacheKeyParts: [trimmed.slice(0, 400).toLowerCase(), String(languageCode).slice(0, 16), digestString(safeHistory)],
      cacheTtlMs: 2 * 60 * 1000,
      timeoutMs: 18_000,
      task: async (ai) => {
        const interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: `Lang: ${String(languageName).slice(0, 40)} (${String(languageCode).slice(0, 16)}). Keep AEGIS module names uppercase English.\nContext: ${compactWorkspaceContext(String(workspaceSummary || ''), 900)}\n${safeHistory ? `Recent:\n${compactConversationHistory(history, 3, 220)}\n` : ''}Q: ${trimmed.slice(0, 800)}`,
          system_instruction:
            'You are AEGIS OneVoice, a concise, neutral regulatory assistant for Indian businesses. Reply in 2-4 crisp sentences. Never invent laws or case numbers. Not legal advice.',
          store: false,
        });

        const reply = interaction.output_text?.trim();
        if (!reply) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.serviceUnavailable,
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: true,
            upstreamMessage: 'Assistant returned an empty reply.',
          });
        }

        const moduleSlugs = [
          'veritas', 'regulus', 'scribe', 'atlas', 'chronos', 'sentinel',
          'oracle', 'nexus', 'lexicon', 'prism', 'vault', 'genesis',
        ];
        const upperReply = reply.toUpperCase();
        const suggestedModule =
          moduleSlugs.find((s) => s !== 'lexicon' && upperReply.includes(s.toUpperCase())) || null;

        return {
          reply,
          languageCode: String(languageCode).slice(0, 16),
          suggestedModule,
          disclaimer:
            'AI-assisted guidance based on your workspace context. Not legal advice.',
        };
      },
    });

    res.json({
      ...result.data,
      repliedAt: result.retrievedAt,
    });
  } catch (err) {
    sendGeminiError(res, err, 'Conversation request');
  }
});

function sanitizeServerHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed.slice(0, 500) : '';
  } catch {
    return '';
  }
}

function parseJsonFromModelText(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Model response did not contain valid JSON.');
  }
}

// Decoupled Live Regulatory Monitoring endpoint:
// - Default: fetches verified official government RSS feeds (RBI, SEBI, PIB) independently of Gemini grounding quota,
//   applies SHA-256 incremental diffing, and uses healthy gemini-3.5-flash-lite only for new/changed items.
// - Optional `useSearchGrounding: true`: uses Gemini Google Search grounding ONLY when explicitly requested and not hard-paused.
app.post('/api/regulus/monitor', async (req, res) => {
  const {
    country = 'India',
    states = [],
    industries = [],
    focusTopic = '',
    forceRefresh = false,
    useSearchGrounding = false,
    manualRetry = false,
  } = req.body ?? {};

  const safeCountry = String(country || 'India').trim().slice(0, 80);
  const safeStates = Array.isArray(states)
    ? states.map((s) => String(s).trim().slice(0, 60)).filter(Boolean).slice(0, 8)
    : [];
  const safeIndustries = Array.isArray(industries)
    ? industries.map((i) => String(i).trim().slice(0, 80)).filter(Boolean).slice(0, 6)
    : [];
  const safeTopic = String(focusTopic || '').trim().slice(0, 200);

  if (useSearchGrounding) {
    try {
      const result = await geminiService.execute({
        operation: 'regulus_monitor_grounded',
        module: 'REGULUS',
        model: 'gemini-3.5-flash-lite',
        quotaScope: 'google_search',
        cacheKeyParts: [
          safeCountry.toLowerCase(),
          safeStates.map((s) => s.toLowerCase()).sort(),
          safeIndustries.map((i) => i.toLowerCase()).sort(),
          safeTopic.toLowerCase(),
        ],
        cacheTtlMs: CACHE_TTL.regulusMonitorMs,
        forceRefresh: Boolean(forceRefresh),
        allowManualProbe: Boolean(manualRetry),
        timeoutMs: 30_000,
        maxRetries: 0,
        task: async (ai) => {
          const interaction = await ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: `Search official government sources for recent regulatory updates for: Country=${safeCountry}, States=${safeStates.join(', ') || 'Central'}, Industries=${safeIndustries.join(', ') || 'General'}${safeTopic ? `, Focus=${safeTopic}` : ''}. Return JSON {"updates":[{"title":"","authority":"","jurisdiction":"","state":"","industry":"","changeType":"amendment","publicationDate":"","summary":"","explanation":"","supportingEvidence":[],"sourceUrl":"","affectedIndustries":[],"confidence":"medium"}],"scanNotes":""}. Never invent URLs or dates.`,
            system_instruction:
              'You are REGULUS Live Monitor. Output strictly grounded JSON from search results only. Never invent URLs or circular numbers.',
            tools: [{ type: 'google_search' }],
            store: false,
          });
          const itemRetrievedAt = new Date().toISOString();
          const groundedCitations = new Map<string, { url: string; title?: string }>();
          for (const step of interaction.steps ?? []) {
            if (step.type === 'model_output') {
              for (const block of step.content ?? []) {
                if (block.type === 'text') {
                  for (const ann of block.annotations ?? []) {
                    if (ann.type === 'url_citation' && ann.url) {
                      const safeUrl = sanitizeServerHttpUrl(ann.url);
                      if (safeUrl && !groundedCitations.has(safeUrl)) {
                        groundedCitations.set(safeUrl, { url: safeUrl, title: ann.title });
                      }
                    }
                  }
                }
              }
            }
          }
          let parsedObj: Record<string, unknown> = {};
          let parseError = false;
          try {
            const candidate = parseJsonFromModelText(interaction.output_text || '{}');
            if (candidate && typeof candidate === 'object') {
              parsedObj = candidate as Record<string, unknown>;
            }
          } catch {
            parseError = true;
          }
          const rawUpdates = Array.isArray(parsedObj.updates) ? parsedObj.updates : [];
          const citationUrls = Array.from(groundedCitations.keys());
          const updates = rawUpdates
            .slice(0, 6)
            .map((item, idx) => {
              const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
              const title = String(rec.title || '').trim().slice(0, 200);
              if (title.length < 3) return null;
              const finalUrl = sanitizeServerHttpUrl(rec.sourceUrl) || citationUrls[idx] || citationUrls[0] || '';
              return {
                title,
                authority: String(rec.authority || 'Regulatory Authority').trim().slice(0, 140),
                jurisdiction: String(rec.jurisdiction || safeCountry).trim().slice(0, 120),
                country: safeCountry,
                state: String(rec.state || safeStates[0] || 'Central').trim().slice(0, 80),
                industry: String(rec.industry || safeIndustries[0] || 'General').trim().slice(0, 100),
                changeType: 'amendment',
                publicationDate: String(rec.publicationDate || 'Not specified in source').trim().slice(0, 40),
                summary: String(rec.summary || '').trim().slice(0, 1000),
                explanation: String(rec.explanation || '').trim().slice(0, 1000),
                supportingEvidence: Array.isArray(rec.supportingEvidence)
                  ? rec.supportingEvidence.map((e) => String(e).trim().slice(0, 300)).filter(Boolean).slice(0, 8)
                  : [],
                sourceUrl: finalUrl,
                affectedIndustries: Array.isArray(rec.affectedIndustries)
                  ? rec.affectedIndustries.map((i) => String(i).trim().slice(0, 80)).filter(Boolean).slice(0, 10)
                  : [],
                confidence: 'medium',
                retrievedAt: itemRetrievedAt,
                retrievalMode: 'google_search_grounded',
                aiAnalysisStatus: 'analyzed',
                contentHash: digestString(`${title}|${finalUrl}`),
                version: 1,
              };
            })
            .filter(Boolean);
          return {
            updates,
            citations: Array.from(groundedCitations.values()),
            scanNotes: String(parsedObj.scanNotes || '').trim().slice(0, 500),
            parseError,
            disclaimer:
              'Live web-grounded regulatory scan. Always verify official government portals before acting.',
          };
        },
      });
      res.json({
        ...result.data,
        retrievedAt: result.retrievedAt,
        cached: result.cached,
        deduplicated: result.deduplicated,
        cacheAgeSeconds: result.cacheAgeSeconds,
        skippedUnchangedCount: 0,
        queuedForAiCount: 0,
        sourceOutcomes: [],
        monitorStatus: getRegulusMonitorSnapshot(),
      });
      return;
    } catch (err) {
      sendGeminiError(res, err, 'Live regulatory monitor (grounded)');
      return;
    }
  }

  try {
    const result = await regulusMonitorPipeline.runMonitor({
      country: safeCountry,
      states: safeStates,
      industries: safeIndustries,
      focusTopic: safeTopic,
      forceRefresh: Boolean(forceRefresh),
      manualRetry: Boolean(manualRetry),
    });
    res.json(result);
  } catch (err) {
    console.error('[REGULUS Monitor] Unexpected error:', err instanceof Error ? err.message : String(err));
    res.status(502).json({
      error: USER_MESSAGES.regulusQuotaExceeded,
      code: 'MONITOR_ERROR',
      retryable: false,
      monitorStatus: getRegulusMonitorSnapshot(),
    });
  }
});

// Safe manual probe endpoint to check whether quota availability has been restored without looping.
app.post('/api/regulus/monitor/probe', async (req, res) => {
  const rawScope = String(req.body?.scope || 'standard');
  const scope: 'standard' | 'google_search' = rawScope === 'google_search' ? 'google_search' : 'standard';

  try {
    await geminiService.execute({
      operation: `regulus_quota_probe_${scope}`,
      module: 'REGULUS',
      model: 'gemini-3.5-flash-lite',
      quotaScope: scope,
      timeoutMs: 15_000,
      maxRetries: 0,
      allowManualProbe: true,
      task: async (ai) => {
        const probe = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: scope === 'google_search' ? 'Latest RBI press release title' : 'Reply OK',
          ...(scope === 'google_search' ? { tools: [{ type: 'google_search' as const }] } : {}),
          store: false,
        });
        return { ok: Boolean(probe.output_text?.trim()) };
      },
    });

    let queueResult = { processed: 0, remaining: 0, pausedByQuota: false };
    if (scope === 'standard') {
      queueResult = await regulusMonitorPipeline.processDeferredQueue(4, false);
    }

    res.json({
      ok: true,
      scope,
      restored: true,
      queueResult,
      monitorStatus: getRegulusMonitorSnapshot(),
    });
  } catch (err) {
    if (err instanceof GeminiServiceError) {
      if (err.retryAfterSeconds !== null && err.retryAfterSeconds > 0) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      res.status(err.status).json({
        ok: false,
        scope,
        restored: false,
        error: err.message,
        code: err.code,
        failureReason: err.failureReason,
        requiresManualProbe: err.requiresManualProbe,
        nextEligibleRetryAt: err.nextEligibleRetryAt,
        retryAfterSeconds: err.retryAfterSeconds,
        monitorStatus: getRegulusMonitorSnapshot(),
      });
      return;
    }
    res.status(502).json({
      ok: false,
      scope,
      restored: false,
      error: USER_MESSAGES.regulusQuotaExceeded,
      monitorStatus: getRegulusMonitorSnapshot(),
    });
  }
});

// Unified Central AI Assistant (fast intelligent routing + evidence-hash cache + optional streaming)
app.post('/api/assistant', async (req, res) => {
  const startMs = Date.now();
  const {
    question = '',
    activeModule = 'overview',
    orgScopeLabel = 'All Workspaces',
    workspaceContext = '',
    history = [],
    useWebSearch = false,
    detailMode = 'concise',
  } = req.body ?? {};

  const trimmed = String(question || '').trim();
  if (trimmed.length < 2) {
    res.status(400).json({ error: 'Please enter a compliance question for the Central AI Assistant.' });
    return;
  }

  const wantSearch = Boolean(useWebSearch);
  const mode: 'concise' | 'detailed' = detailMode === 'detailed' ? 'detailed' : 'concise';
  const heliumOpen = geminiService.isScopeOpen('helium_daily');
  const route = routeAssistantQuery({
    question: trimmed,
    activeModule: String(activeModule),
    useWebSearch: wantSearch,
    detailMode: mode,
    heliumCircuitOpen: heliumOpen,
    workspaceContext: String(workspaceContext || ''),
  });

  const compactContext = compactWorkspaceContext(String(workspaceContext || ''), route.maxWorkspaceChars);
  const compactHist = compactConversationHistory(history, route.maxHistoryTurns, route.maxHistoryCharsPerTurn);
  const promptText = [
    `Module: ${String(activeModule).slice(0, 32)} | Scope: ${String(orgScopeLabel).slice(0, 80)}`,
    `Workspace: ${compactContext}`,
    compactHist ? `Recent:\n${compactHist}` : '',
    `Question: ${trimmed.slice(0, 1200)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const estimatedInputTokens = estimateTokens(route.systemInstruction) + estimateTokens(promptText);
  const contextDigest = digestString(`${workspaceContext}\0${compactHist}`);

  // When grounding with live web search, use google_search quota scope cleanly.
  const runModel = wantSearch ? 'gemini-helium' : route.model;
  const quotaScope = wantSearch ? 'google_search' : runModel === 'gemini-helium' ? 'helium_daily' : 'standard';

  try {
    const result = await geminiService.execute({
      operation: wantSearch ? 'central_assistant_search' : `central_assistant_${route.tier}`,
      module: 'ASSISTANT',
      model: runModel,
      quotaScope,
      cacheKeyParts: [
        trimmed.slice(0, 400).toLowerCase(),
        String(orgScopeLabel).slice(0, 80),
        String(activeModule).slice(0, 32),
        mode,
        contextDigest,
        wantSearch,
      ],
      cacheTtlMs: wantSearch ? CACHE_TTL.assistantSearchMs : CACHE_TTL.assistantStandardMs,
      timeoutMs: wantSearch ? 35_000 : 20_000,
      maxRetries: runModel === 'gemini-helium' ? 0 : 1,
      task: async (ai) => {
        const interaction = await ai.interactions.create({
          model: runModel,
          input: promptText,
          system_instruction: `${route.systemInstruction} Respond directly in clear, concise Markdown (do NOT wrap in JSON).`,
          ...(runModel === 'gemini-helium'
            ? { generation_config: { thinking_level: route.thinkingLevel } }
            : {}),
          ...(wantSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
          store: false,
        });

        const reply = interaction.output_text?.trim();
        if (!reply) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.serviceUnavailable,
            status: 502,
            code: 'UPSTREAM_ERROR',
            retryable: true,
            quotaScope,
            upstreamMessage: 'Assistant returned an empty reply.',
          });
        }

        const groundedRefs: Array<{ label: string; url: string; date?: string; module?: string }> = [];
        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url) {
                    const safeUrl = sanitizeServerHttpUrl(ann.url);
                    if (safeUrl && !groundedRefs.some((r) => r.url === safeUrl)) {
                      groundedRefs.push({
                        label: ann.title || safeUrl,
                        url: safeUrl,
                        module: 'regulus',
                      });
                    }
                  }
                }
              }
            }
          }
        }

        const suggestedModule = detectSuggestedModule(reply, String(activeModule || 'overview'));
        const hasRecords = !/no (real |live )?workspace records/i.test(compactContext);
        return {
          reply: reply.slice(0, 3500),
          explanation: route.routingNote
            ? `${route.label}. ${route.routingNote}`
            : `Routed as "${route.tier}" (${route.label}) using ${hasRecords ? 'live scoped workspace context' : 'general regulatory principles'}.`,
          supportingEvidence: hasRecords ? [compactContext.slice(0, 240)] : ['No live workspace records loaded yet.'],
          sourceReferences: groundedRefs.slice(0, 8),
          confidence: hasRecords ? ('medium' as const) : ('medium' as const),
          uncertaintyNote:
            'AI-assisted guidance based on supplied workspace context. Confirm critical obligations with human reviewers and official portals.',
          suggestedModule,
          suggestedWorkflow:
            suggestedModule !== 'overview'
              ? [`Open ${suggestedModule.toUpperCase()} to inspect supporting records and approvals.`]
              : [],
          humanVerificationStatus: 'pending_human_review' as const,
          model: runModel,
          routingTier: route.tier,
          totalTokens: interaction.usage?.total_tokens ?? null,
          estimatedInputTokens,
        };
      },
    });

    const totalMs = Date.now() - startMs;
    res.json({
      ...result.data,
      retrievedAt: result.retrievedAt,
      cached: result.cached,
      cacheAgeSeconds: result.cacheAgeSeconds,
      ttftMs: totalMs,
      totalMs,
    });
  } catch (err) {
    // Graceful automatic fallback to gemini-3.5-flash-lite if gemini-helium daily cap tripped on non-search query.
    if (
      !wantSearch &&
      runModel === 'gemini-helium' &&
      err instanceof GeminiServiceError &&
      err.status === 429
    ) {
      try {
        const fallbackResult = await geminiService.execute({
          operation: `central_assistant_fallback_${route.tier}`,
          module: 'ASSISTANT',
          model: 'gemini-3.5-flash-lite',
          quotaScope: 'standard',
          cacheKeyParts: [
            trimmed.slice(0, 400).toLowerCase(),
            String(orgScopeLabel).slice(0, 80),
            String(activeModule).slice(0, 32),
            mode,
            contextDigest,
            false,
          ],
          cacheTtlMs: CACHE_TTL.assistantStandardMs,
          timeoutMs: 20_000,
          task: async (ai) => {
            const interaction = await ai.interactions.create({
              model: 'gemini-3.5-flash-lite',
              input: promptText,
              system_instruction: `${route.systemInstruction} Respond directly in clear, concise Markdown.`,
              store: false,
            });
            const reply = interaction.output_text?.trim() || '';
            if (!reply) {
              throw new GeminiServiceError({
                message: USER_MESSAGES.serviceUnavailable,
                status: 502,
                code: 'UPSTREAM_ERROR',
                retryable: true,
                upstreamMessage: 'Fallback returned empty reply.',
              });
            }
            const suggestedModule = detectSuggestedModule(reply, String(activeModule || 'overview'));
            return {
              reply: reply.slice(0, 3500),
              explanation: 'Automatically routed to fast model (gemini-3.5-flash-lite) because advanced model quota is temporarily paused.',
              supportingEvidence: ['Scoped workspace context provided.'],
              sourceReferences: [],
              confidence: 'medium' as const,
              uncertaintyNote:
                'AI-assisted guidance based on supplied workspace context. Confirm critical obligations with human reviewers.',
              suggestedModule,
              suggestedWorkflow: [],
              humanVerificationStatus: 'pending_human_review' as const,
              model: 'gemini-3.5-flash-lite',
              routingTier: route.tier,
              totalTokens: interaction.usage?.total_tokens ?? null,
              estimatedInputTokens,
            };
          },
        });
        const totalMs = Date.now() - startMs;
        res.json({
          ...fallbackResult.data,
          retrievedAt: fallbackResult.retrievedAt,
          cached: fallbackResult.cached,
          cacheAgeSeconds: fallbackResult.cacheAgeSeconds,
          ttftMs: totalMs,
          totalMs,
        });
        return;
      } catch (fbErr) {
        sendGeminiError(res, fbErr, 'Central AI Assistant');
        return;
      }
    }
    sendGeminiError(res, err, 'Central AI Assistant');
  }
});

// Progressive SSE Streaming Central AI Assistant endpoint
app.post('/api/assistant/stream', async (req, res) => {
  const startMs = Date.now();
  const {
    question = '',
    activeModule = 'overview',
    orgScopeLabel = 'All Workspaces',
    workspaceContext = '',
    history = [],
    useWebSearch = false,
    detailMode = 'concise',
  } = req.body ?? {};

  const trimmed = String(question || '').trim();
  if (trimmed.length < 2) {
    res.status(400).json({ error: 'Please enter a compliance question for the Central AI Assistant.' });
    return;
  }

  // Configure Server-Sent Events headers (flush immediately for instant acknowledgement)
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) clientClosed = true;
  });

  const sendEvent = (event: string, data: unknown) => {
    if (clientClosed || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const wantSearch = Boolean(useWebSearch);
  const mode: 'concise' | 'detailed' = detailMode === 'detailed' ? 'detailed' : 'concise';
  const route = routeAssistantQuery({
    question: trimmed,
    activeModule: String(activeModule),
    useWebSearch: wantSearch,
    detailMode: mode,
    heliumCircuitOpen: geminiService.isScopeOpen('helium_daily'),
    workspaceContext: String(workspaceContext || ''),
  });

  const compactContext = compactWorkspaceContext(String(workspaceContext || ''), route.maxWorkspaceChars);
  const compactHist = compactConversationHistory(history, route.maxHistoryTurns, route.maxHistoryCharsPerTurn);
  const promptText = [
    `Module: ${String(activeModule).slice(0, 32)} | Scope: ${String(orgScopeLabel).slice(0, 80)}`,
    `Workspace: ${compactContext}`,
    compactHist ? `Recent:\n${compactHist}` : '',
    `Question: ${trimmed.slice(0, 1200)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const estimatedInputTokens = estimateTokens(route.systemInstruction) + estimateTokens(promptText);
  const contextDigest = digestString(`${workspaceContext}\0${compactHist}`);
  const cacheParts = [
    trimmed.slice(0, 400).toLowerCase(),
    String(orgScopeLabel).slice(0, 80),
    String(activeModule).slice(0, 32),
    mode,
    contextDigest,
    wantSearch,
  ];
  const cacheOp = wantSearch ? 'central_assistant_stream_search' : 'central_assistant_stream';

  let activeModel = wantSearch ? 'gemini-helium' : route.model;
  let activeScope: 'standard' | 'helium_daily' | 'google_search' = wantSearch
    ? 'google_search'
    : activeModel === 'gemini-helium'
      ? 'helium_daily'
      : 'standard';

  // Instant cache check (auto-invalidates whenever workspaceContext digest changes!)
  interface CachedStreamPayload {
    reply: string;
    model: string;
    routingTier: string;
    label: string;
    totalTokens: number | null;
    suggestedModule: string;
    explanation: string;
    supportingEvidence: string[];
    sourceReferences: Array<{ label: string; url: string; date?: string; module?: string }>;
  }
  const cacheHit = geminiService.readCachedValue<CachedStreamPayload>(cacheOp, activeModel, cacheParts)
    ?? (activeModel !== 'gemini-3.5-flash-lite'
      ? geminiService.readCachedValue<CachedStreamPayload>(cacheOp, 'gemini-3.5-flash-lite', cacheParts)
      : null);

  if (cacheHit) {
    geminiService.recordStreamResult({
      module: 'ASSISTANT',
      operation: cacheOp,
      model: cacheHit.value.model,
      quotaScope: activeScope,
      outcome: 'cache_hit',
      status: 200,
      durationMs: Date.now() - startMs,
    });
    sendEvent('ack', {
      status: 'cached',
      model: cacheHit.value.model,
      routingTier: cacheHit.value.routingTier,
      label: `${cacheHit.value.label} · Instant cache hit`,
      estimatedInputTokens,
      cached: true,
    });
    sendEvent('delta', { text: cacheHit.value.reply });
    const totalMs = Date.now() - startMs;
    sendEvent('done', {
      reply: cacheHit.value.reply,
      explanation: `${cacheHit.value.explanation} (Served from cache; age ${cacheHit.cacheAgeSeconds}s.)`,
      supportingEvidence: cacheHit.value.supportingEvidence,
      sourceReferences: cacheHit.value.sourceReferences,
      confidence: 'medium',
      uncertaintyNote:
        'Cached response matching your exact current workspace context. Verify time-sensitive obligations on official portals.',
      suggestedModule: cacheHit.value.suggestedModule,
      suggestedWorkflow:
        cacheHit.value.suggestedModule !== 'overview'
          ? [`Open ${cacheHit.value.suggestedModule.toUpperCase()} to review supporting records.`]
          : [],
      humanVerificationStatus: 'pending_human_review',
      retrievedAt: cacheHit.retrievedAt,
      model: cacheHit.value.model,
      routingTier: cacheHit.value.routingTier,
      cached: true,
      cacheAgeSeconds: cacheHit.cacheAgeSeconds,
      ttftMs: totalMs,
      totalMs,
      totalTokens: cacheHit.value.totalTokens,
      estimatedInputTokens,
    });
    res.end();
    return;
  }

  // Immediate acknowledgement (<10ms) so the UI feels instant while Gemini initializes
  sendEvent('ack', {
    status: 'streaming',
    model: activeModel,
    routingTier: route.tier,
    label: route.label,
    routingNote: route.routingNote ?? null,
    estimatedInputTokens,
    cached: false,
  });

  // Circuit-breaker check before touching upstream API
  if (geminiService.isScopeOpen(activeScope)) {
    if (!wantSearch && activeScope === 'helium_daily' && !geminiService.isScopeOpen('standard')) {
      activeModel = 'gemini-3.5-flash-lite';
      activeScope = 'standard';
      sendEvent('ack', {
        status: 'streaming',
        model: activeModel,
        routingTier: route.tier,
        label: 'Fast model (advanced model quota paused)',
        routingNote: 'Switched to gemini-3.5-flash-lite while gemini-helium quota resets.',
        estimatedInputTokens,
        cached: false,
      });
    } else {
      const retrySec = geminiService.recordStreamResult({
        module: 'ASSISTANT',
        operation: cacheOp,
        model: activeModel,
        quotaScope: activeScope,
        outcome: 'circuit_open',
        status: 429,
        durationMs: Date.now() - startMs,
      });
      sendEvent('error', {
        error: USER_MESSAGES.quotaExceeded,
        code: 'GEMINI_QUOTA_EXCEEDED',
        status: 429,
        retryable: true,
        retryAfterSeconds: retrySec,
        quotaScope: activeScope,
      });
      res.end();
      return;
    }
  }

  const ai = geminiService.getPublicClient('default');
  if (!ai) {
    sendEvent('error', {
      error: USER_MESSAGES.notConfigured,
      code: 'GEMINI_NOT_CONFIGURED',
      status: 503,
      retryable: false,
    });
    res.end();
    return;
  }

  const releaseSlot = await geminiService.acquireStreamSlot();
  let fullReply = '';
  let ttftMs: number | null = null;
  let totalTokens: number | null = null;
  const groundedRefs: Array<{ label: string; url: string; date?: string; module?: string }> = [];

  try {
    const runStreamOnce = async (modelId: 'gemini-3.5-flash-lite' | 'gemini-helium') => {
      const stream = await ai.interactions.create({
        model: modelId,
        input: promptText,
        system_instruction: `${route.systemInstruction} Respond directly in clear, concise Markdown (do NOT wrap in JSON).`,
        ...(modelId === 'gemini-helium'
          ? { generation_config: { thinking_level: route.thinkingLevel } }
          : {}),
        ...(wantSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
        stream: true,
        store: false,
      });

      const timeoutMs = wantSearch ? 35_000 : 22_000;
      const deadline = Date.now() + timeoutMs;

      for await (const event of stream) {
        if (clientClosed) break;
        if (Date.now() > deadline && !fullReply) {
          throw new GeminiServiceError({
            message: USER_MESSAGES.networkFailure,
            status: 504,
            code: 'GEMINI_TIMEOUT',
            retryable: true,
            upstreamMessage: `Stream timed out waiting for first token (${timeoutMs}ms).`,
          });
        }

        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          if (ttftMs === null) ttftMs = Date.now() - startMs;
          fullReply += event.delta.text;
          sendEvent('delta', { text: event.delta.text, ttftMs });
        } else if (event.event_type === 'interaction.completed') {
          totalTokens = event.interaction?.usage?.total_tokens ?? null;
          for (const step of event.interaction?.steps ?? []) {
            if (step.type === 'model_output') {
              for (const block of step.content ?? []) {
                if (block.type === 'text') {
                  for (const ann of block.annotations ?? []) {
                    if (ann.type === 'url_citation' && ann.url) {
                      const safeUrl = sanitizeServerHttpUrl(ann.url);
                      if (safeUrl && !groundedRefs.some((r) => r.url === safeUrl)) {
                        groundedRefs.push({
                          label: ann.title || safeUrl,
                          url: safeUrl,
                          module: 'regulus',
                        });
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    };

    try {
      await runStreamOnce(activeModel);
    } catch (primaryErr) {
      const info = extractUpstreamErrorInfo(primaryErr, 'Streaming failed.');
      // If gemini-helium hits daily 429 before emitting any text, fall back cleanly to gemini-3.5-flash-lite
      if (
        !wantSearch &&
        !fullReply &&
        !clientClosed &&
        activeModel === 'gemini-helium' &&
        (info.isHardQuota || info.isRateLimit)
      ) {
        geminiService.recordStreamResult({
          module: 'ASSISTANT',
          operation: cacheOp,
          model: 'gemini-helium',
          quotaScope: 'helium_daily',
          outcome: 'quota_429',
          status: 429,
          durationMs: Date.now() - startMs,
          errorMessage: info.message,
          isHardQuota: info.isHardQuota,
          retryAfterMs: info.retryAfterMs,
        });
        activeModel = 'gemini-3.5-flash-lite';
        activeScope = 'standard';
        sendEvent('ack', {
          status: 'streaming',
          model: activeModel,
          routingTier: route.tier,
          label: 'Fast model (advanced model quota paused)',
          routingNote: 'Switched automatically to gemini-3.5-flash-lite.',
          estimatedInputTokens,
          cached: false,
        });
        await runStreamOnce('gemini-3.5-flash-lite');
      } else {
        throw primaryErr;
      }
    }

    if (clientClosed) {
      releaseSlot();
      return;
    }

    const totalMs = Date.now() - startMs;
    const retrievedAt = new Date().toISOString();
    const trimmedReply = fullReply.trim();
    if (!trimmedReply) {
      throw new GeminiServiceError({
        message: USER_MESSAGES.serviceUnavailable,
        status: 502,
        code: 'UPSTREAM_ERROR',
        retryable: true,
        upstreamMessage: 'Stream completed with empty output.',
      });
    }

    const suggestedModule = detectSuggestedModule(trimmedReply, String(activeModule || 'overview'));
    const hasRecords = !/no (real |live )?workspace records/i.test(compactContext);
    const explanation = route.routingNote
      ? `${route.label}. ${route.routingNote}`
      : `Streamed via ${route.label} (${activeModel}) using ${hasRecords ? 'live scoped workspace context' : 'general regulatory principles'}.`;
    const supportingEvidence = hasRecords
      ? [compactContext.slice(0, 240)]
      : ['No live workspace records loaded yet.'];

    geminiService.recordStreamResult({
      module: 'ASSISTANT',
      operation: cacheOp,
      model: activeModel,
      quotaScope: activeScope,
      outcome: 'success',
      status: 200,
      durationMs: totalMs,
    });

    geminiService.writeCachedValue<CachedStreamPayload>(
      cacheOp,
      activeModel,
      cacheParts,
      {
        reply: trimmedReply.slice(0, 3500),
        model: activeModel,
        routingTier: route.tier,
        label: route.label,
        totalTokens,
        suggestedModule,
        explanation,
        supportingEvidence,
        sourceReferences: groundedRefs.slice(0, 8),
      },
      wantSearch ? CACHE_TTL.assistantSearchMs : CACHE_TTL.assistantStandardMs,
      retrievedAt
    );

    console.info(
      `[GeminiService] STREAM_OK op=${cacheOp} model=${activeModel} tier=${route.tier} ttftMs=${ttftMs ?? totalMs} totalMs=${totalMs} estInTok=${estimatedInputTokens} totalTok=${totalTokens ?? 'n/a'}`
    );

    sendEvent('done', {
      reply: trimmedReply.slice(0, 3500),
      explanation,
      supportingEvidence,
      sourceReferences: groundedRefs.slice(0, 8),
      confidence: 'medium',
      uncertaintyNote:
        'AI-assisted guidance based on supplied workspace context. Confirm critical obligations with human reviewers and official portals.',
      suggestedModule,
      suggestedWorkflow:
        suggestedModule !== 'overview'
          ? [`Open ${suggestedModule.toUpperCase()} to inspect supporting records and approvals.`]
          : [],
      humanVerificationStatus: 'pending_human_review',
      retrievedAt,
      model: activeModel,
      routingTier: route.tier,
      cached: false,
      cacheAgeSeconds: 0,
      ttftMs: ttftMs ?? totalMs,
      totalMs,
      totalTokens,
      estimatedInputTokens,
    });
  } catch (err) {
    const info = extractUpstreamErrorInfo(err, 'Streaming failed upstream.');
    const durationMs = Date.now() - startMs;

    if (info.isHardQuota || info.isRateLimit) {
      const retrySec = geminiService.recordStreamResult({
        module: 'ASSISTANT',
        operation: cacheOp,
        model: activeModel,
        quotaScope: activeScope,
        outcome: 'quota_429',
        status: 429,
        durationMs,
        errorMessage: info.message,
        isHardQuota: info.isHardQuota,
        retryAfterMs: info.retryAfterMs,
      });
      sendEvent('error', {
        error: USER_MESSAGES.quotaExceeded,
        code: 'GEMINI_QUOTA_EXCEEDED',
        status: 429,
        retryable: true,
        retryAfterSeconds: retrySec,
        quotaScope: activeScope,
      });
    } else if (err instanceof GeminiServiceError && err.code === 'GEMINI_TIMEOUT') {
      geminiService.recordStreamResult({
        module: 'ASSISTANT',
        operation: cacheOp,
        model: activeModel,
        quotaScope: activeScope,
        outcome: 'timeout',
        status: 504,
        durationMs,
      });
      sendEvent('error', {
        error: USER_MESSAGES.networkFailure,
        code: 'GEMINI_TIMEOUT',
        status: 504,
        retryable: true,
      });
    } else if (info.isNetwork) {
      geminiService.recordStreamResult({
        module: 'ASSISTANT',
        operation: cacheOp,
        model: activeModel,
        quotaScope: activeScope,
        outcome: 'error',
        status: 503,
        durationMs,
      });
      sendEvent('error', {
        error: USER_MESSAGES.networkFailure,
        code: 'GEMINI_NETWORK_ERROR',
        status: 503,
        retryable: true,
      });
    } else {
      geminiService.recordStreamResult({
        module: 'ASSISTANT',
        operation: cacheOp,
        model: activeModel,
        quotaScope: activeScope,
        outcome: 'error',
        status: 502,
        durationMs,
      });
      sendEvent('error', {
        error: USER_MESSAGES.serviceUnavailable,
        code: 'UPSTREAM_ERROR',
        status: 502,
        retryable: false,
      });
    }
  } finally {
    releaseSlot();
    if (!res.writableEnded) res.end();
  }
});

// AEGIS ONE Unified Multi-Agent Orchestration endpoint
app.post('/api/aegis-one/orchestrate', async (req, res) => {
  const body = req.body ?? {};
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (question.length < 2) {
    res.status(400).json({ error: 'Please enter a regulatory or compliance query for AEGIS ONE.' });
    return;
  }
  if (question.length > 2000) {
    res.status(413).json({ error: 'Query exceeds the 2,000-character limit.' });
    return;
  }

  try {
    const result = await runAegisOneOrchestration(geminiService, {
      question,
      activeModule: String(body.activeModule || 'overview'),
      orgScopeLabel: String(body.orgScopeLabel || 'All Workspaces'),
      userRole: body.userRole,
      isPlatformAdmin: Boolean(body.isPlatformAdmin),
      workspaceContext: String(body.workspaceContext || '').slice(0, 12_000),
      verifiedContextUrls: Array.isArray(body.verifiedContextUrls) ? body.verifiedContextUrls.slice(0, 40) : [],
      retrievedRecords: Array.isArray(body.retrievedRecords) ? body.retrievedRecords.slice(0, 12) : [],
      authorizedModules: Array.isArray(body.authorizedModules) ? body.authorizedModules.slice(0, 20) : [],
      restrictedModules: Array.isArray(body.restrictedModules) ? body.restrictedModules.slice(0, 20) : [],
      history: Array.isArray(body.history) ? body.history.slice(-8) : [],
      useWebSearch: Boolean(body.useWebSearch),
      detailMode: body.detailMode === 'detailed' ? 'detailed' : 'concise',
      multiAgent: body.multiAgent !== false,
    });
    res.json(result);
  } catch (err) {
    sendGeminiError(res, err, 'AEGIS ONE Orchestrator');
  }
});

async function startServer() {
  const httpServer = http.createServer(app);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Attach Vite 8's WebSocket server to the shared Express HTTP server
        // so WS upgrades happen on PORT (3000) instead of unreachable port 24678.
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // When bundled as dist/server.js, __dirname is already the dist directory.
    const distPath = isRunningFromDist ? __dirname : path.resolve(__dirname, 'dist');
    const setNoStoreHtml = (res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };
    app.use(
      express.static(distPath, {
        index: false,
        maxAge: '1y',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            setNoStoreHtml(res);
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found' });
        return;
      }
      setNoStoreHtml(res);
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `AEGIS OneVoice server listening on http://localhost:${PORT} (${isProduction ? 'production' : 'development'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
