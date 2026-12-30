import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { INDIAN_LANGUAGES } from '../types/aegis';
import {
  sendConversationMessageViaServer,
  streamCentralAssistantViaServer,
} from '../lib/aegisApi';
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

interface GlobalVoiceDrawerProps {
  open: boolean;
  onClose: () => void;
  activeModule: string;
  orgScopeLabel: string;
  workspaceContext: string;
  onExecuteTarget: (target: VoiceTarget) => void;
}

interface VoiceTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  target?: VoiceTarget;
  streaming?: boolean;
}

const SESSION_KEY = 'aegis_global_voice_drawer_v1';

export function GlobalVoiceDrawer({
  open,
  onClose,
  activeModule,
  orgScopeLabel,
  workspaceContext,
  onExecuteTarget,
}: GlobalVoiceDrawerProps) {
  const [languageCode, setLanguageCode] = useState('en-IN');
  const [input, setInput] = useState('');
  const [stagedText, setStagedText] = useState<string | null>(null);
  const [stagedWarning, setStagedWarning] = useState<string | undefined>(undefined);
  const [pendingIntent, setPendingIntent] = useState<VoiceIntentResult | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [turns, setTurns] = useState<VoiceTurn[]>(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as VoiceTurn[];
        if (Array.isArray(parsed)) return parsed.filter((t) => !t.streaming);
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  const abortRef = useRef<AbortController | null>(null);
  const lastSubmitRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const endRef = useRef<HTMLDivElement | null>(null);

  const selectedLang =
    INDIAN_LANGUAGES.find((l) => l.code === languageCode) ?? INDIAN_LANGUAGES[0];

  const speech = useSpeechSynthesisController(selectedLang.code);

  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(turns.filter((t) => !t.streaming).slice(-14)));
    } catch {
      // ignore storage errors
    }
  }, [turns]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [turns, pendingIntent, sending]);

  const handleTranscriptReady = useCallback((outcome: VoiceTranscriptOutcome) => {
    setStagedText(outcome.transcript);
    setStagedWarning(outcome.warning);
  }, []);

  const capture = useVoiceCapture({
    languageCode: selectedLang.code,
    languageName: selectedLang.label,
    onTranscriptReady: handleTranscriptReady,
  });

  // Clean up audio & streaming when drawer closes
  useEffect(() => {
    if (!open) {
      capture.cancelRecording();
      speech.stop();
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        setSending(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  function appendAssistant(text: string, target?: VoiceTarget) {
    const id = `gv-a-${Date.now()}`;
    setTurns((prev) => [...prev, { id, role: 'assistant', content: text, target }]);
    if (speech.autoSpeak && speech.supported) {
      speech.speak(text, { langCode: selectedLang.code, messageId: id });
    }
  }

  function executeConfirmed(intent: VoiceIntentResult) {
    setPendingIntent(null);
    const label = getVoiceTargetLabel(intent.target);
    appendAssistant(`Confirmed. Opening ${label}.`, intent.target);
    onExecuteTarget(intent.target);
    onClose();
  }

  async function submitUtterance(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    const now = Date.now();
    if (isDuplicateVoiceSubmission(lastSubmitRef.current.text, lastSubmitRef.current.at, trimmed, now)) {
      return;
    }
    lastSubmitRef.current = { text: trimmed, at: now };

    setError('');
    setStagedText(null);
    setStagedWarning(undefined);
    setInput('');

    setTurns((prev) => [...prev, { id: `gv-u-${now}`, role: 'user', content: trimmed }]);

    if (pendingIntent) {
      const reply = isConfirmationReply(trimmed);
      if (reply === 'confirm') {
        executeConfirmed(pendingIntent);
        return;
      }
      if (reply === 'cancel') {
        setPendingIntent(null);
        appendAssistant('Cancelled. No action was taken.');
        return;
      }
    }

    const intent = parseVoiceIntent(trimmed);
    if (intent.isCommand && intent.target) {
      if (intent.requiresConfirmation) {
        setPendingIntent(intent);
        appendAssistant(intent.spokenAcknowledgement, intent.target);
        return;
      }
      appendAssistant(intent.spokenAcknowledgement, intent.target);
      window.setTimeout(() => {
        onExecuteTarget(intent.target);
        onClose();
      }, 300);
      return;
    }

    setSending(true);
    speech.stop();
    const history = turns
      .filter((t) => !t.streaming && t.content.trim())
      .slice(-6)
      .map((t) => ({ role: t.role, content: t.content }));

    if (selectedLang.code === 'en-IN') {
      const id = `gv-a-${Date.now()}`;
      const controller = new AbortController();
      abortRef.current = controller;
      setTurns((prev) => [...prev, { id, role: 'assistant', content: '', streaming: true }]);
      try {
        const final = await streamCentralAssistantViaServer(
          {
            question: trimmed,
            activeModule,
            orgScopeLabel,
            workspaceContext,
            history,
            detailMode: 'concise',
          },
          {
            signal: controller.signal,
            onDelta: (chunk) => {
              setTurns((prev) =>
                prev.map((t) => (t.id === id ? { ...t, content: `${t.content}${chunk}` } : t))
              );
            },
          }
        );
        const mod = (final.suggestedModule as VoiceTarget) ?? null;
        setTurns((prev) =>
          prev.map((t) =>
            t.id === id ? { ...t, content: final.reply || t.content, target: mod, streaming: false } : t
          )
        );
        if (speech.autoSpeak && speech.supported && final.reply) {
          speech.speak(final.reply, { langCode: selectedLang.code, messageId: id });
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setTurns((prev) => prev.filter((t) => t.id !== id));
        setError(err instanceof Error ? err.message : 'Voice assistant request failed.');
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setSending(false);
      }
    } else {
      try {
        const res = await sendConversationMessageViaServer({
          message: trimmed,
          languageCode: selectedLang.code,
          languageName: selectedLang.label,
          workspaceSummary: workspaceContext,
          history,
        });
        appendAssistant(res.reply, (res.suggestedModule as VoiceTarget) ?? null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Voice assistant request failed.');
      } finally {
        setSending(false);
      }
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AEGIS Voice Command Assistant"
        className="w-full max-w-md h-full bg-[#0b0c10] border-l border-white/10 text-[#f5f5f2] flex flex-col shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Mic className="w-4 h-4 text-[#f0491f] shrink-0" />
              <h2 className="text-sm font-semibold tracking-tight truncate">
                AEGIS Voice Command
              </h2>
            </div>
            <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
              Active: {activeModule.toUpperCase()} · {orgScopeLabel}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Voice language"
              value={languageCode}
              onChange={(e) => setLanguageCode(e.target.value)}
              className="text-[11px] bg-white/5 border border-white/15 rounded-md px-2 py-1 text-zinc-200"
            >
              {INDIAN_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} className="bg-zinc-900">
                  {l.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close voice command drawer"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Waveform & Mic Controls */}
        <div className="px-5 py-4 border-b border-white/10 bg-[#0f1117] flex flex-col items-center gap-3">
          <div className="flex items-end justify-center gap-1 h-12" aria-hidden="true">
            {capture.levels.map((h, i) => (
              <span
                key={i}
                className={`w-1 rounded-full transition-all duration-75 ${
                  capture.state === 'listening'
                    ? 'bg-[#f0491f]'
                    : speech.status === 'speaking'
                      ? 'bg-emerald-400'
                      : 'bg-zinc-700'
                }`}
                style={{ height: `${h}px` }}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {capture.state === 'listening' ? (
              <button
                type="button"
                onClick={capture.stopRecording}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-full cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                Stop & Transcribe
              </button>
            ) : (
              <button
                type="button"
                disabled={capture.state === 'transcribing' || sending}
                onClick={() => {
                  speech.stop();
                  void capture.startRecording();
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#f0491f] hover:opacity-90 rounded-full disabled:opacity-50 cursor-pointer"
              >
                {capture.state === 'transcribing' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : capture.capabilities.micSupported ? (
                  <Mic className="w-3.5 h-3.5" />
                ) : (
                  <MicOff className="w-3.5 h-3.5" />
                )}
                {capture.state === 'transcribing' ? 'Transcribing...' : 'Hold/Tap to Speak'}
              </button>
            )}

            {speech.status === 'speaking' && (
              <button
                type="button"
                onClick={speech.pause}
                className="p-2 rounded-full border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                title="Pause voice"
              >
                <Pause className="w-3.5 h-3.5" />
              </button>
            )}
            {speech.status === 'paused' && (
              <button
                type="button"
                onClick={speech.resume}
                className="p-2 rounded-full border border-amber-500/40 text-amber-300 hover:bg-amber-500/10 cursor-pointer"
                title="Resume voice"
              >
                <Play className="w-3.5 h-3.5" />
              </button>
            )}
            {(speech.status === 'speaking' || speech.status === 'paused') && (
              <button
                type="button"
                onClick={speech.stop}
                className="p-2 rounded-full border border-white/15 text-zinc-300 hover:bg-white/10 cursor-pointer"
                title="Interrupt voice"
              >
                <VolumeX className="w-3.5 h-3.5" />
              </button>
            )}
            {speech.status === 'idle' && speech.hasReplay && (
              <button
                type="button"
                onClick={speech.replay}
                className="p-2 rounded-full border border-white/15 text-zinc-300 hover:bg-white/10 cursor-pointer"
                title="Replay last spoken reply"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {capture.state === 'listening' && (
            <div className="w-full text-[11px] text-zinc-300 bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-center">
              {capture.liveInterim || 'Listening to microphone...'}
            </div>
          )}
        </div>

        {/* Editable Transcript Stage */}
        {stagedText !== null && (
          <div className="px-5 py-3 bg-amber-950/40 border-b border-amber-500/30 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-amber-200">
              <span>Edit transcript before executing</span>
              <button
                type="button"
                onClick={() => setStagedText(null)}
                className="text-amber-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {stagedWarning && <p className="text-[11px] text-amber-300">{stagedWarning}</p>}
            <textarea
              rows={2}
              value={stagedText}
              onChange={(e) => setStagedText(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-black/50 border border-amber-500/40 rounded-lg text-white focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-amber-200/80 truncate">
                {parseVoiceIntent(stagedText).label}
              </span>
              <button
                type="button"
                onClick={() => void submitUtterance(stagedText)}
                disabled={!stagedText.trim() || sending}
                className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-medium bg-amber-500 text-black rounded-md hover:bg-amber-400 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3 h-3" />
                Run
              </button>
            </div>
          </div>
        )}

        {/* Confirmation Gate */}
        {pendingIntent && (
          <div className="px-5 py-3 bg-blue-950/50 border-b border-blue-500/40 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-blue-200">
              <AlertTriangle className="w-3.5 h-3.5" />
              Confirm action
            </div>
            <p className="text-xs text-blue-100">{pendingIntent.label}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => executeConfirmed(pendingIntent)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Confirm
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingIntent(null);
                  appendAssistant('Cancelled. No action was taken.');
                }}
                className="px-3 py-1.5 text-xs text-zinc-300 border border-white/15 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {(capture.error || error || speech.error) && (
          <div className="mx-5 mt-3 px-3 py-2 text-[11px] text-red-200 bg-red-950/60 border border-red-500/40 rounded-lg">
            {capture.error || error || speech.error}
          </div>
        )}

        {/* History / Quick Commands */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {turns.length === 0 ? (
            <div className="space-y-3">
              <p className="text-xs text-zinc-400">
                Try a voice command to control any of the 12 AEGIS modules:
              </p>
              <div className="space-y-1.5">
                {VOICE_QUICK_COMMANDS.map((cmd) => (
                  <button
                    key={cmd.phrase}
                    type="button"
                    onClick={() => void submitUtterance(cmd.phrase)}
                    className="w-full text-left px-3 py-2 text-xs text-zinc-200 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span>&ldquo;{cmd.phrase}&rdquo;</span>
                    <ArrowRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  onExecuteTarget('lexicon');
                  onClose();
                }}
                className="w-full text-center text-[11px] text-[#f0491f] hover:underline pt-2 cursor-pointer"
              >
                Open full LEXICON Voice Studio →
              </button>
            </div>
          ) : (
            turns.map((t) => (
              <div
                key={t.id}
                className={`px-3.5 py-2.5 rounded-xl text-xs whitespace-pre-wrap ${
                  t.role === 'user'
                    ? 'bg-white/10 text-white ml-8'
                    : 'bg-white/5 border border-white/10 text-zinc-200 mr-6'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400 mb-1">
                  <span>{t.role === 'user' ? 'You' : 'AEGIS Voice'}</span>
                  {t.role === 'assistant' && !t.streaming && speech.supported && (
                    <button
                      type="button"
                      onClick={() =>
                        speech.speak(t.content, { langCode: selectedLang.code, messageId: t.id })
                      }
                      className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                    >
                      <Volume2 className="w-3 h-3" />
                      Speak
                    </button>
                  )}
                </div>
                <div>{t.content || (t.streaming ? 'Thinking...' : '')}</div>
                {t.target && t.target !== 'assistant' && (
                  <button
                    type="button"
                    onClick={() => {
                      onExecuteTarget(t.target!);
                      onClose();
                    }}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] text-emerald-300 hover:underline cursor-pointer"
                  >
                    Open {getVoiceTargetLabel(t.target)}
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>

        {/* Footer Text Input Fallback */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitUtterance(input);
          }}
          className="px-4 py-3 border-t border-white/10 flex gap-2 bg-[#0b0c10]"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a command or question..."
            className="flex-1 px-3 py-2 text-xs bg-white/5 border border-white/15 rounded-lg text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
          />
          {sending ? (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                abortRef.current = null;
                setSending(false);
              }}
              className="px-3 py-2 text-xs font-medium bg-zinc-800 hover:bg-zinc-700 rounded-lg cursor-pointer"
              aria-label="Stop response"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="px-3 py-2 text-xs font-medium bg-[#f0491f] hover:opacity-90 rounded-lg disabled:opacity-40 cursor-pointer"
              aria-label="Send voice text command"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
