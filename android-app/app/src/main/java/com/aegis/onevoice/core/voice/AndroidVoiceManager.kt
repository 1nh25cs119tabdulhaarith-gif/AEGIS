package com.aegis.onevoice.core.voice

import android.content.Context
import android.content.Intent
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.util.Locale
import java.util.UUID

enum class AndroidVoiceState { IDLE, LISTENING, TRANSCRIBING, SPEAKING, ERROR }

/**
 * Real Android voice engine combining:
 * - SpeechRecognizer (live interim preview & Indian-language recognition where installed)
 * - MediaRecorder (M4A audio capture for accurate server-side Gemini 3.5 Transcribe fallback)
 * - TextToSpeech (natural spoken responses with interrupt/stop, language switching & speed control)
 * Zero simulated waveforms — RMS dB levels come directly from live audio energy.
 */
class AndroidVoiceManager(private val context: Context) {

    private val _state = MutableStateFlow(AndroidVoiceState.IDLE)
    val state: StateFlow<AndroidVoiceState> = _state.asStateFlow()

    private val _liveTranscript = MutableStateFlow("")
    val liveTranscript: StateFlow<String> = _liveTranscript.asStateFlow()

    private val _amplitudeBars = MutableStateFlow(List(20) { 0.12f })
    val amplitudeBars: StateFlow<List<Float>> = _amplitudeBars.asStateFlow()

    private val _errorMessage = MutableStateFlow<String?>(null)
    val errorMessage: StateFlow<String?> = _errorMessage.asStateFlow()

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var recognizer: SpeechRecognizer? = null
    private var mediaRecorder: MediaRecorder? = null
    private var recordingFile: File? = null
    private var lastSpokenText: String? = null
    private var lastLanguageCode: String = "en-IN"

    val isSpeechRecognitionAvailable: Boolean
        get() = SpeechRecognizer.isRecognitionAvailable(context)

    init {
        initTts()
    }

    private fun initTts() {
        runCatching {
            tts = TextToSpeech(context) { status ->
                ttsReady = status == TextToSpeech.SUCCESS
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {
                        _state.value = AndroidVoiceState.SPEAKING
                    }

                    override fun onDone(utteranceId: String?) {
                        if (_state.value == AndroidVoiceState.SPEAKING) {
                            _state.value = AndroidVoiceState.IDLE
                        }
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) {
                        if (_state.value == AndroidVoiceState.SPEAKING) {
                            _state.value = AndroidVoiceState.IDLE
                        }
                    }
                })
            }
        }
    }

    fun startListening(
        languageCode: String,
        onFinalTranscript: (transcript: String, audioBase64: String?) -> Unit,
    ) {
        stopSpeaking()
        _errorMessage.value = null
        _liveTranscript.value = ""
        lastLanguageCode = languageCode

        // Attempt optional audio capture for Gemini 3.5 Transcribe backup alongside live SpeechRecognizer.
        startAudioFileBackup()

        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            _state.value = AndroidVoiceState.LISTENING
            _liveTranscript.value = "Recording audio for cloud transcription..."
            return
        }

        runCatching {
            recognizer?.destroy()
            val sr = SpeechRecognizer.createSpeechRecognizer(context)
            sr.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    _state.value = AndroidVoiceState.LISTENING
                }

                override fun onBeginningOfSpeech() {}

                override fun onRmsChanged(rmsdB: Float) {
                    val normalized = ((rmsdB + 2f) / 12f).coerceIn(0.12f, 1.0f)
                    val current = _amplitudeBars.value.toMutableList()
                    current.removeAt(0)
                    current.add(normalized)
                    _amplitudeBars.value = current
                }

                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    _state.value = AndroidVoiceState.TRANSCRIBING
                }

                override fun onError(error: Int) {
                    val audioB64 = stopAudioFileBackupBase64()
                    resetBars()
                    if (audioB64 != null) {
                        _state.value = AndroidVoiceState.TRANSCRIBING
                        onFinalTranscript(_liveTranscript.value.trim(), audioB64)
                    } else {
                        _state.value = AndroidVoiceState.ERROR
                        _errorMessage.value = mapSpeechError(error)
                    }
                }

                override fun onResults(results: Bundle?) {
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val text = matches?.firstOrNull().orEmpty().trim()
                    val audioB64 = stopAudioFileBackupBase64()
                    resetBars()
                    _liveTranscript.value = text
                    _state.value = AndroidVoiceState.IDLE
                    if (text.isNotBlank() || audioB64 != null) {
                        onFinalTranscript(text, audioB64)
                    }
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    val partial = partialResults
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        .orEmpty()
                    if (partial.isNotBlank()) _liveTranscript.value = partial
                }

                override fun onEvent(eventType: Int, params: Bundle?) {}
            })

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, languageCode)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            recognizer = sr
            sr.startListening(intent)
            _state.value = AndroidVoiceState.LISTENING
        }.onFailure { err ->
            stopAudioFileBackupBase64()
            resetBars()
            _state.value = AndroidVoiceState.ERROR
            _errorMessage.value = err.message ?: "Unable to start voice recognition."
        }
    }

    fun stopListeningAndReturnAudio(onResult: (transcript: String, audioBase64: String?) -> Unit) {
        val partial = _liveTranscript.value.trim()
        runCatching { recognizer?.stopListening() }
        val audioB64 = stopAudioFileBackupBase64()
        resetBars()
        _state.value = AndroidVoiceState.IDLE
        if (partial.isNotBlank() || audioB64 != null) {
            onResult(partial, audioB64)
        }
    }

    fun speak(rawText: String, languageCode: String = lastLanguageCode, rate: Float = 1.0f) {
        val clean = VoiceIntentEngine.sanitizeForSpeech(rawText)
        if (clean.isBlank() || !ttsReady) return
        lastSpokenText = rawText
        lastLanguageCode = languageCode
        runCatching {
            val locale = Locale.forLanguageTag(languageCode)
            tts?.language = locale
            tts?.setSpeechRate(rate.coerceIn(0.75f, 1.5f))
            tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, UUID.randomUUID().toString())
            _state.value = AndroidVoiceState.SPEAKING
        }
    }

    fun replay(rate: Float = 1.0f) {
        val last = lastSpokenText ?: return
        speak(last, lastLanguageCode, rate)
    }

    fun stopSpeaking() {
        runCatching { tts?.stop() }
        if (_state.value == AndroidVoiceState.SPEAKING) {
            _state.value = AndroidVoiceState.IDLE
        }
    }

    fun clearError() {
        _errorMessage.value = null
        if (_state.value == AndroidVoiceState.ERROR) {
            _state.value = AndroidVoiceState.IDLE
        }
    }

    private fun startAudioFileBackup() {
        runCatching {
            val file = File(context.cacheDir, "lexicon_${System.currentTimeMillis()}.m4a")
            recordingFile = file
            val recorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(context)
            } else {
                @Suppress("DEPRECATION")
                MediaRecorder()
            }
            recorder.apply {
                setAudioSource(MediaRecorder.AudioSource.MIC)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                setAudioEncodingBitRate(64_000)
                setAudioSamplingRate(16_000)
                setOutputFile(file.absolutePath)
                prepare()
                start()
            }
            mediaRecorder = recorder
        }.onFailure {
            mediaRecorder = null
            recordingFile?.delete()
            recordingFile = null
        }
    }

    private fun stopAudioFileBackupBase64(): String? {
        val file = recordingFile
        runCatching {
            mediaRecorder?.stop()
            mediaRecorder?.release()
        }
        mediaRecorder = null
        recordingFile = null
        if (file == null || !file.exists() || file.length() < 512L || file.length() > 8_000_000L) {
            file?.delete()
            return null
        }
        return runCatching {
            val bytes = file.readBytes()
            Base64.encodeToString(bytes, Base64.NO_WRAP)
        }.also {
            file.delete()
        }.getOrNull()
    }

    private fun resetBars() {
        _amplitudeBars.value = List(20) { 0.12f }
    }

    private fun mapSpeechError(code: Int): String = when (code) {
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
            "Microphone permission denied. Allow mic access in Android Settings."
        SpeechRecognizer.ERROR_NO_MATCH ->
            "No speech detected. Please speak clearly and try again."
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
            "Network issue during speech recognition. Check your connection."
        SpeechRecognizer.ERROR_AUDIO ->
            "Microphone audio error. Ensure no other app is recording."
        else -> "Voice recognition interrupted (code $code). You can type instead."
    }

    fun release() {
        runCatching {
            recognizer?.destroy()
            tts?.stop()
            tts?.shutdown()
        }
        stopAudioFileBackupBase64()
    }
}
