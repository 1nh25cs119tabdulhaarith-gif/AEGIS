package com.aegis.onevoice.core.security

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.aegis.onevoice.core.model.UserSession
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Hardware-backed encrypted local storage using Android Keystore (AES-256-GCM / SIV).
 * Stores session metadata, active organisation isolation ID, API endpoint override,
 * and encrypted offline cache references. Never stores Gemini API keys or server secrets.
 */
class SecureStorage(context: Context) {

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private val prefs: SharedPreferences = runCatching {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            PREFS_FILE,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }.getOrElse {
        // Fallback only if Keystore is unavailable on a broken emulator image.
        context.getSharedPreferences("${PREFS_FILE}_fallback", Context.MODE_PRIVATE)
    }

    fun saveSession(session: UserSession) {
        prefs.edit().putString(KEY_SESSION, json.encodeToString(session)).apply()
    }

    fun loadSession(): UserSession? {
        val raw = prefs.getString(KEY_SESSION, null) ?: return null
        return runCatching { json.decodeFromString<UserSession>(raw) }.getOrNull()
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_SESSION)
            .remove(KEY_ACTIVE_ORG)
            .remove(KEY_CACHED_ID_TOKEN)
            .apply()
    }

    fun saveIdToken(token: String) {
        prefs.edit().putString(KEY_CACHED_ID_TOKEN, token).apply()
    }

    fun getIdToken(): String? = prefs.getString(KEY_CACHED_ID_TOKEN, null)

    fun saveActiveOrgId(orgId: String) {
        prefs.edit().putString(KEY_ACTIVE_ORG, orgId).apply()
    }

    fun getActiveOrgId(): String = prefs.getString(KEY_ACTIVE_ORG, "all") ?: "all"

    fun saveApiBaseUrlOverride(url: String) {
        val clean = url.trim().let { if (it.isNotEmpty() && !it.endsWith("/")) "$it/" else it }
        prefs.edit().putString(KEY_API_BASE_URL, clean).apply()
    }

    fun getApiBaseUrlOverride(): String? =
        prefs.getString(KEY_API_BASE_URL, null)?.takeIf { it.isNotBlank() }

    fun saveFcmToken(token: String) {
        prefs.edit().putString(KEY_FCM_TOKEN, token).apply()
    }

    fun getFcmToken(): String? = prefs.getString(KEY_FCM_TOKEN, null)

    fun saveEncryptedBlob(key: String, value: String) {
        prefs.edit().putString(key, value).apply()
    }

    fun loadEncryptedBlob(key: String): String? = prefs.getString(key, null)

    fun removeKey(key: String) {
        prefs.edit().remove(key).apply()
    }

    fun saveVoicePrefs(languageCode: String, autoSpeak: Boolean, speechRate: Float) {
        prefs.edit()
            .putString(KEY_VOICE_LANG, languageCode)
            .putBoolean(KEY_AUTO_SPEAK, autoSpeak)
            .putFloat(KEY_SPEECH_RATE, speechRate.coerceIn(0.75f, 1.5f))
            .apply()
    }

    fun getVoiceLanguage(): String = prefs.getString(KEY_VOICE_LANG, "en-IN") ?: "en-IN"
    fun getAutoSpeak(): Boolean = prefs.getBoolean(KEY_AUTO_SPEAK, true)
    fun getSpeechRate(): Float = prefs.getFloat(KEY_SPEECH_RATE, 1.0f)

    companion object {
        private const val PREFS_FILE = "aegis_secure_vault"
        private const val KEY_SESSION = "user_session"
        private const val KEY_CACHED_ID_TOKEN = "firebase_id_token"
        private const val KEY_ACTIVE_ORG = "active_org_id"
        private const val KEY_API_BASE_URL = "api_base_url_override"
        private const val KEY_FCM_TOKEN = "fcm_token"
        private const val KEY_VOICE_LANG = "voice_language"
        private const val KEY_AUTO_SPEAK = "voice_auto_speak"
        private const val KEY_SPEECH_RATE = "voice_speech_rate"
        const val SESSION_TTL_MS = 12L * 60L * 60L * 1000L // 12 hours max local session window
    }
}
