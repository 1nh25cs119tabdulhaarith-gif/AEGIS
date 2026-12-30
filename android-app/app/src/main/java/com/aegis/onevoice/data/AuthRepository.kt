package com.aegis.onevoice.data

import com.aegis.onevoice.BuildConfig
import com.aegis.onevoice.core.model.AegisRole
import com.aegis.onevoice.core.model.UserSession
import com.aegis.onevoice.core.security.SecureStorage
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.FieldValue
import kotlinx.coroutines.tasks.await

/**
 * Shared Firebase Authentication matching the web app's Google Sign-In flow.
 * Enforces verified email, platform admin check, session TTL expiry, and encrypted token storage.
 */
class AuthRepository(private val storage: SecureStorage) {

    fun isFirebaseReady(): Boolean = FirebaseBootstrap.isConfigured

    fun currentSession(): UserSession? {
        val stored = storage.loadSession() ?: return null
        if (stored.isExpired()) {
            signOut()
            return null
        }
        return stored
    }

    suspend fun refreshFirebaseIdToken(): String? {
        val user = FirebaseBootstrap.authOrNull()?.currentUser ?: return null
        return runCatching {
            val tokenResult = user.getIdToken(false).await()
            tokenResult.token?.also { storage.saveIdToken(it) }
        }.getOrNull()
    }

    suspend fun signInWithGoogleIdToken(googleIdToken: String): Result<UserSession> = runCatching {
        val auth = FirebaseBootstrap.authOrNull()
            ?: error("Firebase is not configured yet. Add google-services.json in android-app/app/ to sign in.")
        val cred = GoogleAuthProvider.getCredential(googleIdToken, null)
        val result = auth.signInWithCredential(cred).await()
        val user = result.user ?: error("Google Sign-In returned no user.")
        val token = user.getIdToken(true).await().token
        if (!token.isNullOrBlank()) storage.saveIdToken(token)
        val session = buildSessionAndSyncProfile(user)
        storage.saveSession(session)
        session
    }

    fun startDemoPreviewSession(): UserSession {
        val now = System.currentTimeMillis()
        val session = UserSession(
            uid = "demo-preview",
            email = "preview@aegis.local",
            displayName = "Preview Mode (Offline/Demo)",
            emailVerified = false,
            isPlatformAdmin = false,
            role = AegisRole.COMPLIANCE_OFFICER,
            signedInAtEpochMs = now,
            expiresAtEpochMs = now + SecureStorage.SESSION_TTL_MS,
            isDemoPreview = true,
        )
        storage.saveSession(session)
        return session
    }

    fun signOut() {
        runCatching { FirebaseBootstrap.authOrNull()?.signOut() }
        storage.clearSession()
    }

    private suspend fun buildSessionAndSyncProfile(user: FirebaseUser): UserSession {
        val email = user.email.orEmpty()
        val isAdmin = user.isEmailVerified &&
            email.equals(BuildConfig.ADMIN_EMAIL, ignoreCase = true)
        var role = AegisRole.normalize("analyst", isAdmin)
        var orgId: String? = null

        val db = FirebaseBootstrap.firestoreOrNull()
        if (db != null) {
            runCatching {
                val docRef = db.collection("users").document(user.uid)
                val snap = docRef.get().await()
                if (!snap.exists()) {
                    docRef.set(
                        mapOf(
                            "uid" to user.uid,
                            "displayName" to (user.displayName ?: email.substringBefore('@')).take(120),
                            "email" to email.take(200),
                            "role" to "analyst",
                            "createdAt" to FieldValue.serverTimestamp(),
                            "updatedAt" to FieldValue.serverTimestamp(),
                        )
                    ).await()
                } else {
                    role = AegisRole.normalize(snap.getString("role"), isAdmin)
                    orgId = snap.getString("orgId")
                }
            }
        }

        val now = System.currentTimeMillis()
        return UserSession(
            uid = user.uid,
            email = email,
            displayName = (user.displayName ?: email.substringBefore('@').ifBlank { "Compliance User" }),
            emailVerified = user.isEmailVerified,
            isPlatformAdmin = isAdmin,
            role = role,
            orgId = orgId,
            signedInAtEpochMs = now,
            expiresAtEpochMs = now + SecureStorage.SESSION_TTL_MS,
            isDemoPreview = false,
        )
    }
}
