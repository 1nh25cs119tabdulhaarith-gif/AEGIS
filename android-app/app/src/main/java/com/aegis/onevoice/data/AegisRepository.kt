package com.aegis.onevoice.data

import com.aegis.onevoice.core.compliance.ComplianceEngine
import com.aegis.onevoice.core.documents.PreparedDocumentPayload
import com.aegis.onevoice.core.model.AuditEventRecord
import com.aegis.onevoice.core.model.CaseDocumentRecord
import com.aegis.onevoice.core.model.DeadlineRecord
import com.aegis.onevoice.core.model.OrganisationRecord
import com.aegis.onevoice.core.model.PendingSyncAction
import com.aegis.onevoice.core.model.RegulusPolicyRecord
import com.aegis.onevoice.core.model.RegulatoryUpdateItem
import com.aegis.onevoice.core.model.UserSession
import com.aegis.onevoice.core.model.VeritasCaseRecord
import com.aegis.onevoice.core.model.WorkspaceSnapshot
import com.aegis.onevoice.core.network.AegisApiService
import com.aegis.onevoice.core.network.AegisNetworkFactory
import com.aegis.onevoice.core.network.AegisStreamClient
import com.aegis.onevoice.core.network.AssistantRequest
import com.aegis.onevoice.core.network.AssistantStreamEvent
import com.aegis.onevoice.core.network.AtlasCompareRequest
import com.aegis.onevoice.core.network.AtlasCompareResponse
import com.aegis.onevoice.core.network.ConversationRequest
import com.aegis.onevoice.core.network.ConversationResponse
import com.aegis.onevoice.core.network.GenesisExtractRequest
import com.aegis.onevoice.core.network.GenesisExtractResponse
import com.aegis.onevoice.core.network.HealthResponse
import com.aegis.onevoice.core.network.HistoryItemDto
import com.aegis.onevoice.core.network.RegulusMonitorRequest
import com.aegis.onevoice.core.network.RegulusMonitorResponse
import com.aegis.onevoice.core.network.RegulusResearchRequest
import com.aegis.onevoice.core.network.RegulusResearchResponse
import com.aegis.onevoice.core.network.ScribeDraftRequest
import com.aegis.onevoice.core.network.ScribeDraftResponse
import com.aegis.onevoice.core.network.VeritasExtractRequest
import com.aegis.onevoice.core.network.VeritasExtractResponse
import com.aegis.onevoice.core.network.VoiceTranscribeRequest
import com.aegis.onevoice.core.network.VoiceTranscribeResponse
import com.aegis.onevoice.core.offline.OfflineQueueLogic
import com.aegis.onevoice.core.offline.OfflineSyncStore
import com.aegis.onevoice.core.security.SecureStorage
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.tasks.await
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import java.util.UUID

@Serializable
private data class QueuedDeadlinePayload(
    val title: String,
    val authority: String,
    val jurisdiction: String,
    val dueDate: String,
    val deadlineType: String = "target",
    val notes: String = "",
)

@Serializable
private data class QueuedPolicyUpdatePayload(
    val policyId: String,
    val status: String,
    val nextReviewDate: String,
    val summary: String,
)

/**
 * Single source of truth connecting the Android app to the EXISTING AEGIS Firestore DB
 * (`ai-studio-e4aeb5f8-f19c-46f0-8c3a-2e398d045bad`), the existing Express API (`/server.ts`),
 * and encrypted offline storage with a queued mutation log.
 */
class AegisRepository(
    private val storage: SecureStorage,
    val offlineStore: OfflineSyncStore,
    private val httpClient: OkHttpClient,
) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private fun api(): AegisApiService = AegisNetworkFactory.createApiService(storage, httpClient)
    private fun streamClient(): AegisStreamClient = AegisStreamClient(httpClient, storage)

    fun loadCachedOrDemoSnapshot(): WorkspaceSnapshot =
        offlineStore.loadSnapshot()?.copy(
            dataSource = "offline_cache",
            syncWarning = if (OfflineQueueLogic.isSnapshotStale(offlineStore.loadSnapshot()?.lastSyncedAtEpochMs ?: 0L)) {
                "Showing cached data (stale — pull to refresh when online)."
            } else {
                "Showing encrypted offline cache."
            }
        ) ?: buildDemoPreviewSnapshot()

    suspend fun syncWorkspace(session: UserSession): WorkspaceSnapshot {
        val db = FirebaseBootstrap.firestoreOrNull()
        if (session.isDemoPreview || db == null) {
            return offlineStore.loadSnapshot() ?: buildDemoPreviewSnapshot()
        }

        return runCatching {
            val isAdmin = session.isPlatformAdmin
            val uid = session.uid

            val orgs = fetchOrganisations(db, uid, isAdmin)
            val cases = fetchCases(db, uid, isAdmin)
            val docs = fetchAllDocuments(db, uid, isAdmin)
            val policies = fetchPolicies(db, uid, isAdmin)
            val deadlines = fetchDeadlines(db, uid, isAdmin)
            val updates = fetchRegulatoryUpdates(db, uid, isAdmin)
            val audits = fetchSystemAudits(db, uid, isAdmin)

            val snap = WorkspaceSnapshot(
                organisations = orgs,
                cases = cases,
                documents = docs,
                policies = policies,
                deadlines = deadlines,
                regulatoryUpdates = updates,
                auditLogs = audits,
                lastSyncedAtEpochMs = System.currentTimeMillis(),
                dataSource = "firestore_live",
                syncWarning = null,
            )
            offlineStore.saveSnapshot(snap)
            snap
        }.getOrElse { err ->
            val cached = offlineStore.loadSnapshot()
            (cached ?: buildDemoPreviewSnapshot()).copy(
                dataSource = "offline_cache",
                syncWarning = "Live sync unavailable (${err.message?.take(80)}). Showing cached records."
            )
        }
    }

    private suspend fun fetchOrganisations(db: FirebaseFirestore, uid: String, isAdmin: Boolean): List<OrganisationRecord> {
        val q: Query = if (isAdmin) db.collection("organisations").limit(25)
        else db.collection("organisations").whereEqualTo("ownerId", uid).limit(25)
        return q.get().await().documents.map { d ->
            OrganisationRecord(
                id = d.id,
                ownerId = d.getString("ownerId").orEmpty(),
                name = d.getString("name").orEmpty(),
                jurisdiction = d.getString("jurisdiction").orEmpty(),
                industry = d.getString("industry").orEmpty(),
                state = d.getString("state").orEmpty(),
                entityType = d.getString("entityType").orEmpty(),
                annualTurnoverInr = d.getDouble("annualTurnoverInr") ?: 0.0,
                employeeCount = (d.getLong("employeeCount") ?: 0L).toInt(),
                exportsGoods = d.getBoolean("exportsGoods") ?: false,
                handlesFood = d.getBoolean("handlesFood") ?: false,
                hasPhysicalPremises = d.getBoolean("hasPhysicalPremises") ?: true,
                deadlineAlertDays = (d.getLong("deadlineAlertDays") ?: 14L).toInt(),
            )
        }
    }

    private suspend fun fetchCases(db: FirebaseFirestore, uid: String, isAdmin: Boolean): List<VeritasCaseRecord> {
        val q: Query = if (isAdmin) db.collection("veritas_cases").limit(100)
        else db.collection("veritas_cases").whereEqualTo("ownerId", uid).limit(100)
        return q.get().await().documents.map { d ->
            VeritasCaseRecord(
                id = d.id,
                ownerId = d.getString("ownerId").orEmpty(),
                orgId = d.getString("orgId"),
                caseNumber = d.getString("caseNumber") ?: d.id,
                title = d.getString("title") ?: "Untitled Case",
                category = d.getString("category") ?: "location_mismatch",
                dataOrigin = d.getString("dataOrigin") ?: "real",
                severity = d.getString("severity") ?: "medium",
                status = d.getString("status") ?: "Pending",
                entityName = d.getString("entityName").orEmpty(),
                claimField = d.getString("claimField") ?: "Claim",
                claimValue = d.getString("claimValue").orEmpty(),
                claimSource = d.getString("claimSource").orEmpty(),
                claimExcerpt = d.getString("claimExcerpt").orEmpty(),
                evidenceField = d.getString("evidenceField") ?: "Evidence",
                evidenceValue = d.getString("evidenceValue").orEmpty(),
                evidenceSource = d.getString("evidenceSource").orEmpty(),
                evidenceExcerpt = d.getString("evidenceExcerpt").orEmpty(),
                neutralFinding = d.getString("neutralFinding").orEmpty(),
                uploadDate = d.getString("uploadDate").orEmpty(),
                expiryDate = d.getString("expiryDate").orEmpty(),
                referenceDate = d.getString("referenceDate").orEmpty(),
                validityStatus = d.getString("validityStatus") ?: "not_applicable",
                daysDelta = (d.getLong("daysDelta") ?: 0L).toInt(),
                documentName = d.getString("documentName").orEmpty(),
                documentVersion = (d.getLong("documentVersion") ?: 1L).toInt(),
                supportingDocsCount = (d.getLong("supportingDocsCount") ?: 0L).toInt(),
                resolutionCount = (d.getLong("resolutionCount") ?: 0L).toInt(),
                isApproved = d.getBoolean("isApproved") ?: false,
                approvedByUid = d.getString("approvedByUid").orEmpty(),
                approvedByName = d.getString("approvedByName").orEmpty(),
                updatedAtEpochMs = d.getTimestamp("updatedAt")?.toDate()?.time ?: 0L,
            )
        }.sortedByDescending { it.updatedAtEpochMs }
    }

    private suspend fun fetchAllDocuments(db: FirebaseFirestore, uid: String, isAdmin: Boolean): List<CaseDocumentRecord> {
        val q: Query = if (isAdmin) db.collectionGroup("documents").limit(150)
        else db.collectionGroup("documents").whereEqualTo("ownerId", uid).limit(150)
        return q.get().await().documents.map { d ->
            CaseDocumentRecord(
                id = d.id,
                caseId = d.getString("caseId").orEmpty(),
                ownerId = d.getString("ownerId").orEmpty(),
                fileName = d.getString("fileName").orEmpty(),
                mimeType = d.getString("mimeType").orEmpty(),
                fileSize = d.getLong("fileSize") ?: 0L,
                docRole = d.getString("docRole") ?: "supporting_resolution",
                version = (d.getLong("version") ?: 1L).toInt(),
                uploadDate = d.getString("uploadDate").orEmpty(),
                expiryDate = d.getString("expiryDate").orEmpty(),
                extractedLocation = d.getString("extractedLocation").orEmpty(),
                extractedExcerpt = d.getString("extractedExcerpt").orEmpty(),
                extractionMethod = d.getString("extractionMethod") ?: "deterministic_parser",
                sha256 = d.getString("sha256").orEmpty(),
                createdAtEpochMs = d.getTimestamp("createdAt")?.toDate()?.time ?: 0L,
            )
        }.sortedByDescending { it.createdAtEpochMs }
    }

    private suspend fun fetchPolicies(db: FirebaseFirestore, uid: String, isAdmin: Boolean): List<RegulusPolicyRecord> {
        val q: Query = if (isAdmin) db.collection("regulus_policies").limit(50)
        else db.collection("regulus_policies").whereEqualTo("ownerId", uid).limit(50)
        return q.get().await().documents.map { d ->
            RegulusPolicyRecord(
                id = d.id,
                ownerId = d.getString("ownerId").orEmpty(),
                code = d.getString("code").orEmpty(),
                title = d.getString("title").orEmpty(),
                jurisdiction = d.getString("jurisdiction").orEmpty(),
                state = d.getString("state").orEmpty(),
                industry = d.getString("industry") ?: "General",
                category = d.getString("category") ?: "Compliance",
                status = d.getString("status") ?: "Under Review",
                requirementType = d.getString("requirementType") ?: "mandatory",
                sourceUrl = d.getString("sourceUrl").orEmpty(),
                lastCheckedDate = d.getString("lastCheckedDate").orEmpty(),
                nextReviewDate = d.getString("nextReviewDate").orEmpty(),
                summary = d.getString("summary").orEmpty(),
                dataOrigin = d.getString("dataOrigin") ?: "real",
            )
        }
    }

    private suspend fun fetchDeadlines(db: FirebaseFirestore, uid: String, isAdmin: Boolean): List<DeadlineRecord> {
        val q: Query = if (isAdmin) db.collection("compliance_deadlines").limit(80)
        else db.collection("compliance_deadlines").whereEqualTo("ownerId", uid).limit(80)
        return q.get().await().documents.map { d ->
            DeadlineRecord(
                id = d.id,
                ownerId = d.getString("ownerId").orEmpty(),
                title = d.getString("title").orEmpty(),
                authority = d.getString("authority").orEmpty(),
                jurisdiction = d.getString("jurisdiction").orEmpty(),
                dueDate = d.getString("dueDate").orEmpty(),
                deadlineType = d.getString("deadlineType") ?: "verified",
                status = d.getString("status") ?: "open",
                notes = d.getString("notes").orEmpty(),
                sourceUrl = d.getString("sourceUrl").orEmpty(),
                dataOrigin = d.getString("dataOrigin") ?: "real",
            )
        }.sortedBy { it.dueDate }
    }

    private suspend fun fetchRegulatoryUpdates(db: FirebaseFirestore, uid: String, isAdmin: Boolean): List<RegulatoryUpdateItem> {
        val q: Query = if (isAdmin) db.collection("regulatory_updates").limit(40)
        else db.collection("regulatory_updates").whereEqualTo("ownerId", uid).limit(40)
        return q.get().await().documents.map { d ->
            RegulatoryUpdateItem(
                id = d.id,
                title = d.getString("title").orEmpty(),
                authority = d.getString("authority").orEmpty(),
                jurisdiction = d.getString("jurisdiction").orEmpty(),
                changeType = d.getString("changeType") ?: "circular",
                publicationDate = d.getString("publicationDate").orEmpty(),
                summary = d.getString("summary").orEmpty(),
                sourceUrl = d.getString("sourceUrl").orEmpty(),
                confidence = d.getString("confidence") ?: "medium",
                humanVerificationStatus = d.getString("humanVerificationStatus") ?: "pending_human_review",
                dataOrigin = d.getString("dataOrigin") ?: "real",
            )
        }
    }

    private suspend fun fetchSystemAudits(db: FirebaseFirestore, uid: String, isAdmin: Boolean): List<AuditEventRecord> {
        val q: Query = if (isAdmin) db.collection("system_audit_logs").limit(60)
        else db.collection("system_audit_logs").whereEqualTo("ownerId", uid).limit(60)
        return q.get().await().documents.map { d ->
            AuditEventRecord(
                id = d.id,
                category = d.getString("category").orEmpty(),
                module = d.getString("module").orEmpty(),
                action = d.getString("action").orEmpty(),
                actorName = d.getString("actorName").orEmpty(),
                actorRole = d.getString("actorRole").orEmpty(),
                entityRef = d.getString("entityRef").orEmpty(),
                details = d.getString("details").orEmpty(),
                timestampEpochMs = d.getTimestamp("createdAt")?.toDate()?.time ?: 0L,
            )
        }.sortedByDescending { it.timestampEpochMs }
    }

    /**
     * Creates a deadline directly in Firestore when signed in & online,
     * OR queues it visibly in the encrypted offline pending queue (never faking server sync!).
     */
    suspend fun createDeadline(
        session: UserSession,
        title: String,
        authority: String,
        jurisdiction: String,
        dueDate: String,
        notes: String = "",
    ): String {
        val db = FirebaseBootstrap.firestoreOrNull()
        val id = "dl-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(6)}"
        if (!session.isDemoPreview && db != null) {
            val res = runCatching {
                db.collection("compliance_deadlines").document(id).set(
                    mapOf(
                        "ownerId" to session.uid,
                        "title" to title.trim().take(160),
                        "authority" to authority.trim().take(140),
                        "jurisdiction" to jurisdiction.trim().take(120),
                        "dueDate" to dueDate.trim().take(32),
                        "deadlineType" to "target",
                        "status" to "open",
                        "notes" to notes.trim().take(800),
                        "dataOrigin" to "real",
                        "createdAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp(),
                    )
                ).await()
            }
            if (res.isSuccess) return "Saved to AEGIS Firestore."
        }
        offlineStore.enqueue(
            PendingSyncAction(
                id = id,
                actionType = "create_deadline",
                payloadJson = json.encodeToString(
                    QueuedDeadlinePayload(title, authority, jurisdiction, dueDate, "target", notes)
                ),
                label = "Create deadline: $title ($dueDate)"
            )
        )
        return "Queued offline — will sync to server when signed in and online."
    }

    suspend fun createOrganisation(
        session: UserSession,
        org: OrganisationRecord,
    ): String {
        val db = FirebaseBootstrap.firestoreOrNull()
        val id = "org-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(6)}"
        if (!session.isDemoPreview && db != null) {
            val res = runCatching {
                db.collection("organisations").document(id).set(
                    mapOf(
                        "ownerId" to session.uid,
                        "name" to org.name.trim().take(160),
                        "jurisdiction" to org.jurisdiction.trim().ifBlank { "India (${org.state})" }.take(120),
                        "industry" to org.industry.trim().ifBlank { "General Commercial" }.take(120),
                        "state" to org.state.trim().take(80),
                        "entityType" to org.entityType.trim().take(60),
                        "annualTurnoverInr" to org.annualTurnoverInr.coerceAtLeast(0.0),
                        "employeeCount" to org.employeeCount.coerceAtLeast(0),
                        "exportsGoods" to org.exportsGoods,
                        "handlesFood" to org.handlesFood,
                        "hasPhysicalPremises" to org.hasPhysicalPremises,
                        "createdAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp(),
                    )
                ).await()
            }
            if (res.isSuccess) return "Organisation saved to shared AEGIS Firestore."
        }
        return "Sign in with Google + configure google-services.json to persist organisations to Firestore."
    }

    /**
     * Reviews a VERITAS case (strictly gated to verified platform admin matching firestore.rules).
     */
    suspend fun submitAdminCaseDecision(
        session: UserSession,
        caseItem: VeritasCaseRecord,
        decision: String, // Resolved | Rejected | Needs More Evidence
    ): Result<String> = runCatching {
        require(session.isPlatformAdmin && session.emailVerified) {
            "Only an authorized verified reviewer/admin can approve, reject, or request evidence."
        }
        val db = FirebaseBootstrap.firestoreOrNull()
            ?: error("Firebase is not configured yet.")
        val approved = decision == "Resolved"
        db.collection("veritas_cases").document(caseItem.id).update(
            mapOf(
                "status" to decision,
                "isApproved" to approved,
                "approvedByUid" to if (approved) session.uid else "",
                "approvedByName" to if (approved) session.displayName else "",
                "updatedAt" to FieldValue.serverTimestamp(),
            )
        ).await()
        "Decision '$decision' recorded on ${caseItem.caseNumber}."
    }

    suspend fun flushPendingQueue(session: UserSession): Int {
        if (session.isDemoPreview) return 0
        val db = FirebaseBootstrap.firestoreOrNull() ?: return 0
        var queue = offlineStore.loadPendingQueue()
        val succeeded = mutableSetOf<String>()

        for (item in queue) {
            val result = runCatching {
                when (item.actionType) {
                    "create_deadline" -> {
                        val p = json.decodeFromString<QueuedDeadlinePayload>(item.payloadJson)
                        db.collection("compliance_deadlines").document(item.id).set(
                            mapOf(
                                "ownerId" to session.uid,
                                "title" to p.title.take(160),
                                "authority" to p.authority.take(140),
                                "jurisdiction" to p.jurisdiction.take(120),
                                "dueDate" to p.dueDate.take(32),
                                "deadlineType" to p.deadlineType,
                                "status" to "open",
                                "notes" to p.notes.take(800),
                                "dataOrigin" to "real",
                                "createdAt" to FieldValue.serverTimestamp(),
                                "updatedAt" to FieldValue.serverTimestamp(),
                            )
                        ).await()
                    }
                    "update_policy_status" -> {
                        val p = json.decodeFromString<QueuedPolicyUpdatePayload>(item.payloadJson)
                        db.collection("regulus_policies").document(p.policyId).update(
                            mapOf(
                                "status" to p.status,
                                "nextReviewDate" to p.nextReviewDate,
                                "summary" to p.summary.take(800),
                                "updatedAt" to FieldValue.serverTimestamp(),
                            )
                        ).await()
                    }
                }
            }
            if (result.isSuccess) {
                succeeded += item.id
            } else {
                queue = OfflineQueueLogic.markAttemptFailed(
                    queue, item.id, result.exceptionOrNull()?.message ?: "Sync failed"
                )
            }
        }
        val remaining = OfflineQueueLogic.removeSucceeded(queue, succeeded)
        offlineStore.savePendingQueue(remaining)
        return succeeded.size
    }

    // --- Existing Express API Wrappers ---
    suspend fun checkBackendHealth(): Result<HealthResponse> = runCatching { api().health() }

    suspend fun extractDocument(payload: PreparedDocumentPayload): Result<VeritasExtractResponse> =
        runCatching {
            api().extractDocument(
                VeritasExtractRequest(
                    fileName = payload.fileName,
                    mimeType = payload.mimeType,
                    base64Data = payload.base64Data,
                )
            )
        }

    suspend fun runRegulusMonitor(states: List<String>, industries: List<String>): Result<RegulusMonitorResponse> =
        runCatching {
            api().runRegulusMonitor(
                RegulusMonitorRequest(states = states, industries = industries, useSearchGrounding = false)
            )
        }

    suspend fun runRegulusResearch(query: String, state: String, industry: String): Result<RegulusResearchResponse> =
        runCatching {
            api().runRegulusResearch(RegulusResearchRequest(query = query, state = state, industry = industry))
        }

    suspend fun transcribeVoice(base64Audio: String, langCode: String, langName: String): Result<VoiceTranscribeResponse> =
        runCatching {
            api().transcribeVoice(
                VoiceTranscribeRequest(
                    base64Audio = base64Audio,
                    mimeType = "audio/mp4",
                    languageCode = langCode,
                    languageName = langName
                )
            )
        }

    suspend fun extractGenesis(text: String, langCode: String): Result<GenesisExtractResponse> =
        runCatching { api().extractGenesis(GenesisExtractRequest(text, langCode)) }

    suspend fun compareStates(primary: String, target: String, industry: String): Result<AtlasCompareResponse> =
        runCatching { api().compareStates(AtlasCompareRequest(primary, target, industry)) }

    suspend fun draftDocument(draftType: String, entityName: String, state: String, notes: String): Result<ScribeDraftResponse> =
        runCatching { api().generateDraft(ScribeDraftRequest(draftType, entityName, state, notes)) }

    suspend fun conversation(
        message: String,
        langCode: String,
        langName: String,
        workspaceSummary: String,
        history: List<HistoryItemDto>,
    ): Result<ConversationResponse> = runCatching {
        api().conversation(ConversationRequest(message, langCode, langName, workspaceSummary, history))
    }

    fun streamAssistant(
        question: String,
        activeModule: String,
        orgScopeLabel: String,
        workspaceContext: String,
        history: List<HistoryItemDto>,
        useWebSearch: Boolean = false,
    ): Flow<AssistantStreamEvent> = streamClient().streamAssistant(
        AssistantRequest(
            question = question,
            activeModule = activeModule,
            orgScopeLabel = orgScopeLabel,
            workspaceContext = workspaceContext,
            history = history,
            useWebSearch = useWebSearch,
            detailMode = "concise",
        )
    )

    companion object {
        /**
         * Clearly labeled demo preview snapshot matching the web app's demo cases when offline
         * or before Google Sign-In / google-services.json setup. Never labeled as real verified data.
         */
        fun buildDemoPreviewSnapshot(): WorkspaceSnapshot {
            val today = ComplianceEngine.todayUtcIso()
            return WorkspaceSnapshot(
                organisations = listOf(
                    OrganisationRecord(
                        id = "demo-org-1",
                        name = "AEGIS Demo Enterprise Pvt. Ltd.",
                        jurisdiction = "India (Karnataka)",
                        industry = "SaaS & Commercial",
                        state = "Karnataka",
                        entityType = "private_limited",
                        annualTurnoverInr = 12_000_000.0,
                        employeeCount = 24,
                        exportsGoods = true,
                        hasPhysicalPremises = true,
                    )
                ),
                cases = listOf(
                    VeritasCaseRecord(
                        id = "demo-vrt-001",
                        caseNumber = "VRT-2026-001",
                        title = "Karnataka vs Maharashtra location mismatch",
                        category = "location_mismatch",
                        dataOrigin = "demo",
                        severity = "high",
                        status = "Pending",
                        entityName = "AEGIS Demo Enterprise Pvt. Ltd.",
                        claimField = "Registered State",
                        claimValue = "Karnataka",
                        claimSource = "Master Entity Registry",
                        evidenceField = "Premises State",
                        evidenceValue = "Maharashtra",
                        evidenceSource = "commercial_lease.pdf",
                        neutralFinding = "Master Entity Registry states Karnataka while commercial lease lists Maharashtra. Corroborating evidence required before resolution.",
                        referenceDate = today,
                        documentName = "commercial_lease.pdf",
                    ),
                    VeritasCaseRecord(
                        id = "demo-vrt-002",
                        caseNumber = "VRT-2026-002",
                        title = "Expired trade license renewal required",
                        category = "expired_document",
                        dataOrigin = "demo",
                        severity = "high",
                        status = "Pending",
                        entityName = "AEGIS Demo Enterprise Pvt. Ltd.",
                        expiryDate = "2025-12-31",
                        referenceDate = today,
                        validityStatus = "expired",
                        daysDelta = -362,
                        documentName = "trade_license_2025.pdf",
                        neutralFinding = "trade_license_2025.pdf expired prior to evaluation date $today. Upload valid renewal evidence for human review.",
                    ),
                    VeritasCaseRecord(
                        id = "demo-vrt-003",
                        caseNumber = "VRT-2026-003",
                        title = "GST branch-code discrepancy",
                        category = "identity_conflict",
                        dataOrigin = "demo",
                        severity = "medium",
                        status = "Under Review",
                        entityName = "AEGIS Demo Enterprise Pvt. Ltd.",
                        claimValue = "KA-BLR-01",
                        evidenceValue = "KA-BLR-02",
                        neutralFinding = "Awaiting authorized human reviewer approval for GST branch-code alignment.",
                        supportingDocsCount = 1,
                        resolutionCount = 1,
                        referenceDate = today,
                    ),
                ),
                policies = listOf(
                    RegulusPolicyRecord(
                        id = "demo-reg-101",
                        code = "REG-IN-101",
                        title = "Registered Office & Commercial Lease Alignment",
                        jurisdiction = "India (Karnataka)",
                        status = "Attention Needed",
                        nextReviewDate = "2027-01-15",
                        summary = "Ensure registered office records align with executed lease agreements.",
                        dataOrigin = "demo",
                    ),
                    RegulusPolicyRecord(
                        id = "demo-reg-204",
                        code = "REG-IN-204",
                        title = "Statutory Trade Licence Validity & Renewal",
                        jurisdiction = "India (Karnataka)",
                        status = "Attention Needed",
                        nextReviewDate = "2026-12-30",
                        summary = "Verify annual municipal trade licence renewal prior to expiry.",
                        dataOrigin = "demo",
                    ),
                ),
                deadlines = listOf(
                    DeadlineRecord(
                        id = "demo-dl-1",
                        title = "Renew Karnataka Commercial Lease Addendum",
                        authority = "Commercial Landlord / Sub-Registrar",
                        jurisdiction = "Karnataka",
                        dueDate = "2026-12-26",
                        deadlineType = "verified",
                        status = "open",
                        notes = "Demo preview record — upload proof before marking completed.",
                        dataOrigin = "demo",
                    ),
                    DeadlineRecord(
                        id = "demo-dl-2",
                        title = "Quarterly GST GSTR-3B & Reconciliation",
                        authority = "CBIC / GST Portal",
                        jurisdiction = "Central",
                        dueDate = "2027-01-20",
                        deadlineType = "target",
                        status = "open",
                        dataOrigin = "demo",
                    ),
                ),
                regulatoryUpdates = listOf(
                    RegulatoryUpdateItem(
                        id = "demo-upd-1",
                        title = "Preview Mode — Connect online to fetch live RBI, SEBI & PIB circulars",
                        authority = "AEGIS Live Monitor",
                        jurisdiction = "India",
                        changeType = "circular",
                        publicationDate = today,
                        summary = "Tap 'Run Live Monitor' in REGULUS to retrieve real official government RSS updates.",
                        dataOrigin = "demo",
                    )
                ),
                lastSyncedAtEpochMs = 0L,
                dataSource = "demo_preview",
                syncWarning = "Demo Preview — Sign in with Google to sync shared real records with the web app.",
            )
        }
    }
}
