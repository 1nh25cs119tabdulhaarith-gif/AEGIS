package com.aegis.onevoice.core.offline

import com.aegis.onevoice.core.model.PendingSyncAction
import com.aegis.onevoice.core.model.WorkspaceSnapshot
import com.aegis.onevoice.core.security.SecureStorage
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/**
 * Pure queue operations tested directly by JVM unit tests.
 */
object OfflineQueueLogic {
    fun enqueue(
        existing: List<PendingSyncAction>,
        action: PendingSyncAction,
        maxItems: Int = 50,
    ): List<PendingSyncAction> {
        val deduped = existing.filterNot { it.id == action.id }
        return (deduped + action).takeLast(maxItems)
    }

    fun markAttemptFailed(
        existing: List<PendingSyncAction>,
        actionId: String,
        error: String,
    ): List<PendingSyncAction> = existing.map {
        if (it.id == actionId) it.copy(attempts = it.attempts + 1, lastError = error.take(200)) else it
    }

    fun removeSucceeded(
        existing: List<PendingSyncAction>,
        succeededIds: Set<String>,
    ): List<PendingSyncAction> = existing.filterNot { it.id in succeededIds }

    fun isSnapshotStale(
        lastSyncedAtEpochMs: Long,
        nowEpochMs: Long = System.currentTimeMillis(),
        staleThresholdMs: Long = 15L * 60L * 1000L,
    ): Boolean = lastSyncedAtEpochMs <= 0L || (nowEpochMs - lastSyncedAtEpochMs) > staleThresholdMs
}

/**
 * Encrypted offline snapshot & pending action queue backed by SecureStorage.
 * Clearly distinguishes offline cached records and unsynchronised actions from server-confirmed state.
 */
class OfflineSyncStore(private val storage: SecureStorage) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    fun saveSnapshot(snapshot: WorkspaceSnapshot) {
        storage.saveEncryptedBlob(KEY_SNAPSHOT, json.encodeToString(snapshot))
    }

    fun loadSnapshot(): WorkspaceSnapshot? {
        val raw = storage.loadEncryptedBlob(KEY_SNAPSHOT) ?: return null
        return runCatching { json.decodeFromString<WorkspaceSnapshot>(raw) }.getOrNull()
    }

    fun loadPendingQueue(): List<PendingSyncAction> {
        val raw = storage.loadEncryptedBlob(KEY_QUEUE) ?: return emptyList()
        return runCatching { json.decodeFromString<List<PendingSyncAction>>(raw) }.getOrDefault(emptyList())
    }

    fun savePendingQueue(items: List<PendingSyncAction>) {
        storage.saveEncryptedBlob(KEY_QUEUE, json.encodeToString(items))
    }

    fun enqueue(action: PendingSyncAction): List<PendingSyncAction> {
        val updated = OfflineQueueLogic.enqueue(loadPendingQueue(), action)
        savePendingQueue(updated)
        return updated
    }

    fun clearAll() {
        storage.removeKey(KEY_SNAPSHOT)
        storage.removeKey(KEY_QUEUE)
    }

    companion object {
        private const val KEY_SNAPSHOT = "offline_workspace_snapshot_v1"
        private const val KEY_QUEUE = "offline_pending_queue_v1"
    }
}
