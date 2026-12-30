package com.aegis.onevoice.ui

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.aegis.onevoice.core.compliance.ComplianceEngine
import com.aegis.onevoice.core.documents.DocumentHelper
import com.aegis.onevoice.core.model.AegisModule
import com.aegis.onevoice.core.model.ChatTurn
import com.aegis.onevoice.core.model.INDIAN_LANGUAGES
import com.aegis.onevoice.core.model.NotificationItem
import com.aegis.onevoice.core.model.OrganisationRecord
import com.aegis.onevoice.core.model.PendingSyncAction
import com.aegis.onevoice.core.model.ReadinessSummary
import com.aegis.onevoice.core.model.RiskItem
import com.aegis.onevoice.core.model.UserSession
import com.aegis.onevoice.core.model.VeritasCaseRecord
import com.aegis.onevoice.core.model.WorkspaceSnapshot
import com.aegis.onevoice.core.network.AssistantStreamEvent
import com.aegis.onevoice.core.network.AtlasCompareResponse
import com.aegis.onevoice.core.network.GenesisExtractResponse
import com.aegis.onevoice.core.network.HistoryItemDto
import com.aegis.onevoice.core.network.RegulusMonitorResponse
import com.aegis.onevoice.core.network.RegulusResearchResponse
import com.aegis.onevoice.core.network.ScribeDraftResponse
import com.aegis.onevoice.core.network.VeritasExtractResponse
import com.aegis.onevoice.core.voice.AndroidVoiceState
import com.aegis.onevoice.core.voice.VoiceIntentEngine
import com.aegis.onevoice.core.voice.VoiceIntentResult
import com.aegis.onevoice.di.AegisAppContainer
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AegisUiState(
    val initialized: Boolean = false,
    val session: UserSession? = null,
    val firebaseReady: Boolean = false,
    val activeOrgId: String = "all",
    val snapshot: WorkspaceSnapshot = WorkspaceSnapshot(),
    val pendingQueue: List<PendingSyncAction> = emptyList(),
    val isRefreshing: Boolean = false,
    val backendStatusText: String = "Not checked",
    val toastMessage: String? = null,

    // Derived compliance intelligence
    val risks: List<RiskItem> = emptyList(),
    val readiness: ReadinessSummary? = null,
    val notifications: List<NotificationItem> = emptyList(),
    val readNotifIds: Set<String> = emptySet(),

    // AI Assistant (streaming)
    val assistantTurns: List<ChatTurn> = emptyList(),
    val assistantStreaming: Boolean = false,
    val assistantUseWebSearch: Boolean = false,

    // Voice / LEXICON
    val voiceLanguageCode: String = "en-IN",
    val voiceAutoSpeak: Boolean = true,
    val voiceSpeechRate: Float = 1.0f,
    val voiceTurns: List<ChatTurn> = emptyList(),
    val voicePendingIntent: VoiceIntentResult? = null,
    val voiceStagedTranscript: String? = null,
    val voiceBusy: Boolean = false,

    // Document Extraction
    val docBusy: Boolean = false,
    val lastDocFileName: String? = null,
    val lastDocSha256: String? = null,
    val lastDocExtraction: VeritasExtractResponse? = null,

    // Module results
    val monitorResult: RegulusMonitorResponse? = null,
    val researchResult: RegulusResearchResponse? = null,
    val atlasResult: AtlasCompareResponse? = null,
    val scribeResult: ScribeDraftResponse? = null,
    val genesisResult: GenesisExtractResponse? = null,
    val moduleBusy: Boolean = false,
) {
    val unreadNotificationCount: Int
        get() = notifications.count { it.id !in readNotifIds }

    val activeOrganisation: OrganisationRecord?
        get() = if (activeOrgId == "all") snapshot.organisations.firstOrNull()
        else snapshot.organisations.firstOrNull { it.id == activeOrgId }
}

class AegisViewModel(
    private val container: AegisAppContainer,
    private val appContext: Context,
) : ViewModel() {

    private val _uiState = MutableStateFlow(AegisUiState())
    val uiState: StateFlow<AegisUiState> = _uiState.asStateFlow()

    val voiceState: StateFlow<AndroidVoiceState> = container.voiceManager.state
    val voiceLiveTranscript: StateFlow<String> = container.voiceManager.liveTranscript
    val voiceBars: StateFlow<List<Float>> = container.voiceManager.amplitudeBars
    val voiceError: StateFlow<String?> = container.voiceManager.errorMessage
    val isSpeechRecAvailable: Boolean get() = container.voiceManager.isSpeechRecognitionAvailable

    private var streamJob: Job? = null

    init {
        val existingSession = container.authRepository.currentSession()
        val cached = container.aegisRepository.loadCachedOrDemoSnapshot()
        val queue = container.offlineSyncStore.loadPendingQueue()
        _uiState.update {
            recomputeDerived(
                it.copy(
                    initialized = true,
                    session = existingSession,
                    firebaseReady = container.authRepository.isFirebaseReady(),
                    activeOrgId = container.secureStorage.getActiveOrgId(),
                    snapshot = cached,
                    pendingQueue = queue,
                    voiceLanguageCode = container.secureStorage.getVoiceLanguage(),
                    voiceAutoSpeak = container.secureStorage.getAutoSpeak(),
                    voiceSpeechRate = container.secureStorage.getSpeechRate(),
                )
            )
        }
        if (existingSession != null) {
            refreshWorkspace()
        }
        checkBackendHealth()
    }

    private fun recomputeDerived(state: AegisUiState): AegisUiState {
        val scopedCases = if (state.activeOrgId == "all") state.snapshot.cases
        else state.snapshot.cases.filter { it.orgId == null || it.orgId == state.activeOrgId }
        val risks = ComplianceEngine.compileRisks(scopedCases, state.snapshot.policies, state.snapshot.deadlines)
        val readiness = ComplianceEngine.computeReadiness(scopedCases, state.snapshot.policies, state.snapshot.deadlines)
        val alertDays = state.activeOrganisation?.deadlineAlertDays ?: 14
        val notifs = ComplianceEngine.generateNotifications(
            scopedCases, state.snapshot.deadlines, state.snapshot.regulatoryUpdates, alertDays
        )
        return state.copy(risks = risks, readiness = readiness, notifications = notifs)
    }

    fun clearToast() { _uiState.update { it.copy(toastMessage = null) } }
    private fun showToast(msg: String) { _uiState.update { it.copy(toastMessage = msg) } }

    // --- Auth ---
    fun signInWithGoogleToken(idToken: String) {
        viewModelScope.launch {
            container.authRepository.signInWithGoogleIdToken(idToken)
                .onSuccess { session ->
                    _uiState.update { it.copy(session = session, toastMessage = "Signed in as ${session.displayName}") }
                    container.aegisRepository.flushPendingQueue(session)
                    refreshWorkspace()
                }
                .onFailure { err -> showToast(err.message ?: "Google Sign-In failed.") }
        }
    }

    fun enterPreviewMode() {
        val demo = container.authRepository.startDemoPreviewSession()
        _uiState.update {
            recomputeDerived(
                it.copy(
                    session = demo,
                    snapshot = container.aegisRepository.loadCachedOrDemoSnapshot(),
                    toastMessage = "Entered Demo Preview mode (offline/sample data)."
                )
            )
        }
    }

    fun signOut() {
        streamJob?.cancel()
        container.voiceManager.stopSpeaking()
        container.authRepository.signOut()
        _uiState.update { it.copy(session = null, assistantTurns = emptyList(), voiceTurns = emptyList()) }
    }

    fun selectOrganisation(orgId: String) {
        container.secureStorage.saveActiveOrgId(orgId)
        _uiState.update { recomputeDerived(it.copy(activeOrgId = orgId)) }
    }

    fun updateApiBaseUrl(url: String) {
        container.secureStorage.saveApiBaseUrlOverride(url)
        showToast("Backend URL updated. Checking health...")
        checkBackendHealth()
    }

    fun getEffectiveApiBaseUrl(): String =
        container.secureStorage.getApiBaseUrlOverride() ?: com.aegis.onevoice.BuildConfig.AEGIS_API_BASE_URL

    // --- Sync & Health ---
    fun refreshWorkspace() {
        val session = _uiState.value.session ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(isRefreshing = true) }
            val flushed = container.aegisRepository.flushPendingQueue(session)
            val snap = container.aegisRepository.syncWorkspace(session)
            val queue = container.offlineSyncStore.loadPendingQueue()
            _uiState.update {
                recomputeDerived(
                    it.copy(
                        snapshot = snap,
                        pendingQueue = queue,
                        isRefreshing = false,
                        toastMessage = if (flushed > 0) "Synced $flushed queued offline action(s)." else it.toastMessage
                    )
                )
            }
        }
    }

    fun checkBackendHealth() {
        viewModelScope.launch {
            container.aegisRepository.checkBackendHealth()
                .onSuccess { h ->
                    val label = if (h.ok) {
                        "Online · ${h.endpoints.size} endpoints · AI=${if (h.geminiConfigured) "ready" else "unconfigured"}"
                    } else "Degraded"
                    _uiState.update { it.copy(backendStatusText = label) }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(backendStatusText = "Offline (${err.message?.take(36)})") }
                }
        }
    }

    // --- Notifications ---
    fun markNotificationRead(id: String) {
        _uiState.update { it.copy(readNotifIds = it.readNotifIds + id) }
    }

    fun markAllNotificationsRead() {
        _uiState.update { it.copy(readNotifIds = it.notifications.map { n -> n.id }.toSet()) }
    }

    // --- Workspace context summary for AI & Voice ---
    private fun workspaceSummary(): String {
        val s = _uiState.value
        val r = s.readiness
        return buildString {
            append("Scope: ${s.activeOrganisation?.name ?: "All Workspaces"} (${s.snapshot.dataSource}). ")
            append("Cases: ${s.snapshot.cases.size} total, ${s.snapshot.cases.count { it.status == "Pending" }} pending, ")
            append("${s.snapshot.cases.count { it.validityStatus == "expired" }} expired. ")
            append("Policies: ${s.snapshot.policies.size}. Deadlines open: ${s.snapshot.deadlines.count { it.status == "open" }}. ")
            append("High risks: ${s.risks.count { it.severity == "high" }}. ")
            if (r?.score != null) append("Readiness score: ${r.score}/100 (${r.scope}).")
        }
    }

    // --- Streaming AI Assistant ---
    fun toggleAssistantWebSearch(enabled: Boolean) {
        _uiState.update { it.copy(assistantUseWebSearch = enabled) }
    }

    fun stopAssistantStream() {
        streamJob?.cancel()
        streamJob = null
        _uiState.update { state ->
            state.copy(
                assistantStreaming = false,
                assistantTurns = state.assistantTurns.map { if (it.streaming) it.copy(streaming = false) else it }
            )
        }
    }

    fun sendAssistantMessage(question: String, activeModule: String = "overview") {
        val trimmed = question.trim()
        if (trimmed.isEmpty() || _uiState.value.assistantStreaming) return

        val history = _uiState.value.assistantTurns.takeLast(6).map { HistoryItemDto(it.role, it.content) }
        val userTurn = ChatTurn(id = "u-${System.currentTimeMillis()}", role = "user", content = trimmed)
        val assistantId = "a-${System.currentTimeMillis() + 1}"
        val assistantPlaceholder = ChatTurn(id = assistantId, role = "assistant", content = "", streaming = true)

        _uiState.update {
            it.copy(
                assistantStreaming = true,
                assistantTurns = it.assistantTurns + userTurn + assistantPlaceholder
            )
        }

        streamJob = viewModelScope.launch {
            container.aegisRepository.streamAssistant(
                question = trimmed,
                activeModule = activeModule,
                orgScopeLabel = _uiState.value.activeOrganisation?.name ?: "All Workspaces",
                workspaceContext = workspaceSummary(),
                history = history,
                useWebSearch = _uiState.value.assistantUseWebSearch,
            ).collect { event ->
                when (event) {
                    is AssistantStreamEvent.Ack -> _uiState.update { st ->
                        st.copy(assistantTurns = st.assistantTurns.map {
                            if (it.id == assistantId) it.copy(model = event.model, cached = event.cached) else it
                        })
                    }
                    is AssistantStreamEvent.Delta -> _uiState.update { st ->
                        st.copy(assistantTurns = st.assistantTurns.map {
                            if (it.id == assistantId) it.copy(content = it.content + event.text) else it
                        })
                    }
                    is AssistantStreamEvent.Done -> {
                        _uiState.update { st ->
                            st.copy(
                                assistantStreaming = false,
                                assistantTurns = st.assistantTurns.map {
                                    if (it.id == assistantId) it.copy(
                                        content = event.reply.ifBlank { it.content },
                                        suggestedModule = event.suggestedModule,
                                        model = event.model,
                                        cached = event.cached,
                                        latencyMs = event.totalMs,
                                        streaming = false,
                                    ) else it
                                }
                            )
                        }
                    }
                    is AssistantStreamEvent.Error -> _uiState.update { st ->
                        st.copy(
                            assistantStreaming = false,
                            assistantTurns = st.assistantTurns.map {
                                if (it.id == assistantId) it.copy(
                                    content = if (it.content.isBlank()) event.message else "${it.content}\n\n${event.message}",
                                    streaming = false,
                                ) else it
                            }
                        )
                    }
                }
            }
        }
    }

    // --- Voice / LEXICON ---
    fun updateVoiceSettings(langCode: String, autoSpeak: Boolean, rate: Float) {
        container.secureStorage.saveVoicePrefs(langCode, autoSpeak, rate)
        _uiState.update {
            it.copy(voiceLanguageCode = langCode, voiceAutoSpeak = autoSpeak, voiceSpeechRate = rate)
        }
    }

    fun startVoiceListening() {
        container.voiceManager.clearError()
        val lang = _uiState.value.voiceLanguageCode
        val langObj = INDIAN_LANGUAGES.firstOrNull { it.code == lang } ?: INDIAN_LANGUAGES.first()
        container.voiceManager.startListening(lang) { partialText, audioBase64 ->
            handleCapturedVoice(partialText, audioBase64, langObj.code, langObj.label)
        }
    }

    fun stopVoiceListening() {
        val lang = _uiState.value.voiceLanguageCode
        val langObj = INDIAN_LANGUAGES.firstOrNull { it.code == lang } ?: INDIAN_LANGUAGES.first()
        container.voiceManager.stopListeningAndReturnAudio { partialText, audioBase64 ->
            handleCapturedVoice(partialText, audioBase64, langObj.code, langObj.label)
        }
    }

    private fun handleCapturedVoice(partial: String, audioB64: String?, code: String, label: String) {
        if (partial.isNotBlank()) {
            _uiState.update { it.copy(voiceStagedTranscript = partial) }
        }
        if (audioB64 != null) {
            viewModelScope.launch {
                _uiState.update { it.copy(voiceBusy = true) }
                container.aegisRepository.transcribeVoice(audioB64, code, label)
                    .onSuccess { res ->
                        _uiState.update { it.copy(voiceStagedTranscript = res.transcript, voiceBusy = false) }
                    }
                    .onFailure {
                        _uiState.update {
                            it.copy(
                                voiceBusy = false,
                                voiceStagedTranscript = it.voiceStagedTranscript ?: partial.takeIf { p -> p.isNotBlank() }
                            )
                        }
                    }
            }
        }
    }

    fun updateStagedTranscript(text: String?) { _uiState.update { it.copy(voiceStagedTranscript = text) } }
    fun stopSpeaking() { container.voiceManager.stopSpeaking() }
    fun speakTurn(text: String) {
        container.voiceManager.speak(text, _uiState.value.voiceLanguageCode, _uiState.value.voiceSpeechRate)
    }

    fun submitVoiceUtterance(
        text: String,
        onNavigate: (String) -> Unit,
    ) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        _uiState.update {
            it.copy(
                voiceStagedTranscript = null,
                voiceTurns = it.voiceTurns + ChatTurn(
                    id = "vu-${System.currentTimeMillis()}", role = "user", content = trimmed, inputMode = "voice"
                )
            )
        }

        val pending = _uiState.value.voicePendingIntent
        if (pending != null) {
            when (VoiceIntentEngine.isConfirmationReply(trimmed)) {
                "confirm" -> {
                    confirmPendingVoiceIntent(onNavigate)
                    return
                }
                "cancel" -> {
                    cancelPendingVoiceIntent()
                    return
                }
            }
        }

        val intent = VoiceIntentEngine.parse(trimmed)
        if (intent.isCommand && intent.targetRoute != null) {
            if (intent.requiresConfirmation) {
                _uiState.update {
                    it.copy(
                        voicePendingIntent = intent,
                        voiceTurns = it.voiceTurns + ChatTurn(
                            id = "va-${System.currentTimeMillis()}",
                            role = "assistant",
                            content = intent.spokenAcknowledgement,
                            suggestedModule = intent.targetRoute,
                        )
                    )
                }
                if (_uiState.value.voiceAutoSpeak) speakTurn(intent.spokenAcknowledgement)
                return
            }
            _uiState.update {
                it.copy(
                    voiceTurns = it.voiceTurns + ChatTurn(
                        id = "va-${System.currentTimeMillis()}",
                        role = "assistant",
                        content = intent.spokenAcknowledgement,
                        suggestedModule = intent.targetRoute,
                    )
                )
            }
            if (_uiState.value.voiceAutoSpeak) speakTurn(intent.spokenAcknowledgement)
            onNavigate(intent.targetRoute)
            return
        }

        // General voice question -> existing /api/conversation endpoint (supports 8 Indian languages)
        val lang = INDIAN_LANGUAGES.firstOrNull { it.code == _uiState.value.voiceLanguageCode }
            ?: INDIAN_LANGUAGES.first()
        val history = _uiState.value.voiceTurns.takeLast(6).map { HistoryItemDto(it.role, it.content) }
        viewModelScope.launch {
            _uiState.update { it.copy(voiceBusy = true) }
            container.aegisRepository.conversation(trimmed, lang.code, lang.label, workspaceSummary(), history)
                .onSuccess { res ->
                    _uiState.update {
                        it.copy(
                            voiceBusy = false,
                            voiceTurns = it.voiceTurns + ChatTurn(
                                id = "va-${System.currentTimeMillis()}",
                                role = "assistant",
                                content = res.reply,
                                suggestedModule = res.suggestedModule,
                            )
                        )
                    }
                    if (_uiState.value.voiceAutoSpeak) speakTurn(res.reply)
                }
                .onFailure { err ->
                    _uiState.update { it.copy(voiceBusy = false) }
                    showToast(err.message ?: "Voice query failed.")
                }
        }
    }

    fun confirmPendingVoiceIntent(onNavigate: (String) -> Unit) {
        val intent = _uiState.value.voicePendingIntent ?: return
        _uiState.update {
            it.copy(
                voicePendingIntent = null,
                voiceTurns = it.voiceTurns + ChatTurn(
                    id = "va-${System.currentTimeMillis()}",
                    role = "assistant",
                    content = "Confirmed. ${intent.label}.",
                    suggestedModule = intent.targetRoute,
                )
            )
        }
        intent.targetRoute?.let(onNavigate)
    }

    fun cancelPendingVoiceIntent() {
        _uiState.update {
            it.copy(
                voicePendingIntent = null,
                voiceTurns = it.voiceTurns + ChatTurn(
                    id = "va-${System.currentTimeMillis()}",
                    role = "assistant",
                    content = "Cancelled. No action was taken.",
                )
            )
        }
    }

    // --- Documents / Vault ---
    fun analyzeDocumentUri(uri: Uri) {
        viewModelScope.launch {
            _uiState.update { it.copy(docBusy = true) }
            val prepared = DocumentHelper.prepareFromUri(appContext, uri)
            prepared.onFailure { err ->
                _uiState.update { it.copy(docBusy = false) }
                showToast(err.message ?: "Could not read document.")
                return@launch
            }
            val payload = prepared.getOrThrow()
            _uiState.update { it.copy(lastDocFileName = payload.fileName, lastDocSha256 = payload.sha256) }
            container.aegisRepository.extractDocument(payload)
                .onSuccess { res ->
                    _uiState.update { it.copy(docBusy = false, lastDocExtraction = res) }
                    showToast("Extracted ${payload.fileName} (SHA-256 verified).")
                }
                .onFailure { err ->
                    _uiState.update { it.copy(docBusy = false) }
                    showToast(err.message ?: "Server extraction unavailable; local SHA-256 computed.")
                }
        }
    }

    // --- Module Actions ---
    fun runRegulusMonitor() {
        viewModelScope.launch {
            _uiState.update { it.copy(moduleBusy = true) }
            val state = _uiState.value.activeOrganisation?.state?.ifBlank { "Karnataka" } ?: "Karnataka"
            container.aegisRepository.runRegulusMonitor(listOf("Central", state), listOf("General Commercial"))
                .onSuccess { res -> _uiState.update { it.copy(moduleBusy = false, monitorResult = res) } }
                .onFailure { err ->
                    _uiState.update { it.copy(moduleBusy = false) }
                    showToast(err.message ?: "REGULUS monitor failed.")
                }
        }
    }

    fun runRegulusResearch(query: String, state: String, industry: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(moduleBusy = true) }
            container.aegisRepository.runRegulusResearch(query, state, industry)
                .onSuccess { res -> _uiState.update { it.copy(moduleBusy = false, researchResult = res) } }
                .onFailure { err ->
                    _uiState.update { it.copy(moduleBusy = false) }
                    showToast(err.message ?: "REGULUS research failed.")
                }
        }
    }

    fun compareStates(primary: String, target: String, industry: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(moduleBusy = true) }
            container.aegisRepository.compareStates(primary, target, industry)
                .onSuccess { res -> _uiState.update { it.copy(moduleBusy = false, atlasResult = res) } }
                .onFailure { err ->
                    _uiState.update { it.copy(moduleBusy = false) }
                    showToast(err.message ?: "ATLAS comparison failed.")
                }
        }
    }

    fun generateScribeDraft(draftType: String, entity: String, state: String, notes: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(moduleBusy = true) }
            container.aegisRepository.draftDocument(draftType, entity, state, notes)
                .onSuccess { res -> _uiState.update { it.copy(moduleBusy = false, scribeResult = res) } }
                .onFailure { err ->
                    _uiState.update { it.copy(moduleBusy = false) }
                    showToast(err.message ?: "SCRIBE draft failed.")
                }
        }
    }

    fun extractGenesisProfile(description: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(moduleBusy = true) }
            container.aegisRepository.extractGenesis(description, _uiState.value.voiceLanguageCode)
                .onSuccess { res -> _uiState.update { it.copy(moduleBusy = false, genesisResult = res) } }
                .onFailure { err ->
                    _uiState.update { it.copy(moduleBusy = false) }
                    showToast(err.message ?: "GENESIS extraction failed.")
                }
        }
    }

    fun addDeadline(title: String, authority: String, jurisdiction: String, dueDate: String) {
        val session = _uiState.value.session ?: return
        viewModelScope.launch {
            val msg = container.aegisRepository.createDeadline(session, title, authority, jurisdiction, dueDate)
            showToast(msg)
            _uiState.update { it.copy(pendingQueue = container.offlineSyncStore.loadPendingQueue()) }
            if (!session.isDemoPreview) refreshWorkspace()
        }
    }

    fun saveOrganisation(org: OrganisationRecord) {
        val session = _uiState.value.session ?: return
        viewModelScope.launch {
            val msg = container.aegisRepository.createOrganisation(session, org)
            showToast(msg)
            if (!session.isDemoPreview) refreshWorkspace()
        }
    }

    fun reviewVeritasCase(caseItem: VeritasCaseRecord, decision: String) {
        val session = _uiState.value.session ?: return
        viewModelScope.launch {
            container.aegisRepository.submitAdminCaseDecision(session, caseItem, decision)
                .onSuccess { msg ->
                    showToast(msg)
                    refreshWorkspace()
                }
                .onFailure { err -> showToast(err.message ?: "Review action blocked.") }
        }
    }

    fun createCameraUri() = DocumentHelper.createCameraCaptureUri(appContext)

    fun getModule(slug: String): AegisModule? = AegisModule.fromSlug(slug)

    companion object {
        fun factory(container: AegisAppContainer, appContext: Context): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    AegisViewModel(container, appContext) as T
            }
    }
}
