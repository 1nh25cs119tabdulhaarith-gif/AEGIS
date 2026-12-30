import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { GoogleGenAI } from '@google/genai';
import {
  GeminiServiceError,
  GeminiServiceManager,
  USER_MESSAGES,
  extractUpstreamErrorInfo,
} from '../server/geminiService.ts';

const FAKE_CLIENT = {} as GoogleGenAI;

function makeService(overrides: Record<string, unknown> = {}) {
  let clock = 1_700_000_000_000;
  const sleeps: number[] = [];
  const service = new GeminiServiceManager({
    maxConcurrent: 2,
    minRequestIntervalMs: 0,
    baseBackoffMs: 100,
    maxBackoffMs: 5_000,
    rateLimitCooldownMs: 30_000,
    hardQuotaCooldownMs: 60_000,
    defaultMaxRetries: 2,
    defaultTimeoutMs: 1_000,
    getClient: () => FAKE_CLIENT,
    isConfigured: () => true,
    now: () => clock,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      clock += ms;
    },
    random: () => 0.5,
    ...overrides,
  });
  return {
    service,
    sleeps,
    advanceTime: (ms: number) => {
      clock += ms;
    },
  };
}

describe('GeminiServiceManager', () => {
  it('retries transient rate limits with exponential backoff + jitter and honors Retry-After', async () => {
    const { service, sleeps } = makeService();
    let calls = 0;
    const res = await service.execute({
      operation: 'regulus_research',
      module: 'REGULUS',
      model: 'gemini-helium',
      quotaScope: 'google_search',
      task: async () => {
        calls += 1;
        if (calls === 1) {
          throw {
            data$: {
              httpMeta: {
                response: {
                  status: 429,
                  headers: { 'retry-after': '2' },
                },
              },
              error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Rate limit exceeded' },
            },
          };
        }
        if (calls === 2) {
          throw { status: 429, message: 'Too many requests, slow down' };
        }
        return { ok: true };
      },
    });

    assert.equal(res.data.ok, true);
    assert.equal(res.attempts, 3);
    assert.equal(calls, 3);
    assert.equal(sleeps[0], 2000); // Honored Retry-After: 2
    assert.ok(sleeps[1] >= 200 && sleeps[1] <= 300); // Exponential backoff (100 * 2^1 + jitter)
  });

  it('stops retrying immediately on hard billing/grounding quota exhaustion and requires safe manual probe (no fake 5-min reset)', async () => {
    const { service, sleeps, advanceTime } = makeService();
    let calls = 0;

    await assert.rejects(
      () =>
        service.execute({
          operation: 'regulus_monitor',
          module: 'REGULUS',
          model: 'gemini-3.5-flash-lite',
          quotaScope: 'google_search',
          task: async () => {
            calls += 1;
            throw {
              data$: {
                httpMeta: { response: { status: 429 } },
                error: {
                  code: 429,
                  status: 'RESOURCE_EXHAUSTED',
                  message: 'You exceeded your current quota, please check your plan and billing details.',
                },
              },
            };
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiServiceError);
        assert.equal(err.status, 429);
        assert.equal(err.code, 'GEMINI_QUOTA_EXCEEDED');
        assert.equal(err.message, USER_MESSAGES.regulusQuotaExceeded);
        assert.equal(err.failureReason, 'search_grounding_quota');
        assert.equal(err.requiresManualProbe, true);
        assert.equal(err.nextEligibleRetryAt, null);
        assert.equal(err.retryAfterSeconds, null);
        return true;
      }
    );

    // Zero retries on hard quota exhaustion
    assert.equal(calls, 1);
    assert.equal(sleeps.length, 0);

    // Even after 10 minutes pass, hard-locked grounding circuit MUST NOT auto-retry!
    advanceTime(10 * 60_000);
    await assert.rejects(
      () =>
        service.execute({
          operation: 'regulus_monitor',
          module: 'REGULUS',
          model: 'gemini-3.5-flash-lite',
          quotaScope: 'google_search',
          task: async () => {
            calls += 1;
            return { ok: true };
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiServiceError);
        assert.equal(err.status, 429);
        assert.equal(err.requiresManualProbe, true);
        return true;
      }
    );
    assert.equal(calls, 1);
    assert.equal(service.getStatus().totals.circuitBlocked, 1);

    // Explicit safe manual probe restores circuit when upstream succeeds.
    const probeRes = await service.execute({
      operation: 'regulus_quota_probe',
      module: 'REGULUS',
      model: 'gemini-3.5-flash-lite',
      quotaScope: 'google_search',
      allowManualProbe: true,
      task: async () => {
        calls += 1;
        return { restored: true };
      },
    });
    assert.equal(probeRes.data.restored, true);
    assert.equal(calls, 2);
    assert.equal(service.getStatus().circuits.google_search.state, 'closed');
  });

  it('isolates google_search hard lock from standard Gemini calls and recovers temporary 429 after cooldown', async () => {
    const { service, advanceTime } = makeService();

    // Trip google_search hard circuit
    await assert.rejects(() =>
      service.execute({
        operation: 'regulus_monitor',
        module: 'REGULUS',
        model: 'gemini-3.5-flash-lite',
        quotaScope: 'google_search',
        task: async () => {
          throw { status: 429, message: 'You exceeded your current quota.' };
        },
      })
    );

    assert.equal(service.getStatus().circuits.google_search.state, 'open');
    assert.equal(service.getStatus().circuits.google_search.hardPaused, true);
    assert.equal(service.getStatus().circuits.standard.state, 'closed');

    // Standard module call succeeds unaffected
    const standardRes = await service.execute({
      operation: 'lexicon_conversation',
      module: 'LEXICON',
      model: 'gemini-3.5-flash-lite',
      quotaScope: 'standard',
      task: async () => ({ reply: 'GST stands for Goods and Services Tax.' }),
    });
    assert.equal(standardRes.data.reply, 'GST stands for Goods and Services Tax.');

    // Temporary rate limit on standard recovers automatically after cooldown expires
    await assert.rejects(() =>
      service.execute({
        operation: 'veritas_extract',
        module: 'VERITAS',
        model: 'gemini-3.5-flash-lite',
        quotaScope: 'standard',
        maxRetries: 0,
        task: async () => {
          throw { status: 429, message: 'Too many requests right now' };
        },
      })
    );
    assert.equal(service.getStatus().circuits.standard.failureReason, 'temporary_rate_limit');
    assert.ok(service.getStatus().circuits.standard.nextEligibleRetryAt !== null);

    advanceTime(31_000);
    const recovered = await service.execute({
      operation: 'veritas_extract',
      module: 'VERITAS',
      model: 'gemini-3.5-flash-lite',
      quotaScope: 'standard',
      task: async () => ({ ok: true }),
    });
    assert.equal(recovered.data.ok, true);
    assert.equal(service.getStatus().circuits.standard.state, 'closed');
  });

  it('deduplicates identical concurrent in-flight requests and caches completed responses', async () => {
    const { service, advanceTime } = makeService();
    let calls = 0;

    const makeCall = () =>
      service.execute({
        operation: 'veritas_extract',
        module: 'VERITAS',
        model: 'gemini-helium',
        quotaScope: 'standard',
        cacheKeyParts: ['sha256-doc-123'],
        cacheTtlMs: 60_000,
        task: async () => {
          calls += 1;
          await new Promise((r) => setTimeout(r, 25));
          return { entityName: 'Acme Corp' };
        },
      });

    const results = await Promise.all([makeCall(), makeCall(), makeCall(), makeCall()]);
    assert.equal(calls, 1);
    assert.equal(results.every((r) => r.data.entityName === 'Acme Corp'), true);
    assert.equal(results.filter((r) => r.deduplicated).length, 3);

    // Subsequent call within TTL returns cached hit with explicit cached flag & age
    advanceTime(12_000);
    const cachedHit = await makeCall();
    assert.equal(calls, 1);
    assert.equal(cachedHit.cached, true);
    assert.equal(cachedHit.cacheAgeSeconds, 12);
    assert.equal(cachedHit.retrievedAt, results[0].retrievedAt);
  });

  it('enforces maxConcurrent ceiling across parallel distinct requests', async () => {
    const { service } = makeService({ maxConcurrent: 2 });
    let inFlight = 0;
    let maxSeen = 0;

    await Promise.all(
      [1, 2, 3, 4, 5].map((id) =>
        service.execute({
          operation: 'scribe_draft',
          module: 'SCRIBE',
          model: 'gemini-helium',
          quotaScope: 'standard',
          cacheKeyParts: [`draft-${id}`],
          task: async () => {
            inFlight += 1;
            maxSeen = Math.max(maxSeen, inFlight);
            await new Promise((r) => setTimeout(r, 20));
            inFlight -= 1;
            return { id };
          },
        })
      )
    );

    assert.equal(maxSeen, 2);
  });

  it('maps HTTP 500, network failures, and timeouts to user-friendly messages without leaking raw objects', async () => {
    const { service } = makeService({ defaultMaxRetries: 0, defaultTimeoutMs: 40 });

    await assert.rejects(
      () =>
        service.execute({
          operation: 'atlas_compare',
          module: 'ATLAS',
          model: 'gemini-helium',
          quotaScope: 'google_search',
          task: async () => {
            throw { status: 500, message: 'Internal server trace dump' };
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiServiceError);
        assert.equal(err.message, USER_MESSAGES.serviceUnavailable);
        return true;
      }
    );

    await assert.rejects(
      () =>
        service.execute({
          operation: 'genesis_extract',
          module: 'GENESIS',
          model: 'gemini-helium',
          quotaScope: 'standard',
          task: async () => {
            throw new Error('fetch failed: ECONNRESET');
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiServiceError);
        assert.equal(err.message, USER_MESSAGES.networkFailure);
        return true;
      }
    );

    await assert.rejects(
      () =>
        service.execute({
          operation: 'veritas_extract',
          module: 'VERITAS',
          model: 'gemini-helium',
          quotaScope: 'standard',
          timeoutMs: 30,
          task: async () => new Promise((r) => setTimeout(() => r('late'), 200)),
        }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiServiceError);
        assert.equal(err.code, 'GEMINI_TIMEOUT');
        assert.equal(err.message, USER_MESSAGES.networkFailure);
        return true;
      }
    );

    // Ensure extractUpstreamErrorInfo handles SDK data$.httpMeta safely
    const parsed = extractUpstreamErrorInfo(
      {
        data$: {
          httpMeta: { response: { status: 429, headers: new Headers({ 'Retry-After': '15' }) } },
          error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota.' },
        },
      },
      'fallback'
    );
    assert.equal(parsed.status, 429);
    assert.equal(parsed.isHardQuota, true);
    assert.equal(parsed.retryAfterMs, 15_000);
  });

  it('retries transient HTTP 502 Bad Gateway errors and classifies exhausted 502 as retryable UPSTREAM_ERROR', async () => {
    const { service, sleeps } = makeService({ defaultMaxRetries: 2, baseBackoffMs: 50 });
    let calls = 0;

    const recovered = await service.execute({
      operation: 'aegis_one_orchestrate',
      module: 'AEGIS_ONE',
      model: 'gemini-3.5-flash-lite',
      quotaScope: 'standard',
      task: async () => {
        calls += 1;
        if (calls === 1) throw { status: 502, message: 'Bad Gateway' };
        return { ok: true };
      },
    });
    assert.equal(recovered.data.ok, true);
    assert.equal(calls, 2);
    assert.equal(sleeps.length, 1);

    // Exhausted 502 returned as clean retryable 502 GeminiServiceError
    let failCalls = 0;
    await assert.rejects(
      () =>
        service.execute({
          operation: 'veritas_extract',
          module: 'VERITAS',
          model: 'gemini-3.5-flash-lite',
          quotaScope: 'standard',
          maxRetries: 1,
          task: async () => {
            failCalls += 1;
            throw new Error('502 Bad Gateway from upstream proxy');
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof GeminiServiceError);
        assert.equal(err.status, 502);
        assert.equal(err.code, 'UPSTREAM_ERROR');
        assert.equal(err.retryable, true);
        assert.equal(err.message, USER_MESSAGES.serviceUnavailable);
        return true;
      }
    );
    assert.equal(failCalls, 2);
  });
});
