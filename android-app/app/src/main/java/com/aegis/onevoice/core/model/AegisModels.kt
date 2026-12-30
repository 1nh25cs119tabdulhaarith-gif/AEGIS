package com.aegis.onevoice.core.model

import kotlinx.serialization.Serializable

/**
 * The 12 preserved AEGIS Regulatory Intelligence OS modules, matching the web platform 1:1.
 */
@Serializable
enum class AegisModule(
    val slug: String,
    val number: String,
    val displayName: String,
    val subtitle: String,
    val category: String,
    val accentHex: Long,
    val description: String,
) {
    REGULUS(
        "regulus", "01", "REGULUS", "Regulatory Intelligence", "Regulations", 0xFF2563EB,
        "Live RBI, SEBI & PIB monitoring, grounded research, and statutory policy tracker."
    ),
    VERITAS(
        "veritas", "02", "VERITAS", "Evidence Intelligence", "Risk", 0xFFEAB308,
        "Cross-check claims against documents, detect contradictions, and manage human approvals."
    ),
    SCRIBE(
        "scribe", "03", "SCRIBE", "Document Intelligence", "Documents", 0xFFF26B1D,
        "Generate grounded compliance letters, addendums, and checklists with strict placeholders."
    ),
    ATLAS(
        "atlas", "04", "ATLAS", "Expansion Intelligence", "Regulations", 0xFF10B981,
        "Compare regulatory rules across Indian states and plan document reuse pathways."
    ),
    CHRONOS(
        "chronos", "05", "CHRONOS", "Deadline Intelligence", "Workflows", 0xFF8B5CF6,
        "Track statutory due dates, overdue alerts, and renewals in Asia/Kolkata & UTC."
    ),
    SENTINEL(
        "sentinel", "06", "SENTINEL", "Risk Intelligence", "Risk", 0xFFE11D48,
        "Unified risk register linking VERITAS evidence, REGULUS policies, and CHRONOS deadlines."
    ),
    ORACLE(
        "oracle", "07", "ORACLE", "Eligibility Intelligence", "Regulations", 0xFF38BDF8,
        "Deterministic Indian registration applicability rules (GST, FSSAI, EPF, ESI, PT)."
    ),
    NEXUS(
        "nexus", "08", "NEXUS", "Workflow Intelligence", "Workflows", 0xFFEC4899,
        "Multi-stage compliance workflows, dependencies, and cross-module automation queue."
    ),
    LEXICON(
        "lexicon", "09", "LEXICON", "Voice Intelligence", "Workflows", 0xFFF0491F,
        "Voice-first assistant in English and 7 Indian languages with real waveform and command gates."
    ),
    PRISM(
        "prism", "10", "PRISM", "Analytical Intelligence", "Risk", 0xFF94A3B8,
        "Transparent real-only readiness formulas, evidence coverage, and posture analytics."
    ),
    VAULT(
        "vault", "11", "VAULT", "Document Vault", "Documents", 0xFFE2E8F0,
        "Versioned document metadata, SHA-256 integrity hashes, camera capture, and exports."
    ),
    GENESIS(
        "genesis", "12", "GENESIS", "Business Onboarding", "Documents", 0xFF3B82F6,
        "Onboard organisations via voice, free-text AI extraction, or structured form."
    );

    companion object {
        fun fromSlug(slug: String?): AegisModule? =
            entries.firstOrNull { it.slug.equals(slug?.trim(), ignoreCase = true) }
    }
}

@Serializable
data class LanguageOption(
    val code: String,
    val label: String,
    val nativeLabel: String,
)

val INDIAN_LANGUAGES: List<LanguageOption> = listOf(
    LanguageOption("en-IN", "English (India)", "English"),
    LanguageOption("hi-IN", "Hindi", "हिन्दी"),
    LanguageOption("kn-IN", "Kannada", "ಕನ್ನಡ"),
    LanguageOption("te-IN", "Telugu", "తెలుగు"),
    LanguageOption("ta-IN", "Tamil", "தமிழ்"),
    LanguageOption("ml-IN", "Malayalam", "മലയാളം"),
    LanguageOption("mr-IN", "Marathi", "मराठी"),
    LanguageOption("bn-IN", "Bengali", "বাংলা"),
)

val INDIAN_STATES: List<String> = listOf(
    "Karnataka", "Maharashtra", "Delhi", "Tamil Nadu", "Telangana",
    "Gujarat", "Kerala", "West Bengal", "Rajasthan", "Uttar Pradesh",
    "Haryana", "Punjab", "Madhya Pradesh", "Odisha", "Bihar", "Assam"
)

@Serializable
enum class AegisRole(val label: String, val level: Int) {
    SUPER_ADMIN("Super Admin", 100),
    ORG_ADMIN("Organisation Admin", 80),
    COMPLIANCE_OFFICER("Compliance Officer", 60),
    REVIEWER("Reviewer", 50),
    AUDITOR("Auditor", 40),
    EMPLOYEE("Employee", 20);

    companion object {
        fun normalize(raw: String?, isPlatformAdmin: Boolean): AegisRole {
            if (isPlatformAdmin) return SUPER_ADMIN
            return when (raw?.lowercase()?.trim()) {
                "super_admin" -> SUPER_ADMIN
                "org_admin" -> ORG_ADMIN
                "compliance_officer", "analyst" -> COMPLIANCE_OFFICER
                "reviewer" -> REVIEWER
                "auditor" -> AUDITOR
                else -> EMPLOYEE
            }
        }
    }
}

@Serializable
data class UserSession(
    val uid: String,
    val email: String,
    val displayName: String,
    val emailVerified: Boolean,
    val isPlatformAdmin: Boolean,
    val role: AegisRole,
    val orgId: String? = null,
    val signedInAtEpochMs: Long,
    val expiresAtEpochMs: Long,
    val isDemoPreview: Boolean = false,
) {
    fun isExpired(nowEpochMs: Long = System.currentTimeMillis()): Boolean =
        !isDemoPreview && nowEpochMs >= expiresAtEpochMs
}

@Serializable
data class OrganisationRecord(
    val id: String,
    val ownerId: String = "",
    val name: String,
    val jurisdiction: String,
    val industry: String,
    val state: String = "",
    val entityType: String = "",
    val annualTurnoverInr: Double = 0.0,
    val employeeCount: Int = 0,
    val exportsGoods: Boolean = false,
    val handlesFood: Boolean = false,
    val hasPhysicalPremises: Boolean = true,
    val deadlineAlertDays: Int = 14,
)

@Serializable
data class VeritasCaseRecord(
    val id: String,
    val ownerId: String = "",
    val orgId: String? = null,
    val caseNumber: String,
    val title: String,
    val category: String, // location_mismatch | expired_document | identity_conflict | registration_gap
    val dataOrigin: String, // real | demo
    val severity: String, // high | medium | low
    val status: String, // Pending | Under Review | Needs More Evidence | Resolved | Rejected
    val entityName: String,
    val claimField: String = "Claim",
    val claimValue: String = "",
    val claimSource: String = "",
    val claimExcerpt: String = "",
    val evidenceField: String = "Evidence",
    val evidenceValue: String = "",
    val evidenceSource: String = "",
    val evidenceExcerpt: String = "",
    val neutralFinding: String = "",
    val uploadDate: String = "",
    val expiryDate: String = "",
    val referenceDate: String = "",
    val validityStatus: String = "not_applicable", // valid | expired | not_applicable | missing_expiry
    val daysDelta: Int = 0,
    val documentName: String = "",
    val documentVersion: Int = 1,
    val supportingDocsCount: Int = 0,
    val resolutionCount: Int = 0,
    val isApproved: Boolean = false,
    val approvedByUid: String = "",
    val approvedByName: String = "",
    val updatedAtEpochMs: Long = 0L,
)

@Serializable
data class CaseDocumentRecord(
    val id: String,
    val caseId: String,
    val ownerId: String = "",
    val fileName: String,
    val mimeType: String,
    val fileSize: Long,
    val docRole: String = "supporting_resolution",
    val version: Int = 1,
    val uploadDate: String = "",
    val expiryDate: String = "",
    val extractedLocation: String = "",
    val extractedExcerpt: String = "",
    val extractionMethod: String = "deterministic_parser",
    val sha256: String = "",
    val localUri: String? = null,
    val createdAtEpochMs: Long = 0L,
)

@Serializable
data class RegulusPolicyRecord(
    val id: String,
    val ownerId: String = "",
    val code: String,
    val title: String,
    val jurisdiction: String,
    val state: String = "",
    val industry: String = "General",
    val category: String = "Compliance",
    val status: String, // Compliant | Attention Needed | Under Review
    val requirementType: String = "mandatory",
    val sourceUrl: String = "",
    val lastCheckedDate: String = "",
    val nextReviewDate: String = "",
    val summary: String = "",
    val dataOrigin: String = "real",
)

@Serializable
data class DeadlineRecord(
    val id: String,
    val ownerId: String = "",
    val title: String,
    val authority: String,
    val jurisdiction: String,
    val dueDate: String, // YYYY-MM-DD
    val deadlineType: String = "verified", // verified | target | suggested
    val status: String = "open", // open | completed | dismissed
    val notes: String = "",
    val sourceUrl: String = "",
    val dataOrigin: String = "real",
)

@Serializable
data class RegulatoryUpdateItem(
    val id: String,
    val title: String,
    val authority: String,
    val jurisdiction: String,
    val changeType: String,
    val publicationDate: String,
    val summary: String,
    val sourceUrl: String = "",
    val confidence: String = "medium",
    val humanVerificationStatus: String = "pending_human_review",
    val dataOrigin: String = "real",
)

@Serializable
data class AuditEventRecord(
    val id: String,
    val category: String,
    val module: String,
    val action: String,
    val actorName: String,
    val actorRole: String,
    val entityRef: String,
    val details: String,
    val timestampEpochMs: Long = 0L,
)

@Serializable
data class RiskItem(
    val id: String,
    val source: String, // VERITAS | REGULUS | CHRONOS
    val severity: String, // high | medium | low
    val title: String,
    val summary: String,
    val escalationPath: String,
    val linkedEntityId: String? = null,
    val dataOrigin: String = "real",
)

@Serializable
data class NotificationItem(
    val id: String,
    val category: String, // overdue | upcoming | high_risk | regulatory | approval | workflow
    val severity: String,
    val title: String,
    val message: String,
    val targetModule: String,
    val targetEntityId: String? = null,
    val timestampIso: String,
    val isRead: Boolean = false,
    val dataOrigin: String = "real",
)

@Serializable
data class ReadinessSummary(
    val scope: String, // real_only | demo_preview
    val score: Int?,
    val excludedDemoCount: Int,
    val casesTotal: Int,
    val casesResolved: Int,
    val expiredDocsCount: Int,
    val openConflictsCount: Int,
    val policiesTotal: Int,
    val policiesCompliant: Int,
    val overdueDeadlinesCount: Int,
    val openDeadlinesCount: Int,
    val evidenceCoveragePct: Int,
    val formulaNote: String,
)

@Serializable
data class EligibilityRuleOutput(
    val id: String,
    val name: String,
    val authority: String,
    val status: String, // applicable | review | not_triggered
    val reason: String,
    val officialPortal: String,
)

@Serializable
data class ChatTurn(
    val id: String,
    val role: String, // user | assistant
    val content: String,
    val suggestedModule: String? = null,
    val model: String? = null,
    val cached: Boolean = false,
    val streaming: Boolean = false,
    val inputMode: String = "text", // text | voice | command
    val latencyMs: Long? = null,
    val timestampEpochMs: Long = System.currentTimeMillis(),
)

@Serializable
data class PendingSyncAction(
    val id: String,
    val actionType: String, // create_deadline | complete_deadline | update_policy_status | create_org
    val payloadJson: String,
    val label: String,
    val createdAtEpochMs: Long = System.currentTimeMillis(),
    val attempts: Int = 0,
    val lastError: String? = null,
)

@Serializable
data class WorkspaceSnapshot(
    val organisations: List<OrganisationRecord> = emptyList(),
    val cases: List<VeritasCaseRecord> = emptyList(),
    val documents: List<CaseDocumentRecord> = emptyList(),
    val policies: List<RegulusPolicyRecord> = emptyList(),
    val deadlines: List<DeadlineRecord> = emptyList(),
    val regulatoryUpdates: List<RegulatoryUpdateItem> = emptyList(),
    val auditLogs: List<AuditEventRecord> = emptyList(),
    val lastSyncedAtEpochMs: Long = 0L,
    val dataSource: String = "demo_preview", // firestore_live | offline_cache | demo_preview
    val syncWarning: String? = null,
)
