import { useRef, useState } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { INDIAN_LANGUAGES } from '../types/aegis';
import { transcribeAudioViaServer } from '../lib/aegisApi';

interface VoiceCaptureControlProps {
  languageCode: string;
  onLanguageChange: (code: string) => void;
  onTranscript: (text: string) => void;
  compact?: boolean;
}

/**
 * LEXICON multilingual voice capture control.
 * Records real microphone audio via MediaRecorder and transcribes server-side
 * through Gemini 3.5 Transcribe (/api/voice/transcribe). Zero fake/simulated transcripts.
 */
export function VoiceCaptureControl({
  languageCode,
  onLanguageChange,
  onTranscript,
  compact = false,
}: VoiceCaptureControlProps) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState('');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  const selectedLang =
    INDIAN_LANGUAGES.find((l) => l.code === languageCode) ?? INDIAN_LANGUAGES[0];

  function stopTracks() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }

  async function startRecording() {
    setError('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Microphone recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stopTracks();
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        chunksRef.current = [];
        if (blob.size < 256) {
          setError('Recording was too short. Please try again.');
          return;
        }
        setTranscribing(true);
        try {
          const result = await transcribeAudioViaServer({
            audioBlob: blob,
            languageCode: selectedLang.code,
            languageName: selectedLang.label,
          });
          onTranscript(result.transcript);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Voice transcription failed.');
        } finally {
          setTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      stopTracks();
      setError(
        err instanceof Error
          ? `Microphone access failed: ${err.message}`
          : 'Microphone permission was denied.'
      );
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Voice input language"
          value={languageCode}
          disabled={recording || transcribing}
          onChange={(e) => onLanguageChange(e.target.value)}
          className="text-xs bg-[#0b0e15] border border-white/10 rounded-lg px-2.5 py-1.5 text-zinc-300"
        >
          {INDIAN_LANGUAGES.map((lang) => (
            <option key={lang.code} value={lang.code}>
              {lang.label} ({lang.nativeLabel})
            </option>
          ))}
        </select>

        {recording ? (
          <button
            type="button"
            onClick={stopRecording}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current" />
            Stop Recording
          </button>
        ) : (
          <button
            type="button"
            disabled={transcribing}
            onClick={() => void startRecording()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 bg-[#0b0e15] border border-white/10 hover:bg-white/[0.04] rounded-lg disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {transcribing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Mic className="w-3.5 h-3.5" />
            )}
            {transcribing ? 'Transcribing...' : compact ? 'Dictate' : 'Record Voice Input'}
          </button>
        )}

        {recording && (
          <span className="text-xs font-mono text-red-300">Listening ({selectedLang.code})…</span>
        )}
      </div>

      {error && (
        <div className="text-xs text-red-300 bg-red-500/12 border border-red-500/35 rounded-md px-2.5 py-1.5">
          {error}
        </div>
      )}
    </div>
  );
}
