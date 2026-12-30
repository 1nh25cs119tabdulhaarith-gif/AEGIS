package com.aegis.onevoice

import com.aegis.onevoice.core.model.AegisModule
import com.aegis.onevoice.core.voice.VoiceIntentEngine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceIntentEngineTest {

    @Test
    fun parsesAllSixQuickCommands() {
        val status = VoiceIntentEngine.parse("Check my compliance status")
        assertTrue(status.isCommand)
        assertEquals("prism", status.targetRoute)
        assertEquals(AegisModule.PRISM, status.module)
        assertFalse(status.requiresConfirmation)

        val deadlines = VoiceIntentEngine.parse("Find upcoming deadlines")
        assertEquals("chronos", deadlines.targetRoute)
        assertEquals(AegisModule.CHRONOS, deadlines.module)
        assertFalse(deadlines.requiresConfirmation)

        val analyse = VoiceIntentEngine.parse("Analyse this document")
        assertEquals("veritas", analyse.targetRoute)
        assertEquals(AegisModule.VERITAS, analyse.module)
        assertTrue(analyse.requiresConfirmation)

        val risks = VoiceIntentEngine.parse("Show high-risk compliance issues")
        assertEquals("sentinel", risks.targetRoute)
        assertEquals(AegisModule.SENTINEL, risks.module)
        assertFalse(risks.requiresConfirmation)

        val report = VoiceIntentEngine.parse("Generate a compliance report")
        assertEquals("vault", report.targetRoute)
        assertEquals(AegisModule.VAULT, report.module)
        assertTrue(report.requiresConfirmation)

        val changes = VoiceIntentEngine.parse("Check regulatory changes")
        assertEquals("regulus", changes.targetRoute)
        assertEquals(AegisModule.REGULUS, changes.module)
        assertTrue(changes.requiresConfirmation)
    }

    @Test
    fun routesAllTwelveModulesViaExplicitNavigation() {
        for (mod in AegisModule.entries) {
            val result = VoiceIntentEngine.parse("Open ${mod.slug}")
            assertTrue("Expected command for ${mod.slug}", result.isCommand)
            assertEquals("Expected route ${mod.slug}", mod.slug, result.targetRoute)
            assertEquals(mod, result.module)
        }
    }

    @Test
    fun enforcesConfirmationOnSensitiveModules() {
        assertTrue(VoiceIntentEngine.parse("Draft a commercial lease addendum").requiresConfirmation)
        assertTrue(VoiceIntentEngine.parse("Compare Karnataka and Maharashtra rules").requiresConfirmation)
        assertTrue(VoiceIntentEngine.parse("Run nexus automation workflow").requiresConfirmation)
    }

    @Test
    fun fallsBackToAssistantForGeneralRegulatoryQuestions() {
        val result = VoiceIntentEngine.parse("What is the penalty for late GSTR-3B filing?")
        assertFalse(result.isCommand)
        assertNull(result.targetRoute)
        assertNull(result.module)
        assertFalse(result.requiresConfirmation)
    }

    @Test
    fun handlesNotificationsOracleAndGenesisCommands() {
        assertEquals("notifications", VoiceIntentEngine.parse("Show unread notifications").targetRoute)
        assertEquals("oracle", VoiceIntentEngine.parse("Check GST threshold eligibility").targetRoute)
        assertEquals("genesis", VoiceIntentEngine.parse("Onboard a new company").targetRoute)
        assertEquals("overview", VoiceIntentEngine.parse("Go to dashboard").targetRoute)
    }

    @Test
    fun handlesEmptyInputGracefully() {
        val empty = VoiceIntentEngine.parse("   ")
        assertFalse(empty.isCommand)
        assertNotNull(empty.spokenAcknowledgement)
        assertTrue(empty.spokenAcknowledgement.isNotBlank())
    }

    @Test
    fun classifiesConfirmationRepliesIncludingHindiWords() {
        assertEquals("confirm", VoiceIntentEngine.isConfirmationReply("yes"))
        assertEquals("confirm", VoiceIntentEngine.isConfirmationReply("haan proceed"))
        assertEquals("confirm", VoiceIntentEngine.isConfirmationReply("Go ahead please"))
        assertEquals("cancel", VoiceIntentEngine.isConfirmationReply("cancel"))
        assertEquals("cancel", VoiceIntentEngine.isConfirmationReply("nahi stop"))
        assertEquals("unknown", VoiceIntentEngine.isConfirmationReply("tell me more"))
    }

    @Test
    fun sanitizesMarkdownLinksUrlsAndCodeBlocksForSpeech() {
        val raw = """
            # Compliance Summary
            Check **GST** details at [GST Portal](https://www.gst.gov.in/) or `GSTR-3B`.
            ```json
            {"ignored": true}
            ```
        """.trimIndent()
        val spoken = VoiceIntentEngine.sanitizeForSpeech(raw)
        assertFalse(spoken.contains("https://"))
        assertFalse(spoken.contains("**"))
        assertFalse(spoken.contains("ignored"))
        assertTrue(spoken.contains("Compliance Summary"))
        assertTrue(spoken.contains("GST Portal"))
        assertTrue(spoken.contains("GSTR-3B"))
    }
}
