import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { transcribeAudioViaServer } from '../lib/aegisApi';
import { classifyMicError } from '../lib/voiceIntent';

export type VoiceCaptureState = 'idle' | 'listening' | 'transcribing' | 'error';

export interface VoiceTranscriptOutcome {
  transcript: string;
  source: 'gemini_transcribe' | 'browser_speech';
  model?: string;
  warning?: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

const BAR_COUNT = 24;
const IDLE_LEVELS = Array<number>(BAR_COUNT).fill(6);

interface UseVoiceCaptureOptions {
  languageCode: string;
  languageName: string;
  onTranscriptReady: (outcome: VoiceTranscriptOutcome) => void;
  onError?: (message: string) => void;
}

export function useVoiceCapture({
  languageCode,
  languageName,
  onTranscriptReady,
  onError,
}: UseVoiceCaptureOptions) {
  const [state, setState] = useState<VoiceCaptureState>('idle');
  const [levels, setLevels] = useState<number[]>(IDLE_LEVELS);
  const [liveInterim, setLiveInterim] = useState('');
  const [durationSec, setDurationSec] = useState(0);
  const [error, setError] = useState('');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const interimTextRef = useRef('');
  const cancelledRef = useRef(false);
  const busyRef = useRef(false);

  const onTranscriptReadyRef = useRef(onTranscriptReady);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onTranscriptReadyRef.current = onTranscriptReady;
    onErrorRef.current = onError;
  }, [onTranscriptReady, onError]);

  const capabilities = useMemo(() => {
    const micSupported =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';
    const livePreviewSupported = getSpeechRecognitionCtor() !== null;
    return {
      micSupported,
      livePreviewSupported,
      serverTranscribeSupported: true,
    };
  }, []);

  const stopAudioPipeline = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore abort errors
      }
      recognitionRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setLevels(IDLE_LEVELS);
  }, []);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
      stopAudioPipeline();
    };
  }, [stopAudioPipeline]);

  const reportError = useCallback((message: string) => {
    setError(message);
    setState('error');
    onErrorRef.current?.(message);
  }, []);

  const startRecording = useCallback(async () => {
    if (busyRef.current || state === 'listening' || state === 'transcribing') return;
    setError('');
    setLiveInterim('');
    setDurationSec(0);
    interimTextRef.current = '';
    cancelledRef.current = false;

    if (!capabilities.micSupported) {
      reportError(
        'Microphone recording is not supported in this browser. You can still type your question or command below.'
      );
      return;
    }

    busyRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (cancelledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        busyRef.current = false;
        return;
      }
      streamRef.current = stream;

      // Real Web Audio AnalyserNode driving the 24-bar spectrum waveform
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
        const freq = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          analyser.getByteFrequencyData(freq);
          const nextBars = Array.from({ length: BAR_COUNT }, (_, idx) => {
            const bin = freq[idx % freq.length] ?? 0;
            return Math.max(6, Math.round((bin / 255) * 44));
          });
          setLevels(nextBars);
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }

      // Optional browser live interim preview running in parallel (does not replace Gemini STT)
      const RecCtor = getSpeechRecognitionCtor();
      if (RecCtor) {
        try {
          const sr = new RecCtor();
          sr.lang = languageCode;
          sr.continuous = true;
          sr.interimResults = true;
          sr.onresult = (ev) => {
            let combined = '';
            for (let i = 0; i < ev.results.length; i += 1) {
              const alt = ev.results[i]?.[0];
              if (alt?.transcript) {
                combined += `${alt.transcript} `;
              }
            }
            const clean = combined.trim();
            interimTextRef.current = clean;
            setLiveInterim(clean);
          };
          sr.onerror = () => {
            // Silently ignore preview errors; server transcription still runs from MediaRecorder audio.
          };
          sr.start();
          recognitionRef.current = sr;
        } catch {
          recognitionRef.current = null;
        }
      }

      chunksRef.current = [];
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const previewFallback = interimTextRef.current.trim();
        stopAudioPipeline();
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];

        if (cancelledRef.current) {
          busyRef.current = false;
          setState('idle');
          setLiveInterim('');
          return;
        }

        if (blob.size < 256) {
          busyRef.current = false;
          if (previewFallback) {
            setState('idle');
            onTranscriptReadyRef.current({
              transcript: previewFallback,
              source: 'browser_speech',
              warning: 'Used browser live transcript because the audio clip was very short.',
            });
          } else {
            reportError('Recording was too short. Hold or speak clearly for at least a second.');
          }
          return;
        }

        setState('transcribing');
        try {
          const result = await transcribeAudioViaServer({
            audioBlob: blob,
            languageCode,
            languageName,
          });
          const transcript = result.transcript.trim();
          if (!transcript && previewFallback) {
            setState('idle');
            onTranscriptReadyRef.current({
              transcript: previewFallback,
              source: 'browser_speech',
              warning: 'Server returned an empty transcript; kept browser live preview for review.',
            });
          } else if (!transcript) {
            reportError('No speech was detected in the recording. Please try speaking again.');
          } else {
            setState('idle');
            onTranscriptReadyRef.current({
              transcript,
              source: 'gemini_transcribe',
              model: result.model,
            });
          }
        } catch (err) {
          const serverMsg = err instanceof Error ? err.message : 'Voice transcription failed.';
          if (previewFallback) {
            setState('idle');
            onTranscriptReadyRef.current({
              transcript: previewFallback,
              source: 'browser_speech',
              warning: `Cloud transcription unavailable (${serverMsg}). Using browser transcript — please review before sending.`,
            });
          } else {
            reportError(serverMsg);
          }
        } finally {
          busyRef.current = false;
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setState('listening');
      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        setDurationSec(Math.floor((Date.now() - startedAt) / 1000));
      }, 250);
    } catch (err) {
      stopAudioPipeline();
      busyRef.current = false;
      reportError(classifyMicError(err));
    }
  }, [capabilities.micSupported, languageCode, languageName, reportError, state, stopAudioPipeline]);

  const stopRecording = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore stop errors
      }
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        stopAudioPipeline();
        busyRef.current = false;
        setState('idle');
      }
    } else {
      stopAudioPipeline();
      busyRef.current = false;
      setState('idle');
    }
  }, [stopAudioPipeline]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    setLiveInterim('');
    setDurationSec(0);
    setError('');
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        stopAudioPipeline();
        busyRef.current = false;
        setState('idle');
      }
    } else {
      stopAudioPipeline();
      busyRef.current = false;
      setState('idle');
    }
  }, [stopAudioPipeline]);

  return {
    state,
    levels,
    liveInterim,
    durationSec,
    error,
    clearError: () => {
      setError('');
      if (state === 'error') setState('idle');
    },
    clearLiveInterim: () => setLiveInterim(''),
    capabilities,
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
