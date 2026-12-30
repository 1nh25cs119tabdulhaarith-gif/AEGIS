package com.aegis.onevoice

import com.aegis.onevoice.core.model.PendingSyncAction
import com.aegis.onevoice.core.offline.OfflineQueueLogic
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineSyncQueueTest {

    private fun action(id: String, label: String = "Action $id") = PendingSyncAction(
        id = id,
        actionType = "create_deadline",
        payloadJson = """{"title":"$label"}""",
        label = label,
    )

    @Test
    fun enqueueDeduplicatesByIdAndCapsMaxItems() {
        val initial = listOf(action("1"), action("2"))
        val replaced = OfflineQueueLogic.enqueue(initial, action("1", "Updated 1"))
        assertEquals(2, replaced.size)
        assertEquals("2", replaced[0].id)
        assertEquals("Updated 1", replaced[1].label)

        val capped = (1..60).fold(emptyList<PendingSyncAction>()) { acc, i ->
            OfflineQueueLogic.enqueue(acc, action("$i"), maxItems = 50)
        }
        assertEquals(50, capped.size)
        assertEquals("11", capped.first().id)
        assertEquals("60", capped.last().id)
    }

    @Test
    fun markAttemptFailedIncrementsAttemptsAndTruncatesError() {
        val longError = "E".repeat(400)
        val updated = OfflineQueueLogic.markAttemptFailed(listOf(action("a1")), "a1", longError)
        assertEquals(1, updated.first().attempts)
        assertEquals(200, updated.first().lastError?.length)
    }

    @Test
    fun removeSucceededDropsOnlyConfirmedActionIds() {
        val remaining = OfflineQueueLogic.removeSucceeded(
            existing = listOf(action("a1"), action("a2"), action("a3")),
            succeededIds = setOf("a1", "a3"),
        )
        assertEquals(listOf("a2"), remaining.map { it.id })
    }

    @Test
    fun isSnapshotStaleDetectsMissingAndExpiredTimestamps() {
        val now = 1_700_000_000_000L
        assertTrue(OfflineQueueLogic.isSnapshotStale(0L, now))
        assertFalse(OfflineQueueLogic.isSnapshotStale(now - 5 * 60_000L, now))
        assertTrue(OfflineQueueLogic.isSnapshotStale(now - 16 * 60_000L, now))
    }
}
