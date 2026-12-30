import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { GoogleGenAI } from '@google/genai';
import { GeminiServiceManager, USER_MESSAGES } from '../server/geminiService.ts';
import {
  RegulusMonitorPipeline,
  parseRssItems,
  type OfficialSourceDefinition,
} from '../server/regulusMonitor.ts';

const TEST_SOURCE: OfficialSourceDefinition = {
  id: 'rbi_press',
  authority: 'Reserve Bank of India (RBI)',
  label: 'RBI Press Releases',
  url: 'https://www.rbi.org.in/pressreleases_rss.xml',
  allowedHost: 'www.rbi.org.in',
  defaultJurisdiction: 'India - Central',
  defaultState: 'Central',
  defaultIndustries: ['Banking', 'Financial Services'],
};

function makeRssXml(items: Array<{ title: string; link: string; desc: string; pubDate: string }>): string {
  const body = items
    .map(
      (i) =>
        `<item><title><![CDATA[${i.title}]]></title><link>${i.link}</link><description><![CDATA[${i.desc}]]></description><pubDate>${i.pubDate}</pubDate></item>`
    )
    .join('');
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>RBI</title>${body}</channel></rss>`;
}

function makeFakeAi(handler: () => Promise<string>): GoogleGenAI {
  return {
    interactions: {
      create: async () => ({ output_text: await handler() }),
    },
  } as unknown as GoogleGenAI;
}

describe('RegulusMonitorPipeline — 6 Required Quota & Deduplication Simulations', () => {
  it('Simulation 1 & 3: retries nothing on hard quota, caches repeated monitor requests, and skips unchanged items incrementally', async () => {
    let clock = 1_700_000_000_000;
    let fetchCalls = 0;
    let aiCalls = 0;
    const xml = makeRssXml([
      {
        title: 'RBI Master Direction on KYC Amendment 2026',
        link: 'https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=101',
        desc: 'Revised KYC deadline notice for regulated entities.',
        pubDate: 'Mon, 22 Dec 2026 10:00:00 GMT',
      },
    ]);

    const geminiService = new GeminiServiceManager({
      maxConcurrent: 2,
      minRequestIntervalMs: 0,
      manualProbeMinIntervalMs: 0,
      getClient: () =>
        makeFakeAi(async () => {
          aiCalls += 1;
          return JSON.stringify({
            analyses: [
              {
                id: 0,
                changeType: 'amendment',
                summary: 'Updated KYC requirements for regulated entities.',
                explanation: 'Review customer onboarding documentation.',
                affectedIndustries: ['Banking'],
                confidence: 'high',
              },
            ],
          });
        }),
      isConfigured: () => true,
      now: () => clock,
      sleep: async () => {},
    });

    const pipeline = new RegulusMonitorPipeline({
      geminiService,
      sources: [TEST_SOURCE],
      now: () => clock,
      sourceCacheTtlMs: 60_000,
      fetchImpl: (async () => {
        fetchCalls += 1;
        return new Response(xml, { status: 200, headers: { 'content-type': 'text/xml' } });
      }) as typeof fetch,
    });

    const first = await pipeline.runMonitor({
      country: 'India',
      states: ['Central'],
      industries: ['Banking'],
    });
    assert.equal(first.cached, false);
    assert.equal(fetchCalls, 1);
    assert.equal(aiCalls, 1);
    assert.equal(first.updates[0].aiAnalysisStatus, 'analyzed');

    // Repeated call within TTL -> pure cache hit (0 fetches, 0 AI calls)
    clock += 10_000;
    const second = await pipeline.runMonitor({
      country: 'India',
      states: ['Central'],
      industries: ['Banking'],
    });
    assert.equal(second.cached, true);
    assert.equal(fetchCalls, 1);
    assert.equal(aiCalls, 1);

    // After cache expires, unchanged RSS content -> fetches feed, SKIPS Gemini completely!
    clock += 70_000;
    const third = await pipeline.runMonitor({
      country: 'India',
      states: ['Central'],
      industries: ['Banking'],
    });
    assert.equal(third.cached, false);
    assert.equal(fetchCalls, 2);
    assert.equal(aiCalls, 1); // Zero extra Gemini tokens spent on unchanged content!
    assert.equal(third.skippedUnchangedCount, 1);
    assert.equal(third.updates[0].aiAnalysisStatus, 'skipped_unchanged');
  });

  it('Simulation 2 & 6: hard quota exhaustion preserves official source records, queues work once, separates source vs AI health, and displays exact fallback message', async () => {
    let clock = 1_700_000_000_000;
    let aiCalls = 0;
    const xml = makeRssXml([
      {
        title: 'SEBI Circular on Compliance Reporting Timelines',
        link: 'https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=202',
        desc: 'Clarification regarding quarterly filing timelines.',
        pubDate: 'Tue, 23 Dec 2026 09:00:00 GMT',
      },
    ]);

    const geminiService = new GeminiServiceManager({
      maxConcurrent: 2,
      minRequestIntervalMs: 0,
      manualProbeMinIntervalMs: 0,
      defaultMaxRetries: 2,
      getClient: () =>
        makeFakeAi(async () => {
          aiCalls += 1;
          throw {
            status: 429,
            message: 'You exceeded your current quota, please check your plan and billing details.',
          };
        }),
      isConfigured: () => true,
      now: () => clock,
      sleep: async () => {},
    });

    const pipeline = new RegulusMonitorPipeline({
      geminiService,
      sources: [TEST_SOURCE],
      now: () => clock,
      fetchImpl: (async () => new Response(xml, { status: 200 })) as typeof fetch,
    });

    const run1 = await pipeline.runMonitor({
      country: 'India',
      states: ['Central'],
      industries: ['Banking'],
    });

    // Zero retries on hard quota exhaustion
    assert.equal(aiCalls, 1);
    // Official sources succeeded independently!
    assert.equal(run1.monitorStatus.sourceStatus, 'ok');
    assert.equal(run1.monitorStatus.aiAnalysisStatus, 'quota_paused');
    assert.equal(run1.monitorStatus.status, 'degraded_source_only');
    assert.equal(run1.monitorStatus.hardPaused, true);
    assert.equal(run1.monitorStatus.requiresManualProbe, true);
    assert.equal(run1.monitorStatus.nextEligibleRetryAt, null);
    assert.equal(run1.monitorStatus.lastErrorMessage, USER_MESSAGES.regulusQuotaExceeded);
    assert.equal(run1.updates.length, 1);
    assert.equal(run1.updates[0].aiAnalysisStatus, 'pending_quota');
    assert.equal(run1.queuedForAiCount, 1);
    assert.equal(run1.monitorStatus.queuedJobCount, 1);

    // Force-refresh while hard-paused MUST NOT hit Gemini again or duplicate queue job!
    const run2 = await pipeline.runMonitor({
      country: 'India',
      states: ['Central'],
      industries: ['Banking'],
      forceRefresh: true,
    });
    assert.equal(aiCalls, 1); // Hard circuit stopped duplicate AI request!
    assert.equal(run2.monitorStatus.queuedJobCount, 1); // Deduplicated queue!
    assert.equal(pipeline.getCachedCandidates().length, 1); // Preserved data stays accessible
  });

  it('Simulation 4: concurrent simultaneous monitor requests run exactly ONE job per scope', async () => {
    let fetchCalls = 0;
    let aiCalls = 0;
    const xml = makeRssXml([
      {
        title: 'RBI Liquidity Framework Notification',
        link: 'https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=303',
        desc: 'Liquidity update for commercial banks.',
        pubDate: 'Wed, 24 Dec 2026 08:00:00 GMT',
      },
    ]);

    const geminiService = new GeminiServiceManager({
      maxConcurrent: 2,
      minRequestIntervalMs: 0,
      getClient: () =>
        makeFakeAi(async () => {
          aiCalls += 1;
          await new Promise((r) => setTimeout(r, 20));
          return JSON.stringify({
            analyses: [
              {
                id: 0,
                changeType: 'circular',
                summary: 'Liquidity framework update.',
                explanation: 'Check treasury compliance.',
                affectedIndustries: ['Banking'],
                confidence: 'high',
              },
            ],
          });
        }),
      isConfigured: () => true,
      sleep: async () => {},
    });

    const pipeline = new RegulusMonitorPipeline({
      geminiService,
      sources: [TEST_SOURCE],
      fetchImpl: (async () => {
        fetchCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return new Response(xml, { status: 200 });
      }) as typeof fetch,
    });

    const scope = { country: 'India', states: ['Central'], industries: ['Banking'] };
    const results = await Promise.all([
      pipeline.runMonitor(scope),
      pipeline.runMonitor(scope),
      pipeline.runMonitor(scope),
      pipeline.runMonitor(scope),
    ]);

    assert.equal(fetchCalls, 1);
    assert.equal(aiCalls, 1);
    assert.equal(results.filter((r) => r.deduplicated).length, 3);
  });

  it('Simulation 5: recovers safely after quota restoration and drains deduplicated deferred queue', async () => {
    let quotaExhausted = true;
    const xml = makeRssXml([
      {
        title: 'RBI Digital Lending Directive Update',
        link: 'https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=404',
        desc: 'Digital lending disclosure requirement update.',
        pubDate: 'Thu, 25 Dec 2026 11:00:00 GMT',
      },
    ]);

    const geminiService = new GeminiServiceManager({
      maxConcurrent: 2,
      minRequestIntervalMs: 0,
      manualProbeMinIntervalMs: 0,
      getClient: () =>
        makeFakeAi(async () => {
          if (quotaExhausted) {
            throw { status: 429, message: 'You exceeded your current quota, check your billing details.' };
          }
          return JSON.stringify({
            analyses: [
              {
                id: 0,
                changeType: 'new_regulation',
                summary: 'Updated disclosure requirements for digital lenders.',
                explanation: 'Verify partner LSP disclosures.',
                affectedIndustries: ['FinTech'],
                confidence: 'high',
              },
            ],
          });
        }),
      isConfigured: () => true,
      sleep: async () => {},
    });

    const pipeline = new RegulusMonitorPipeline({
      geminiService,
      sources: [TEST_SOURCE],
      fetchImpl: (async () => new Response(xml, { status: 200 })) as typeof fetch,
    });

    // Step 1: quota exhausted -> item queued safely
    const degraded = await pipeline.runMonitor({
      country: 'India',
      states: ['Central'],
      industries: ['FinTech'],
    });
    assert.equal(degraded.queuedForAiCount, 1);
    assert.equal(degraded.monitorStatus.aiAnalysisStatus, 'quota_paused');

    // Step 2: quota restored upstream -> manual probe drains queue cleanly
    quotaExhausted = false;
    const drained = await pipeline.processDeferredQueue(4, true);
    assert.equal(drained.processed, 1);
    assert.equal(drained.remaining, 0);
    assert.equal(drained.pausedByQuota, false);
    assert.equal(pipeline.getStatusSnapshot().aiAnalysisStatus, 'ok');
    assert.equal(pipeline.getCachedCandidates()[0].aiAnalysisStatus, 'analyzed');
  });

  it('parseRssItems strips HTML tags and rejects unsafe javascript: URLs', () => {
    const malicious = `<rss><channel><item><title><![CDATA[<b>RBI</b> Circular]]></title><link>javascript:alert(1)</link><description><![CDATA[<script>x()</script>Official notice]]></description><pubDate>2026-12-20</pubDate></item></channel></rss>`;
    const parsed = parseRssItems(malicious, TEST_SOURCE, '2026-12-28T00:00:00.000Z', 5);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].title, 'RBI Circular');
    assert.equal(parsed[0].link, TEST_SOURCE.url); // Unsafe link replaced with verified official source URL
    assert.ok(!parsed[0].summary.includes('<script>'));
  });
});
