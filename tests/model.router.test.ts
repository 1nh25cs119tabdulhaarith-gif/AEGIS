import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compactConversationHistory,
  compactWorkspaceContext,
  detectSuggestedModule,
  estimateTokens,
  routeAssistantQuery,
} from '../server/modelRouter.ts';

test('routeAssistantQuery classifies simple questions to fast gemini-3.5-flash-lite', () => {
  const decision = routeAssistantQuery({ question: 'What is GST in India?' });
  assert.equal(decision.tier, 'simple');
  assert.equal(decision.model, 'gemini-3.5-flash-lite');
  assert.equal(decision.thinkingLevel, 'minimal');
  assert.equal(decision.maxHistoryTurns, 2);
});

test('routeAssistantQuery classifies summary queries accurately', () => {
  const decision = routeAssistantQuery({ question: 'Summarize pending approvals' });
  assert.equal(decision.tier, 'summary');
  assert.equal(decision.model, 'gemini-3.5-flash-lite');
});

test('routeAssistantQuery classifies document extraction queries accurately', () => {
  const decision = routeAssistantQuery({ question: 'Extract expiry date from trade license' });
  assert.equal(decision.tier, 'extraction');
  assert.equal(decision.model, 'gemini-3.5-flash-lite');
});

test('routeAssistantQuery classifies complex multi-state workflows accurately', () => {
  const decision = routeAssistantQuery({
    question: 'Compare Karnataka vs Maharashtra compliance obligations for expansion',
  });
  assert.equal(decision.tier, 'complex');
  assert.equal(decision.model, 'gemini-3.5-flash-lite');
  assert.equal(decision.thinkingLevel, 'low');
});

test('routeAssistantQuery routes deep reasoning to gemini-helium when quota circuit is closed', () => {
  const decision = routeAssistantQuery({
    question:
      'Reconcile the multi-document location contradiction between the master entity registry and commercial lease agreement',
    heliumCircuitOpen: false,
    workspaceContext: 'VERITAS case VRT-2026-001: Karnataka vs Maharashtra mismatch.',
  });
  assert.equal(decision.tier, 'deep_reasoning');
  assert.equal(decision.model, 'gemini-helium');
  assert.equal(decision.fallbackModel, 'gemini-3.5-flash-lite');
});

test('routeAssistantQuery falls back cleanly to gemini-3.5-flash-lite when helium circuit is open', () => {
  const decision = routeAssistantQuery({
    question:
      'Reconcile the multi-document location contradiction between the master entity registry and commercial lease agreement',
    heliumCircuitOpen: true,
    workspaceContext: 'VERITAS case VRT-2026-001: Karnataka vs Maharashtra mismatch.',
  });
  assert.equal(decision.tier, 'deep_reasoning');
  assert.equal(decision.model, 'gemini-3.5-flash-lite');
  assert.equal(decision.usedFallback, true);
  assert.ok(decision.routingNote && decision.routingNote.includes('gemini-3.5-flash-lite'));
});

test('compactConversationHistory trims turns and per-turn characters deterministically', () => {
  const history = Array.from({ length: 8 }, (_, idx) => ({
    role: idx % 2 === 0 ? 'user' : 'assistant',
    content: `Turn ${idx} `.repeat(80),
  }));
  const compacted = compactConversationHistory(history, 2, 40);
  const lines = compacted.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('U: Turn 6'));
  assert.ok(lines[1].startsWith('A: Turn 7'));
  assert.ok(lines[0].length <= 44);
  assert.ok(lines[1].length <= 44);
});

test('compactWorkspaceContext bounds context size and handles empty input', () => {
  assert.equal(compactWorkspaceContext('', 200), 'No workspace records loaded.');
  const big = 'A'.repeat(1200);
  const compacted = compactWorkspaceContext(big, 300);
  assert.ok(compacted.length <= 301);
  assert.ok(compacted.endsWith('…'));
});

test('estimateTokens returns positive bounded estimate and zero for empty string', () => {
  assert.equal(estimateTokens('   '), 0);
  assert.equal(estimateTokens('abcd'), 1);
  assert.ok(estimateTokens('GST compliance in India across Karnataka and Maharashtra') > 5);
});

test('detectSuggestedModule extracts AEGIS module names cleanly', () => {
  assert.equal(detectSuggestedModule('Check VERITAS and VAULT evidence records.'), 'veritas');
  assert.equal(detectSuggestedModule('Review CHRONOS filing deadline.'), 'chronos');
  assert.equal(detectSuggestedModule('General regulatory overview.', 'prism'), 'prism');
});
