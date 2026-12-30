package com.aegis.onevoice.core.voice

import com.aegis.onevoice.core.model.AegisModule

data class VoiceIntentResult(
    val rawText: String,
    val targetRoute: String?, // module slug | "overview" | "vault" | "notifications" | "assistant" | null
    val module: AegisModule?,
    val label: String,
    val requiresConfirmation: Boolean,
    val spokenAcknowledgement: String,
    val isCommand: Boolean,
)

/**
 * Deterministic zero-token voice command classifier shared across LEXICON & Voice Command Drawer.
 * Sensitive or heavy actions always require explicit user confirmation (tap or "yes"/"cancel").
 */
object VoiceIntentEngine {

    val QUICK_COMMANDS: List<String> = listOf(
        "Check my compliance status",
        "Find upcoming deadlines",
        "Analyse this document",
        "Show high-risk compliance issues",
        "Generate a compliance report",
        "Check regulatory changes",
    )

    private fun normalize(text: String): String =
        text.lowercase()
            .replace(Regex("""[^\p{L}\p{N}\s'-]"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()

    fun parse(rawText: String): VoiceIntentResult {
        val clean = normalize(rawText)
        if (clean.isBlank()) {
            return VoiceIntentResult(
                rawText, null, null, "Ask AEGIS Assistant", false,
                "I did not catch that. Please speak or type your question.", false
            )
        }

        fun cmd(
            target: String,
            label: String,
            confirm: Boolean,
            ack: String,
        ) = VoiceIntentResult(
            rawText = rawText.trim(),
            targetRoute = target,
            module = AegisModule.fromSlug(target),
            label = label,
            requiresConfirmation = confirm,
            spokenAcknowledgement = ack,
            isCommand = true,
        )

        if (Regex("""\b(notification|notifications|unread alert|inbox)\b""").containsMatchIn(clean)) {
            return cmd("notifications", "Open Notification Centre", false, "Opening Notification Centre.")
        }

        if (Regex("""\b(generate|create|export|download|prepare)\b.*\b(report|pdf|excel|compliance report|audit report)\b""").containsMatchIn(clean)
            || clean.contains("compliance report")
        ) {
            return cmd(
                "vault", "Open VAULT to generate a compliance report", true,
                "This opens VAULT for report generation. Say yes or tap confirm to proceed."
            )
        }

        if (Regex("""\b(eligib|threshold|oracle|gst threshold|fssai|epf|esi)\b""").containsMatchIn(clean)) {
            return cmd("oracle", "Open ORACLE eligibility checker", false, "Opening ORACLE Eligibility Intelligence.")
        }

        if (Regex("""\b(analy[sz]e|inspect|verify|scan|review)\b.*\b(document|pdf|file|lease|licen[cs]e|evidence)\b""").containsMatchIn(clean)
            || Regex("""\b(mismatch|contradiction|trade licen[cs]e|expired doc)\b""").containsMatchIn(clean)
        ) {
            return cmd(
                "veritas", "Open VERITAS to analyse documents", true,
                "I can open VERITAS to analyse documents and contradictions. Please confirm."
            )
        }

        if (Regex("""\b(regulatory change|regulatory update|rbi|sebi|pib|circular|amendment|regulus scan)\b""").containsMatchIn(clean)) {
            return cmd(
                "regulus", "Open REGULUS live regulatory updates", true,
                "I can open REGULUS to review official RBI, SEBI, and PIB updates. Please confirm."
            )
        }

        if (Regex("""\b(draft|write|compose)\b.*\b(addendum|letter|notice|application|document|filing)\b""").containsMatchIn(clean)) {
            return cmd("scribe", "Open SCRIBE document drafter", true, "Please confirm to open SCRIBE document drafting.")
        }

        if (Regex("""\b(compare|expand|expansion)\b.*\b(state|karnataka|maharashtra|delhi|tamil nadu|gujarat|kerala)\b""").containsMatchIn(clean)) {
            return cmd("atlas", "Open ATLAS state comparison", true, "Please confirm to open ATLAS state comparison.")
        }

        if (Regex("""\b(run|trigger|start)\b.*\b(workflow|automation|nexus)\b""").containsMatchIn(clean)) {
            return cmd("nexus", "Open NEXUS workflow console", true, "Please confirm to open NEXUS workflows.")
        }

        if (Regex("""\b(deadline|deadlines|overdue|due date|upcoming|chronos)\b""").containsMatchIn(clean)) {
            return cmd("chronos", "Open CHRONOS deadlines", false, "Opening CHRONOS to view upcoming and overdue deadlines.")
        }

        if (Regex("""\b(high[- ]?risk|critical risk|risks|gaps|sentinel)\b""").containsMatchIn(clean)) {
            return cmd("sentinel", "Open SENTINEL risk register", false, "Opening SENTINEL to show high-risk compliance issues.")
        }

        if (Regex("""\b(compliance status|readiness|score|posture|prism)\b""").containsMatchIn(clean)) {
            return cmd("prism", "Open PRISM readiness analytics", false, "Opening PRISM to check your compliance readiness status.")
        }

        if (Regex("""\b(onboard|new company|new organisation|new organization|genesis)\b""").containsMatchIn(clean)) {
            return cmd("genesis", "Open GENESIS onboarding", false, "Opening GENESIS Business Onboarding.")
        }

        if (Regex("""\b(open|go to|switch to|show)\b""").containsMatchIn(clean)) {
            AegisModule.entries.forEach { mod ->
                if (clean.contains(mod.slug)) {
                    return cmd(mod.slug, "Open ${mod.displayName}", false, "Opening ${mod.displayName}.")
                }
            }
            if (clean.contains("dashboard") || clean.contains("overview") || clean.contains("home")) {
                return cmd("overview", "Open Dashboard", false, "Opening AEGIS Dashboard.")
            }
        }

        return VoiceIntentResult(rawText.trim(), null, null, "Ask AEGIS AI Assistant", false, "", false)
    }

    fun isConfirmationReply(rawText: String): String {
        val clean = normalize(rawText)
        val cancel = listOf("no", "nope", "cancel", "stop", "abort", "skip", "dismiss", "nahi")
        val confirm = listOf("yes", "yeah", "confirm", "proceed", "go ahead", "ok", "okay", "sure", "haan")
        if (cancel.any { clean == it || clean.startsWith("$it ") }) return "cancel"
        if (confirm.any { clean == it || clean.startsWith("$it ") }) return "confirm"
        return "unknown"
    }

    fun sanitizeForSpeech(markdown: String): String =
        markdown
            .replace(Regex("""```[\s\S]*?```"""), " ")
            .replace(Regex("""`([^`]+)`"""), "$1")
            .replace(Regex("""\[([^\]]+)]\([^)]+\)"""), "$1")
            .replace(Regex("""https?://\S+"""), " ")
            .replace(Regex("""^#{1,6}\s+""", RegexOption.MULTILINE), "")
            .replace(Regex("""[*_~>]+"""), " ")
            .replace(Regex("""\s{2,}"""), " ")
            .trim()
}
