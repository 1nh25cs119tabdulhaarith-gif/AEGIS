package com.aegis.onevoice.data

import android.content.Context
import com.aegis.onevoice.BuildConfig
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore

/**
 * Safely initializes Firebase Auth + Firestore bound EXPLICITLY to the existing AEGIS
 * database ID (`ai-studio-e4aeb5f8-f19c-46f0-8c3a-2e398d045bad`) — never `(default)`.
 * If `google-services.json` is not yet configured in Android Studio, returns unavailable cleanly
 * instead of crashing at startup.
 */
object FirebaseBootstrap {
    @Volatile
    private var initialized = false
    @Volatile
    private var available = false

    val isConfigured: Boolean
        get() = available

    fun init(context: Context): Boolean {
        if (initialized) return available
        initialized = true
        available = runCatching {
            val app = if (FirebaseApp.getApps(context).isNotEmpty()) {
                FirebaseApp.getInstance()
            } else {
                FirebaseApp.initializeApp(context)
            }
            app != null
        }.getOrDefault(false)
        return available
    }

    fun authOrNull(): FirebaseAuth? =
        if (!available) null else runCatching { FirebaseAuth.getInstance() }.getOrNull()

    fun firestoreOrNull(): FirebaseFirestore? {
        if (!available) return null
        return runCatching {
            FirebaseFirestore.getInstance(
                FirebaseApp.getInstance(),
                BuildConfig.FIRESTORE_DATABASE_ID
            )
        }.getOrNull()
    }
}
