import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  INDIAN_LANGUAGES,
  type ComplianceDeadline,
  type Organisation,
  type RegulusPolicy,
  type VeritasCase,
} from '../types/aegis';
import {
  sendConversationMessageViaServer,
  streamCentralAssistantViaServer,
} from '../lib/aegisApi';
import { classifyDeadlineUrgency, compileComplianceRisks } from '../lib/complianceEngine';
import {
  getVoiceTargetLabel,
  isConfirmationReply,
  isDuplicateVoiceSubmission,
  parseVoiceIntent,
  VOICE_QUICK_COMMANDS,
  type VoiceIntentResult,
  type VoiceTarget,
} from '../lib/voiceIntent';
import { useSpeechSynthesisController } from '../hooks/useSpeechSynthesisController';
import { useVoiceCapture, type VoiceTranscriptOutcome } from '../hooks/useVoiceCapture';
import type { ModuleSlug } from '../lib/modules';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedModule?: ModuleSlug | null;
  actionTarget?: VoiceTarget;
  actionLabel?: string;
  inputMode?: 'voice' | 'text' | 'command';
  transcriptSource?: 'gemini_transcribe' | 'browser_speech';
  streaming?: boolean;
  stopped?: boolean;
  disclaimer?: string;
  timestampIso?: string;
}

const SESSION_CHAT_KEY = 'aegis_lexicon_chat_v1';
const AUTO_SEND_PREF_KEY = 'aegis_lexicon_autosend_v1';

interface LexiconViewProps {
  cases: VeritasCase[];
  policies: RegulusPolicy[];
  deadlines: ComplianceDeadline[];
  organisations?: Organisation[];
  activeOrgLabel?: string;
  onOpenModule: (slug: ModuleSlug) => void;
  onOpenOverview?: () => void;
  onOpenAudit?: () => void;
  onOpenSearch?: () => void;
  onOpenNotifications?: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function LexiconView({
  cases,
  policies,
  deadlines,
  organisations = [],
  activeOrgLabel = 'All Workspaces',
  onOpenModule,
  onOpenOverview,
  onOpenAudit,
  onOpenSearch,
  onOpenNotifications,
}: LexiconViewProps) {
  const [languageCode, setLanguageCode] = useState('en-IN');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = sessionStorage.getItem(SESSION_CHAT_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ChatMessage[];
        if (Array.isArray(parsed)) return parsed.filter((m) => !m.streaming);
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [stagedTranscript, setStagedTranscript] = useState<{
    text: string;
    source: 'gemini_transcribe' | 'browser_speech';
    model?: string;
    warning?: string;
  } | null>(null);
  const [pendingIntent, setPendingIntent] = useState<VoiceIntentResult | null>(null);
  const [autoSendVoice, setAutoSendVoice] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_SEND_PREF_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);

  const activeAbortRef = useRef<AbortController | null>(null);
  const lastSubmitRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const stagedInputRef = useRef<HTMLTextAreaElement | null>(null);

  const selectedLang =
    INDIAN_LANGUAGES.find((l) => l.code === languageCode) ?? INDIAN_LANGUAGES[0];

  const speech = useSpeechSynthesisController(selectedLang.code);

  useEffect(() => {
    try {
      const clean = messages.filter((m) => !m.streaming).slice(-24);
      sessionStorage.setItem(SESSION_CHAT_KEY, JSON.stringify(clean));
    } catch {
      // ignore storage errors
    }
  }, [messages]);

  useEffect(() => {
    try {
      localStorage.setItem(AUTO_SEND_PREF_KEY, autoSendVoice ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [autoSendVoice]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [messages, sending, pendingIntent]);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
    };
  }, []);

  const workspaceSummary = useMemo(() => {
    const realCases = cases.filter((c) => c.dataOrigin === 'real');
    const demoCases = cases.filter((c) => c.dataOrigin === 'demo');
    const risks = compileComplianceRisks(cases, policies, deadlines);
    const highRisks = risks.filter((r) => r.severity === 'high').slice(0, 4);
    const urgency = classifyDeadlineUrgency(deadlines);

    const orgLines = organisations
      .slice(0, 3)
      .map((o) => `${o.name} (${o.state || o.jurisdiction}, ${o.industry})`);
    const riskLines = highRisks.map((r) => `[${r.source}/${r.dataOrigin}] ${r.title}`);
    const overdueLines = urgency.overdue.slice(0, 3).map((d) => `${d.title} (due ${d.dueDate})`);

    return [
      `Workspace scope: ${activeOrgLabel}.`,
      `Counts: ${realCases.length} real VERITAS cases, ${demoCases.length} demo cases, ${cases.filter((c) => c.validityStatus === 'expired').length} expired docs, ${policies.length} REGULUS policies, ${urgency.openCount} open deadlines (${urgency.overdue.length} overdue, ${urgency.dueWithin7Days.length} due within 7 days).`,
      orgLines.length > 0 ? `Saved organisations: ${orgLines.join('; ')}.` : 'Saved organisations: none.',
      riskLines.length > 0 ? `Top high-severity risks: ${riskLines.join('; ')}.` : 'Top high-severity risks: none.',
      overdueLines.length > 0 ? `Overdue deadlines: ${overdueLines.join('; ')}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }, [activeOrgLabel, cases, deadlines, organisations, policies]);

  const executeTarget = useCallback(
    (target: VoiceTarget) => {
      if (!target) return;
      if (target === 'overview') {
        onOpenOverview?.();
        return;
      }
      if (target === 'audit') {
        onOpenAudit?.();
        return;
      }
      if (target === 'search') {
        onOpenSearch?.();
        return;
      }
      if (target === 'notifications') {
        onOpenNotifications?.();
        return;
      }
      if (target === 'assistant') {
        return;
      }
      onOpenModule(target);
    },
    [onOpenAudit, onOpenModule, onOpenNotifications, onOpenOverview, onOpenSearch]
  );

  const appendAssistantReply = useCallback(
    (
      content: string,
      opts: {
        id?: string;
        suggestedModule?: ModuleSlug | null;
        actionTarget?: VoiceTarget;
        actionLabel?: string;
        disclaimer?: string;
        speakNow?: boolean;
      } = {}
    ) => {
      const id = opts.id ?? `a-${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        {
          id,
          role: 'assistant',
          content,
          suggestedModule: opts.suggestedModule ?? null,
          actionTarget: opts.actionTarget ?? null,
          actionLabel: opts.actionLabel,
          disclaimer: opts.disclaimer,
          timestampIso: new Date().toISOString(),
        },
      ]);
      if ((opts.speakNow ?? speech.autoSpeak) && speech.supported) {
        speech.speak(content, { langCode: selectedLang.code, messageId: id });
      }
      return id;
    },
    [selectedLang.code, speech]
  );

  const confirmPendingIntent = useCallback(
    (intent: VoiceIntentResult) => {
      setPendingIntent(null);
      const targetName = getVoiceTargetLabel(intent.target);
      appendAssistantReply(`Confirmed. Opening ${targetName}.`, {
        suggestedModule: intent.moduleSlug,
        actionTarget: intent.target,
        actionLabel: `Open ${targetName}`,
      });
      executeTarget(intent.target);
    },
    [appendAssistantReply, executeTarget]
  );

  const cancelPendingIntent = useCallback(() => {
    setPendingIntent(null);
    appendAssistantReply('Cancelled. No action was taken.');
  }, [appendAssistantReply]);

  const stopActiveStream = useCallback(() => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    setSending(false);
    setMessages((prev) =>
      prev.map((m) => (m.streaming ? { ...m, streaming: false, stopped: true } : m))
    );
  }, []);

  const submitMessage = useCallback(
    async (
      rawText: string,
      meta: {
        inputMode?: 'voice' | 'text' | 'command';
        transcriptSource?: 'gemini_transcribe' | 'browser_speech';
        skipIntentRouting?: boolean;
      } = {}
    ) => {
      const trimmed = rawText.trim();
      if (!trimmed) return;

      const now = Date.now();
      if (isDuplicateVoiceSubmission(lastSubmitRef.current.text, lastSubmitRef.current.at, trimmed, now)) {
        return;
      }
      lastSubmitRef.current = { text: trimmed, at: now };

      setError('');
      setStagedTranscript(null);
      setInput('');

      // Check if replying to an active confirmation gate
      if (pendingIntent) {
        const replyKind = isConfirmationReply(trimmed);
        if (replyKind === 'confirm') {
          setMessages((prev) => [
            ...prev,
            {
              id: `u-${now}`,
              role: 'user',
              content: trimmed,
              inputMode: meta.inputMode ?? 'text',
              transcriptSource: meta.transcriptSource,
              timestampIso: new Date().toISOString(),
            },
          ]);
          confirmPendingIntent(pendingIntent);
          return;
        }
        if (replyKind === 'cancel') {
          setMessages((prev) => [
            ...prev,
            {
              id: `u-${now}`,
              role: 'user',
              content: trimmed,
              inputMode: meta.inputMode ?? 'text',
              transcriptSource: meta.transcriptSource,
              timestampIso: new Date().toISOString(),
            },
          ]);
          cancelPendingIntent();
          return;
        }
      }

      const userMsg: ChatMessage = {
        id: `u-${now}`,
        role: 'user',
        content: trimmed,
        inputMode: meta.inputMode ?? 'text',
        transcriptSource: meta.transcriptSource,
        timestampIso: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMsg]);

      // Deterministic voice command intent detection across all 12 modules
      if (!meta.skipIntentRouting) {
        const intent = parseVoiceIntent(trimmed);
        if (intent.isCommand && intent.target && intent.target !== 'lexicon') {
          if (intent.requiresConfirmation) {
            setPendingIntent(intent);
            appendAssistantReply(intent.spokenAcknowledgement, {
              suggestedModule: intent.moduleSlug,
              actionTarget: intent.target,
              actionLabel: intent.label,
            });
            return;
          }
          const targetName = getVoiceTargetLabel(intent.target);
          appendAssistantReply(intent.spokenAcknowledgement, {
            suggestedModule: intent.moduleSlug,
            actionTarget: intent.target,
            actionLabel: `Open ${targetName}`,
          });
          // Small beat so the spoken cue and card appear before navigating away
          window.setTimeout(() => {
            executeTarget(intent.target);
          }, 350);
          return;
        }
      }

      // General question -> stream fast answer for en-IN, native-language conversation route for Indian languages
      const historyForApi = messages
        .filter((m) => !m.streaming && m.content.trim())
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      setSending(true);
      speech.stop();

      if (selectedLang.code === 'en-IN') {
        const assistantId = `a-${Date.now()}`;
        const controller = new AbortController();
        activeAbortRef.current = controller;

        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            role: 'assistant',
            content: '',
            streaming: true,
            timestampIso: new Date().toISOString(),
          },
        ]);

        try {
          const finalPayload = await streamCentralAssistantViaServer(
            {
              question: trimmed,
              activeModule: 'lexicon',
              orgScopeLabel: activeOrgLabel,
              workspaceContext: workspaceSummary,
              history: historyForApi,
              detailMode: 'concise',
            },
            {
              signal: controller.signal,
              onDelta: (delta) => {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId ? { ...m, content: `${m.content}${delta}` } : m
                  )
                );
              },
            }
          );

          const mod = finalPayload.suggestedModule as ModuleSlug | null;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: finalPayload.reply || m.content,
                    suggestedModule: mod,
                    actionTarget: mod,
                    streaming: false,
                    disclaimer: finalPayload.uncertaintyNote || undefined,
                  }
                : m
            )
          );
          if (speech.autoSpeak && speech.supported && finalPayload.reply) {
            speech.speak(finalPayload.reply, {
              langCode: selectedLang.code,
              messageId: assistantId,
            });
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
          // Graceful fallback to /api/conversation if streaming fails
          try {
            const res = await sendConversationMessageViaServer({
              message: trimmed,
              languageCode: selectedLang.code,
              languageName: selectedLang.label,
              workspaceSummary,
              history: historyForApi,
            });
            const mod = res.suggestedModule as ModuleSlug | null;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: res.reply,
                      suggestedModule: mod,
                      actionTarget: mod,
                      streaming: false,
                      disclaimer: res.disclaimer,
                    }
                  : m
              )
            );
            if (speech.autoSpeak && speech.supported) {
              speech.speak(res.reply, { langCode: selectedLang.code, messageId: assistantId });
            }
          } catch (fallbackErr) {
            setMessages((prev) => prev.filter((m) => m.id !== assistantId));
            setError(
              fallbackErr instanceof Error
                ? fallbackErr.message
                : 'Voice assistant request failed. Please try again.'
            );
          }
        } finally {
          if (activeAbortRef.current === controller) {
            activeAbortRef.current = null;
          }
          setSending(false);
        }
      } else {
        try {
          const res = await sendConversationMessageViaServer({
            message: trimmed,
            languageCode: selectedLang.code,
            languageName: selectedLang.label,
            workspaceSummary,
            history: historyForApi,
          });
          const mod = res.suggestedModule as ModuleSlug | null;
          appendAssistantReply(res.reply, {
            suggestedModule: mod,
            actionTarget: mod,
            disclaimer: res.disclaimer,
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Conversation request failed.');
        } finally {
          setSending(false);
        }
      }
    },
    [
      activeOrgLabel,
      appendAssistantReply,
      cancelPendingIntent,
      confirmPendingIntent,
      executeTarget,
      messages,
      pendingIntent,
      selectedLang.code,
      selectedLang.label,
      speech,
      workspaceSummary,
    ]
  );

  const handleTranscriptReady = useCallback(
    (outcome: VoiceTranscriptOutcome) => {
      if (autoSendVoice && !outcome.warning) {
        void submitMessage(outcome.transcript, {
          inputMode: 'voice',
          transcriptSource: outcome.source,
        });
        return;
      }
      setStagedTranscript({
        text: outcome.transcript,
        source: outcome.source,
        model: outcome.model,
        warning: outcome.warning,
      });
      window.setTimeout(() => stagedInputRef.current?.focus(), 40);
    },
    [autoSendVoice, submitMessage]
  );

  const capture = useVoiceCapture({
    languageCode: selectedLang.code,
    languageName: selectedLang.label,
    onTranscriptReady: handleTranscriptReady,
  });

  const activeStatus = useMemo(() => {
    if (capture.state === 'listening') {
      return { label: 'Listening', tone: 'bg-red-500/12 text-red-300 border-red-500/35' };
    }
    if (capture.state === 'transcribing') {
      return { label: 'Transcribing', tone: 'bg-amber-500/12 text-amber-200 border-amber-500/35' };
    }
    if (sending) {
      return { label: 'Processing', tone: 'bg-[#1d4fd6]/15 text-[#7da8ff] border-[#60a5fa]/35' };
    }
    if (speech.status === 'speaking') {
      return { label: 'Speaking', tone: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/35' };
    }
    if (speech.status === 'paused') {
      return { label: 'Paused', tone: 'bg-amber-500/12 text-amber-300 border-amber-500/35' };
    }
    if (capture.state === 'error' || error || speech.error) {
      return { label: 'Attention', tone: 'bg-red-500/12 text-red-300 border-red-500/35' };
    }
    return { label: 'Ready', tone: 'bg-[#151924] text-zinc-400 border-white/10' };
  }, [capture.state, error, sending, speech.error, speech.status]);

  function handleMicToggle() {
    if (capture.state === 'listening') {
      capture.stopRecording();
      return;
    }
    speech.stop();
    setError('');
    speech.clearError();
    void capture.startRecording();
  }

  return (
    <div className="space-y-6">
      {/* Header & Language Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[#f5f5f2]">
              LEXICON Voice Intelligence
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-mono font-medium rounded-md border ${activeStatus.tone}`}
            >
              {(capture.state === 'listening' || speech.status === 'speaking') && (
                <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
              )}
              {activeStatus.label}
            </span>
          </div>
          <p className="text-sm text-zinc-400 max-w-2xl">
            Speak or type in 8 Indian languages to query your compliance workspace or control all 12 AEGIS modules. Transcripts are editable before sending, and sensitive actions always ask for confirmation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Conversation language"
            value={languageCode}
            onChange={(e) => setLanguageCode(e.target.value)}
            className="text-xs font-medium bg-[#0b0e15] border border-white/10 rounded-lg px-3 py-2 text-zinc-300"
          >
            {INDIAN_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label} ({lang.nativeLabel})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowVoiceSettings((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
              showVoiceSettings
                ? 'bg-[#f5f5f2] text-[#050507] border-[#f5f5f2]'
                : 'bg-[#0b0e15] text-zinc-300 border-white/10 hover:bg-white/[0.04]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Voice Controls
          </button>
        </div>
      </div>

      {/* Voice Settings Panel (Speed, Volume, Voice Picker, Auto-Speak, Review Mode) */}
      {showVoiceSettings && (
        <section className="bg-[#090b10] border border-white/10 rounded-xl p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <label className="space-y-1.5 block">
            <span className="font-medium text-zinc-300 block">Speech Voice</span>
            <select
              value={speech.selectedVoiceUri}
              onChange={(e) => speech.setVoiceUri(e.target.value)}
              disabled={!speech.supported || speech.voices.length === 0}
              className="w-full px-2.5 py-1.5 bg-[#0b0e15] border border-white/10 rounded-lg text-zinc-300 disabled:opacity-50"
            >
              <option value="">Auto ({selectedLang.code})</option>
              {speech.voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 block">
            <div className="flex justify-between">
              <span className="font-medium text-zinc-300">Speed</span>
              <span className="font-mono text-zinc-400">{speech.rate.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min="0.75"
              max="1.5"
              step="0.05"
              value={speech.rate}
              onChange={(e) => speech.setRate(Number(e.target.value))}
              className="w-full accent-[#f0491f]"
            />
          </label>

          <label className="space-y-1.5 block">
            <div className="flex justify-between">
              <span className="font-medium text-zinc-300">Volume</span>
              <span className="font-mono text-zinc-400">{Math.round(speech.volume * 100)}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={speech.volume}
              onChange={(e) => speech.setVolume(Number(e.target.value))}
              className="w-full accent-[#f0491f]"
            />
          </label>

          <div className="flex flex-col justify-center gap-2">
            <label className="inline-flex items-center gap-2 cursor-pointer text-zinc-300">
              <input
                type="checkbox"
                checked={speech.autoSpeak}
                onChange={(e) => speech.setAutoSpeak(e.target.checked)}
                className="accent-[#f0491f]"
              />
              Auto-speak AI replies
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-zinc-300">
              <input
                type="checkbox"
                checked={!autoSendVoice}
                onChange={(e) => setAutoSendVoice(!e.target.checked)}
                className="accent-[#f0491f]"
              />
              Review & edit transcript before sending
            </label>
          </div>
        </section>
      )}

      {/* Real Audio-Driven Waveform Stage */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-6 flex flex-col items-center gap-4 text-center">
        {/* Service Capability Strip */}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-400">
          <span className="inline-flex items-center gap-1">
            <span
              className={`w-1.5 h-1.5 rounded-full ${capture.capabilities.micSupported ? 'bg-emerald-500' : 'bg-red-500'}`}
            />
            Mic {capture.capabilities.micSupported ? 'available' : 'unavailable'}
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className={`w-1.5 h-1.5 rounded-full ${capture.capabilities.livePreviewSupported ? 'bg-emerald-500' : 'bg-zinc-500'}`}
            />
            Live preview {capture.capabilities.livePreviewSupported ? 'supported' : 'fallback only'}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Gemini 3.5 Transcribe
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className={`w-1.5 h-1.5 rounded-full ${speech.supported ? 'bg-emerald-500' : 'bg-red-500'}`}
            />
            Voice output {speech.supported ? 'ready' : 'unavailable'}
          </span>
        </div>

        {/* Live 24-Bar Audio Spectrum */}
        <div className="flex items-end justify-center gap-1.5 h-14 px-4" aria-hidden="true">
          {capture.levels.map((h, i) => (
            <span
              key={i}
              className={`w-1.5 rounded-full transition-all duration-75 ${
                capture.state === 'listening'
                  ? 'bg-[#f0491f]'
                  : speech.status === 'speaking'
                    ? 'bg-emerald-500'
                    : 'bg-white/20'
              }`}
              style={{ height: `${h}px` }}
            />
          ))}
        </div>

        {/* Primary Mic + Playback Controls */}
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {capture.state === 'listening' ? (
            <>
              <button
                type="button"
                onClick={capture.stopRecording}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded-full cursor-pointer shadow-sm"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop & Transcribe ({formatDuration(capture.durationSec)})
              </button>
              <button
                type="button"
                onClick={capture.cancelRecording}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-zinc-300 bg-[#151924] hover:bg-white/[0.12] rounded-full cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={capture.state === 'transcribing' || sending}
              onClick={handleMicToggle}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white rounded-full disabled:opacity-50 cursor-pointer shadow-sm ${
                capture.capabilities.micSupported
                  ? 'bg-[#f0491f] hover:opacity-90'
                  : 'bg-zinc-500 hover:bg-zinc-500'
              }`}
            >
              {capture.state === 'transcribing' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : capture.capabilities.micSupported ? (
                <Mic className="w-4 h-4" />
              ) : (
                <MicOff className="w-4 h-4" />
              )}
              {capture.state === 'transcribing'
                ? 'Transcribing audio...'
                : `Speak in ${selectedLang.label}`}
            </button>
          )}

          {/* Global Speech Playback Controls */}
          {speech.status === 'speaking' && (
            <button
              type="button"
              onClick={speech.pause}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-200 bg-emerald-500/12 border border-emerald-500/35 hover:bg-emerald-500/25 rounded-full cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
              Pause Voice
            </button>
          )}
          {speech.status === 'paused' && (
            <button
              type="button"
              onClick={speech.resume}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-amber-200 bg-amber-500/12 border border-amber-500/35 hover:bg-amber-500/25 rounded-full cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Resume Voice
            </button>
          )}
          {(speech.status === 'speaking' || speech.status === 'paused') && (
            <button
              type="button"
              onClick={speech.stop}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-300 bg-[#151924] hover:bg-white/[0.12] rounded-full cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              Interrupt
            </button>
          )}
          {speech.status === 'idle' && speech.hasReplay && (
            <button
              type="button"
              onClick={speech.replay}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-300 bg-[#151924] hover:bg-white/[0.12] rounded-full cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Replay last reply
            </button>
          )}
        </div>

        {/* Live Interim Transcript Preview */}
        {capture.state === 'listening' && (
          <div className="w-full max-w-2xl px-4 py-2.5 bg-[#090b10] border border-white/10 rounded-lg text-left text-xs text-zinc-300">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#f0491f] block mb-0.5">
              Live preview {capture.capabilities.livePreviewSupported ? '(browser speech)' : '(recording audio for Gemini 3.5 Transcribe)'}
            </span>
            {capture.liveInterim || 'Listening... speak naturally into your microphone.'}
          </div>
        )}

        <div className="text-xs text-zinc-400">
          {capture.state === 'listening'
            ? 'Live microphone spectrum above. Press Stop & Transcribe when finished.'
            : capture.state === 'transcribing'
              ? 'Processing your recording with Gemini 3.5 Transcribe...'
              : 'Press Speak to record a command or question, or use text input below.'}
        </div>
      </section>

      {/* Editable Transcript Staging Bar */}
      {stagedTranscript && (
        <section className="bg-amber-500/12 border border-amber-500/35 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-medium text-amber-950 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-300" />
              Review & edit transcript before sending
              <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[#0b0e15] border border-amber-500/35 rounded text-amber-200">
                {stagedTranscript.source === 'gemini_transcribe'
                  ? stagedTranscript.model || 'gemini-3.5-transcribe'
                  : 'browser speech fallback'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setStagedTranscript(null)}
              className="text-amber-200 hover:text-amber-950 cursor-pointer"
              aria-label="Discard transcript"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {stagedTranscript.warning && (
            <p className="text-xs text-amber-100">{stagedTranscript.warning}</p>
          )}
          <textarea
            ref={stagedInputRef}
            rows={2}
            value={stagedTranscript.text}
            onChange={(e) =>
              setStagedTranscript((prev) => (prev ? { ...prev, text: e.target.value } : null))
            }
            aria-label="Editable voice transcript"
            className="w-full px-3 py-2 text-sm bg-[#0b0e15] border border-amber-300 rounded-lg text-[#f5f5f2] focus:outline-none focus:ring-2 focus:ring-amber-400"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-amber-100">
              Detected intent:{' '}
              <span className="font-medium">
                {parseVoiceIntent(stagedTranscript.text).label}
              </span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setStagedTranscript(null)}
                className="px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/25 rounded-lg cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={!stagedTranscript.text.trim() || sending}
                onClick={() =>
                  void submitMessage(stagedTranscript.text, {
                    inputMode: 'voice',
                    transcriptSource: stagedTranscript.source,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#050507] bg-[#f5f5f2] hover:bg-white/[0.08] rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Send Transcript
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Pending Action Confirmation Card */}
      {pendingIntent && (
        <section className="bg-[#1d4fd6]/15 border border-[#60a5fa]/35 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-950">
              <AlertTriangle className="w-4 h-4 text-[#7da8ff]" />
              Confirm voice action
            </div>
            <p className="text-xs text-[#c4daff]">{pendingIntent.label}</p>
            <p className="text-[11px] text-[#7da8ff]">
              You can click confirm below, or say &ldquo;Yes, proceed&rdquo; / &ldquo;Cancel&rdquo;.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={cancelPendingIntent}
              className="px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/20 hover:bg-white/[0.04] rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => confirmPendingIntent(pendingIntent)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              Confirm & Execute
            </button>
          </div>
        </section>
      )}

      {/* Error Alerts */}
      {(capture.error || error || speech.error) && (
        <div className="px-4 py-3 text-xs text-red-200 bg-red-500/12 border border-red-500/35 rounded-lg flex items-start justify-between gap-3">
          <span>{capture.error || error || speech.error}</span>
          <button
            type="button"
            onClick={() => {
              capture.clearError();
              setError('');
              speech.clearError();
            }}
            className="text-red-300 hover:text-red-100 shrink-0 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Voice Commands Across All 12 Modules */}
      <section className="space-y-2">
        <div className="text-xs font-medium text-zinc-400 uppercase tracking-wider font-mono">
          Quick Voice Commands (all 12 modules)
        </div>
        <div className="flex flex-wrap gap-2">
          {VOICE_QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd.phrase}
              type="button"
              disabled={sending}
              onClick={() => void submitMessage(cmd.phrase, { inputMode: 'command' })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#0b0e15] border border-white/10 rounded-lg text-zinc-300 hover:border-white/25 hover:bg-white/[0.04] disabled:opacity-50 cursor-pointer"
            >
              <Mic className="w-3 h-3 text-[#f0491f]" />
              &ldquo;{cmd.phrase}&rdquo;
            </button>
          ))}
        </div>
      </section>

      {/* Conversation Thread */}
      <section className="bg-[#0b0e15] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-mono text-zinc-400">
            Session conversation ({messages.length})
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                speech.stop();
                setPendingIntent(null);
                setMessages([]);
              }}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-red-200 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear conversation
            </button>
          )}
        </div>

        {messages.length === 0 ? (
          <div className="text-sm text-zinc-400 py-4 space-y-3">
            <div>Try asking a regulatory question grounded in your workspace:</div>
            <div className="flex flex-wrap gap-2">
              {[
                'Which registrations do I need for a Karnataka office expanding to Maharashtra?',
                'Summarize my current compliance gaps and expired documents.',
                'How do I resolve a lease location mismatch in VERITAS?',
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() =>
                    void submitMessage(prompt, { inputMode: 'text', skipIntentRouting: true })
                  }
                  className="text-left text-xs px-3 py-2 border border-white/10 rounded-lg hover:bg-white/[0.04] text-zinc-300 cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4 max-h-[440px] overflow-y-auto pr-1">
            {messages.map((m) => {
              const isSpeakingThis = speech.activeMessageId === m.id && speech.status === 'speaking';
              const isPausedThis = speech.activeMessageId === m.id && speech.status === 'paused';
              const actionTarget = m.actionTarget ?? m.suggestedModule ?? null;

              return (
                <div
                  key={m.id}
                  className={`p-4 rounded-xl text-sm whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-[#151924] text-[#f5f5f2] ml-6 sm:ml-12'
                      : 'bg-[#090b10] border border-white/10 text-zinc-200 mr-4 sm:mr-10'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-zinc-400 mb-1.5">
                    <span className="inline-flex items-center gap-1.5">
                      {m.role === 'user' ? 'You' : 'AEGIS OneVoice'}
                      {m.inputMode === 'voice' && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#0b0e15] border border-white/10 text-zinc-400">
                          voice
                        </span>
                      )}
                      {m.streaming && (
                        <span className="inline-flex items-center gap-1 text-[#7da8ff]">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          streaming
                        </span>
                      )}
                    </span>

                    {m.role === 'assistant' && !m.streaming && m.content && speech.supported && (
                      <div className="inline-flex items-center gap-2">
                        {isSpeakingThis ? (
                          <>
                            <button
                              type="button"
                              onClick={speech.pause}
                              className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-100 cursor-pointer"
                            >
                              <Pause className="w-3.5 h-3.5" />
                              Pause
                            </button>
                            <button
                              type="button"
                              onClick={speech.stop}
                              className="inline-flex items-center gap-1 text-zinc-400 hover:text-white cursor-pointer"
                            >
                              <Square className="w-3 h-3 fill-current" />
                              Stop
                            </button>
                          </>
                        ) : isPausedThis ? (
                          <>
                            <button
                              type="button"
                              onClick={speech.resume}
                              className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-100 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" />
                              Resume
                            </button>
                            <button
                              type="button"
                              onClick={speech.stop}
                              className="inline-flex items-center gap-1 text-zinc-400 hover:text-white cursor-pointer"
                            >
                              <Square className="w-3 h-3 fill-current" />
                              Stop
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              speech.speak(m.content, {
                                langCode: selectedLang.code,
                                messageId: m.id,
                              })
                            }
                            className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                            aria-label="Read reply aloud"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            Listen
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div>{m.content || (m.streaming ? 'Thinking...' : '')}</div>
                  {m.stopped && (
                    <div className="mt-1.5 text-[11px] font-mono text-zinc-400">
                      Response stopped by user.
                    </div>
                  )}
                  {m.disclaimer && (
                    <div className="mt-2 text-[11px] text-zinc-400">{m.disclaimer}</div>
                  )}
                  {actionTarget && actionTarget !== 'assistant' && actionTarget !== 'lexicon' && (
                    <button
                      type="button"
                      onClick={() => executeTarget(actionTarget)}
                      className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[#7da8ff] hover:underline cursor-pointer"
                    >
                      {m.actionLabel || `Open ${getVoiceTargetLabel(actionTarget)}`}
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
            <div ref={scrollEndRef} />
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitMessage(input, { inputMode: 'text' });
          }}
          className="flex gap-2 pt-3 border-t border-white/10"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Ask or give a command in ${selectedLang.label}...`}
            className="flex-1 px-3 py-2 text-sm border border-white/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          {sending ? (
            <button
              type="button"
              onClick={stopActiveStream}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#222738] hover:bg-[#2d3348] rounded-lg cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
