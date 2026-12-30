import { useCallback, useEffect, useRef, useState } from 'react';
import { sanitizeTextForSpeech } from '../lib/voiceIntent';

export type SpeechPlaybackStatus = 'idle' | 'speaking' | 'paused';

const AUTO_SPEAK_KEY = 'aegis_voice_auto_speak_v1';
const VOICE_RATE_KEY = 'aegis_voice_rate_v1';
const VOICE_VOLUME_KEY = 'aegis_voice_volume_v1';

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === '1' || val === 'true') return true;
    if (val === '0' || val === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function readNumPref(key: string, min: number, max: number, fallback: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= min && n <= max) return n;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function pickBestVoice(
  voices: SpeechSynthesisVoice[],
  langCode: string,
  preferredVoiceUri: string
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  if (preferredVoiceUri) {
    const exact = voices.find((v) => v.voiceURI === preferredVoiceUri);
    if (exact) return exact;
  }

  const normalizedLang = langCode.toLowerCase();
  const baseLang = normalizedLang.split('-')[0] || 'en';

  return (
    voices.find((v) => v.lang.toLowerCase() === normalizedLang) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(`${baseLang}-in`)) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(baseLang)) ??
    voices.find((v) => v.lang.toLowerCase() === 'en-in') ??
    voices.find((v) => v.default) ??
    voices[0] ??
    null
  );
}

export interface SpeakOptions {
  langCode?: string;
  messageId?: string;
}

export function useSpeechSynthesisController(defaultLangCode = 'en-IN') {
  const supported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState('');
  const [status, setStatus] = useState<SpeechPlaybackStatus>('idle');
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [rate, setRateState] = useState<number>(() => readNumPref(VOICE_RATE_KEY, 0.75, 1.5, 1.0));
  const [volume, setVolumeState] = useState<number>(() => readNumPref(VOICE_VOLUME_KEY, 0, 1, 1.0));
  const [autoSpeak, setAutoSpeakState] = useState<boolean>(() => readBoolPref(AUTO_SPEAK_KEY, true));
  const [error, setError] = useState('');

  const lastPayloadRef = useRef<{ text: string; langCode: string; messageId?: string } | null>(null);
  const utterIdRef = useRef(0);

  useEffect(() => {
    if (!supported) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list.length > 0) setVoices(list);
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, [supported]);

  useEffect(() => {
    return () => {
      if (supported) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore cleanup failures
        }
      }
    };
  }, [supported]);

  const setRate = useCallback((next: number) => {
    const clamped = Math.min(1.5, Math.max(0.75, Number(next.toFixed(2))));
    setRateState(clamped);
    try {
      localStorage.setItem(VOICE_RATE_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);

  const setVolume = useCallback((next: number) => {
    const clamped = Math.min(1, Math.max(0, Number(next.toFixed(2))));
    setVolumeState(clamped);
    try {
      localStorage.setItem(VOICE_VOLUME_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);

  const setAutoSpeak = useCallback((next: boolean) => {
    setAutoSpeakState(next);
    try {
      localStorage.setItem(AUTO_SPEAK_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, []);

  const stop = useCallback(() => {
    utterIdRef.current += 1;
    if (supported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore cancel failures
      }
    }
    setStatus('idle');
    setActiveMessageId(null);
  }, [supported]);

  const speak = useCallback(
    (rawText: string, options: SpeakOptions = {}) => {
      if (!supported) {
        setError('Speech output is not supported in this browser.');
        return;
      }
      const clean = sanitizeTextForSpeech(rawText);
      if (!clean) return;

      const langCode = options.langCode || defaultLangCode;
      lastPayloadRef.current = { text: rawText, langCode, messageId: options.messageId };
      setError('');

      const myUtterId = ++utterIdRef.current;
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore cancel errors
      }

      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = langCode;
      utter.rate = rate;
      utter.volume = volume;
      const chosen = pickBestVoice(voices, langCode, selectedVoiceUri);
      if (chosen) {
        utter.voice = chosen;
        utter.lang = chosen.lang || langCode;
      }

      utter.onstart = () => {
        if (utterIdRef.current !== myUtterId) return;
        setStatus('speaking');
        setActiveMessageId(options.messageId ?? null);
      };
      utter.onpause = () => {
        if (utterIdRef.current !== myUtterId) return;
        setStatus('paused');
      };
      utter.onresume = () => {
        if (utterIdRef.current !== myUtterId) return;
        setStatus('speaking');
      };
      utter.onend = () => {
        if (utterIdRef.current !== myUtterId) return;
        setStatus('idle');
        setActiveMessageId(null);
      };
      utter.onerror = (ev) => {
        if (utterIdRef.current !== myUtterId) return;
        // 'canceled' and 'interrupted' are expected when user stops/interrupts playback
        if (ev.error === 'canceled' || ev.error === 'interrupted') {
          setStatus('idle');
          setActiveMessageId(null);
          return;
        }
        setStatus('idle');
        setActiveMessageId(null);
        setError('Voice playback could not start. Check your browser audio output settings.');
      };

      try {
        setStatus('speaking');
        setActiveMessageId(options.messageId ?? null);
        window.speechSynthesis.speak(utter);
      } catch {
        setStatus('idle');
        setActiveMessageId(null);
        setError('Voice playback failed in this browser.');
      }
    },
    [defaultLangCode, rate, selectedVoiceUri, supported, voices, volume]
  );

  const pause = useCallback(() => {
    if (!supported) return;
    if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
      try {
        window.speechSynthesis.pause();
        setStatus('paused');
      } catch {
        // ignore unsupported pause
      }
    }
  }, [supported]);

  const resume = useCallback(() => {
    if (!supported) return;
    if (window.speechSynthesis.paused) {
      try {
        window.speechSynthesis.resume();
        setStatus('speaking');
      } catch {
        // ignore unsupported resume
      }
    }
  }, [supported]);

  const replay = useCallback(() => {
    if (!lastPayloadRef.current) return;
    const { text, langCode, messageId } = lastPayloadRef.current;
    speak(text, { langCode, messageId });
  }, [speak]);

  return {
    supported,
    voices,
    selectedVoiceUri,
    setVoiceUri: setSelectedVoiceUri,
    status,
    activeMessageId,
    rate,
    setRate,
    volume,
    setVolume,
    autoSpeak,
    setAutoSpeak,
    error,
    clearError: () => setError(''),
    hasReplay: lastPayloadRef.current !== null,
    speak,
    pause,
    resume,
    stop,
    replay,
  };
}
