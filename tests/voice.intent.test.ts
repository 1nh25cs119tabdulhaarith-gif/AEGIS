import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMicError,
  getVoiceTargetLabel,
  isConfirmationReply,
  isDuplicateVoiceSubmission,
  parseVoiceIntent,
  sanitizeTextForSpeech,
  VOICE_QUICK_COMMANDS,
} from '../src/lib/voiceIntent';

describe('Voice intent detection — all 6 required example commands', () => {
  it('routes "Check my compliance status" to PRISM without confirmation', () => {
    const res = parseVoiceIntent('Check my compliance status.');
    assert.equal(res.target, 'prism');
    assert.equal(res.moduleSlug, 'prism');
    assert.equal(res.action, 'check_status');
    assert.equal(res.requiresConfirmation, false);
    assert.equal(res.isCommand, true);
  });

  it('routes "Find upcoming deadlines" to CHRONOS without confirmation', () => {
    const res = parseVoiceIntent('Find upcoming deadlines');
    assert.equal(res.target, 'chronos');
    assert.equal(res.moduleSlug, 'chronos');
    assert.equal(res.action, 'upcoming_deadlines');
    assert.equal(res.requiresConfirmation, false);
  });

  it('routes "Analyse this document" to VERITAS with confirmation gate', () => {
    const res = parseVoiceIntent('Analyse this document');
    assert.equal(res.target, 'veritas');
    assert.equal(res.moduleSlug, 'veritas');
    assert.equal(res.action, 'analyze_document');
    assert.equal(res.requiresConfirmation, true);
  });

  it('routes "Show high-risk compliance issues" to SENTINEL without confirmation', () => {
    const res = parseVoiceIntent('Show high-risk compliance issues');
    assert.equal(res.target, 'sentinel');
    assert.equal(res.moduleSlug, 'sentinel');
    assert.equal(res.action, 'show_high_risks');
    assert.equal(res.requiresConfirmation, false);
  });

  it('routes "Generate a compliance report" to VAULT with confirmation gate', () => {
    const res = parseVoiceIntent('Generate a compliance report');
    assert.equal(res.target, 'vault');
    assert.equal(res.moduleSlug, 'vault');
    assert.equal(res.action, 'generate_report');
    assert.equal(res.requiresConfirmation, true);
  });

  it('routes "Check regulatory changes" to REGULUS with confirmation gate', () => {
    const res = parseVoiceIntent('Check regulatory changes');
    assert.equal(res.target, 'regulus');
    assert.equal(res.moduleSlug, 'regulus');
    assert.equal(res.action, 'check_regulatory_changes');
    assert.equal(res.requiresConfirmation, true);
  });
});

describe('Voice intent detection — all 12 AEGIS modules and core shell actions', () => {
  it('supports direct navigation to every single one of the 12 modules', () => {
    const modules = [
      'regulus',
      'veritas',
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

    for (const slug of modules) {
      const res = parseVoiceIntent(`Open ${slug}`);
      assert.equal(res.target, slug, `Expected "Open ${slug}" to route to ${slug}`);
      assert.equal(res.moduleSlug, slug);
      assert.ok(getVoiceTargetLabel(slug).length > 3);
    }
  });

  it('gates drafting, expansion comparison, automation, and audit settings behind confirmation', () => {
    assert.equal(parseVoiceIntent('Draft a lease addendum').target, 'scribe');
    assert.equal(parseVoiceIntent('Draft a lease addendum').requiresConfirmation, true);

    assert.equal(parseVoiceIntent('Compare Karnataka and Maharashtra expansion').target, 'atlas');
    assert.equal(
      parseVoiceIntent('Compare Karnataka and Maharashtra expansion').requiresConfirmation,
      true
    );

    assert.equal(parseVoiceIntent('Run compliance automation workflow').target, 'nexus');
    assert.equal(parseVoiceIntent('Run compliance automation workflow').requiresConfirmation, true);

    assert.equal(parseVoiceIntent('Show audit trail settings').target, 'audit');
    assert.equal(parseVoiceIntent('Show audit trail settings').requiresConfirmation, true);
  });

  it('routes search, notifications, eligibility, and onboarding accurately', () => {
    assert.equal(parseVoiceIntent('Global search for trade license').target, 'search');
    assert.equal(parseVoiceIntent('Show unread notifications').target, 'notifications');
    assert.equal(parseVoiceIntent('Check GST threshold eligibility').target, 'oracle');
    assert.equal(parseVoiceIntent('Onboard a new company').target, 'genesis');
  });

  it('falls back to AI conversation for open-ended questions', () => {
    const res = parseVoiceIntent('What is the difference between Form GST REG-01 and REG-06?');
    assert.equal(res.action, 'query_ai');
    assert.equal(res.target, null);
    assert.equal(res.isCommand, false);
  });

  it('ensures every quick command chip maps to its advertised target', () => {
    for (const chip of VOICE_QUICK_COMMANDS) {
      const res = parseVoiceIntent(chip.phrase);
      assert.equal(res.target, chip.target, `Chip "${chip.phrase}" mismatch`);
    }
  });
});

describe('Voice confirmation, sanitization, error classification, and duplicate guard', () => {
  it('classifies confirmation and cancellation replies accurately', () => {
    assert.equal(isConfirmationReply('Yes, proceed'), 'confirm');
    assert.equal(isConfirmationReply('confirm'), 'confirm');
    assert.equal(isConfirmationReply('Go ahead'), 'confirm');
    assert.equal(isConfirmationReply('No, cancel'), 'cancel');
    assert.equal(isConfirmationReply('stop'), 'cancel');
    assert.equal(isConfirmationReply('Tell me more about GST'), 'unknown');
  });

  it('strips Markdown, code fences, and raw URLs before speech synthesis', () => {
    const raw =
      '## **Summary**\n- Check [RBI Circular](https://rbi.org.in/abc) and `GST-01`.\n```js\nconst x = 1;\n```\nSee https://example.com';
    const spoken = sanitizeTextForSpeech(raw);
    assert.ok(!spoken.includes('**'));
    assert.ok(!spoken.includes('##'));
    assert.ok(!spoken.includes('https://'));
    assert.ok(!spoken.includes('const x = 1'));
    assert.ok(spoken.includes('RBI Circular'));
    assert.ok(spoken.includes('GST-01'));
  });

  it('maps microphone error types to actionable messages', () => {
    const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    const missing = Object.assign(new Error('No device'), { name: 'NotFoundError' });
    const busy = Object.assign(new Error('Could not start audio source'), { name: 'NotReadableError' });
    const aborted = Object.assign(new Error('Aborted'), { name: 'AbortError' });

    assert.match(classifyMicError(denied), /permission was blocked/i);
    assert.match(classifyMicError(missing), /No microphone was detected/i);
    assert.match(classifyMicError(busy), /busy in another app/i);
    assert.match(classifyMicError(aborted), /cancelled/i);
  });

  it('prevents duplicate voice submissions inside the guard window', () => {
    assert.equal(
      isDuplicateVoiceSubmission('Check my compliance status', 1000, 'check my compliance status.', 2200),
      true
    );
    assert.equal(
      isDuplicateVoiceSubmission('Check my compliance status', 1000, 'check my compliance status.', 5000),
      false
    );
    assert.equal(
      isDuplicateVoiceSubmission('Check my compliance status', 1000, 'Find upcoming deadlines', 1500),
      false
    );
  });
});
