package com.aegis.onevoice.core.network

import com.aegis.onevoice.BuildConfig
import com.aegis.onevoice.core.security.SecureStorage
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import java.util.concurrent.TimeUnit

/**
 * Exact API contract matching the EXISTING AEGIS Express backend (`/server.ts`).
 * Zero invented endpoints.
 */
object AegisEndpoints {
    const val HEALTH = "api/health"
    const val AI_STATUS = "api/ai/status"
    const val REGULUS_MONITOR_STATUS = "api/regulus/monitor/status"
    const val VERITAS_ANALYZE = "api/veritas/analyze"
    const val VERITAS_PARSE_TEXT = "api/veritas/parse-text"
    const val VERITAS_EXTRACT = "api/veritas/extract"
    const val REGULUS_RESEARCH = "api/regulus/research"
    const val REGULUS_MONITOR = "api/regulus/monitor"
    const val REGULUS_MONITOR_PROBE = "api/regulus/monitor/probe"
    const val VOICE_TRANSCRIBE = "api/voice/transcribe"
    const val GENESIS_EXTRACT = "api/genesis/extract"
    const val ATLAS_COMPARE = "api/atlas/compare"
    const val SCRIBE_DRAFT = "api/scribe/draft"
    const val CONVERSATION = "api/conversation"
    const val ASSISTANT = "api/assistant"
    const val ASSISTANT_STREAM = "api/assistant/stream"
}

@Serializable
data class HealthResponse(
    val ok: Boolean = false,
    val service: String = "",
    val evaluationDateUtc: String = "",
    val geminiConfigured: Boolean = false,
    val endpoints: List<String> = emptyList(),
)

@Serializable
data class MonitorStatusResponse(
    val status: String = "idle",
    val sourceStatus: String? = null,
    val aiAnalysisStatus: String? = null,
    val searchGroundingStatus: String? = null,
    val hardPaused: Boolean = false,
    val requiresManualProbe: Boolean = false,
    val cooldownRemainingSeconds: Int = 0,
    val lastSuccessfulScanAt: String? = null,
    val lastUpdateCount: Int = 0,
    val queuedJobCount: Int = 0,
    val lastErrorMessage: String? = null,
)

@Serializable
data class VeritasExtractRequest(
    val fileName: String,
    val mimeType: String,
    val base64Data: String? = null,
    val textContent: String? = null,
    val forceRefresh: Boolean = false,
)

@Serializable
data class VeritasExtractResponse(
    val entityName: String = "",
    val documentType: String = "",
    val detectedLocation: String = "",
    val locationExcerpt: String = "",
    val expiryDate: String = "",
    val expiryExcerpt: String = "",
    val issueDate: String = "",
    val summaryExcerpt: String = "",
    val uncertaintyNotes: String = "",
    val missingFields: List<String> = emptyList(),
    val extractionMethod: String = "gemini_api",
    val retrievedAt: String = "",
    val cached: Boolean = false,
)

@Serializable
data class RegulusMonitorRequest(
    val country: String = "India",
    val states: List<String> = listOf("Central", "Karnataka"),
    val industries: List<String> = listOf("General Commercial"),
    val forceRefresh: Boolean = false,
    val useSearchGrounding: Boolean = false,
)

@Serializable
data class MonitoredUpdateDto(
    val title: String = "",
    val authority: String = "",
    val jurisdiction: String = "",
    val changeType: String = "circular",
    val publicationDate: String = "",
    val summary: String = "",
    val sourceUrl: String = "",
    val confidence: String = "medium",
    val retrievalMode: String = "official_source_only",
)

@Serializable
data class RegulusMonitorResponse(
    val updates: List<MonitoredUpdateDto> = emptyList(),
    val scanNotes: String = "",
    val retrievedAt: String = "",
    val cached: Boolean = false,
    val skippedUnchangedCount: Int = 0,
    val monitorStatus: MonitorStatusResponse? = null,
)

@Serializable
data class RegulusResearchRequest(
    val query: String,
    val country: String = "India",
    val state: String = "Karnataka",
    val industry: String = "General Commercial",
    val forceRefresh: Boolean = false,
)

@Serializable
data class GroundedCitationDto(
    val url: String = "",
    val title: String? = null,
)

@Serializable
data class RegulusResearchResponse(
    val query: String = "",
    val summaryMarkdown: String = "",
    val citations: List<GroundedCitationDto> = emptyList(),
    val retrievedAt: String = "",
    val disclaimer: String = "",
    val cached: Boolean = false,
)

@Serializable
data class VoiceTranscribeRequest(
    val base64Audio: String,
    val mimeType: String = "audio/mp4",
    val languageCode: String = "en-IN",
    val languageName: String = "English (India)",
)

@Serializable
data class VoiceTranscribeResponse(
    val transcript: String = "",
    val languageCode: String = "en-IN",
    val languageName: String = "",
    val model: String = "gemini-3.5-transcribe",
    val transcribedAt: String = "",
    val cached: Boolean = false,
)

@Serializable
data class GenesisExtractRequest(
    val text: String,
    val languageCode: String = "en-IN",
)

@Serializable
data class GenesisExtractResponse(
    val name: String = "",
    val state: String = "",
    val jurisdiction: String = "",
    val industry: String = "",
    val entityType: String = "",
    val annualTurnoverInr: Double? = null,
    val employeeCount: Int? = null,
    val exportsGoods: Boolean? = null,
    val handlesFood: Boolean? = null,
    val hasPhysicalPremises: Boolean? = null,
    val missingFields: List<String> = emptyList(),
    val notes: String = "",
    val cached: Boolean = false,
)

@Serializable
data class AtlasCompareRequest(
    val primaryState: String,
    val targetState: String,
    val industry: String = "General Commercial",
    val businessActivity: String = "",
    val forceRefresh: Boolean = false,
)

@Serializable
data class AtlasCompareResponse(
    val primaryState: String = "",
    val targetState: String = "",
    val summaryMarkdown: String = "",
    val citations: List<GroundedCitationDto> = emptyList(),
    val disclaimer: String = "",
    val cached: Boolean = false,
)

@Serializable
data class ScribeDraftRequest(
    val draftType: String,
    val entityName: String,
    val primaryState: String,
    val extractedSummary: String = "",
    val additionalContext: String = "",
)

@Serializable
data class ScribeDraftResponse(
    val draftType: String = "",
    val draftMarkdown: String = "",
    val generatedAt: String = "",
    val disclaimer: String = "",
    val cached: Boolean = false,
)

@Serializable
data class HistoryItemDto(
    val role: String,
    val content: String,
)

@Serializable
data class ConversationRequest(
    val message: String,
    val languageCode: String = "en-IN",
    val languageName: String = "English (India)",
    val workspaceSummary: String = "",
    val history: List<HistoryItemDto> = emptyList(),
)

@Serializable
data class ConversationResponse(
    val reply: String = "",
    val languageCode: String = "en-IN",
    val suggestedModule: String? = null,
    val repliedAt: String = "",
    val disclaimer: String = "",
)

@Serializable
data class AssistantRequest(
    val question: String,
    val activeModule: String = "overview",
    val orgScopeLabel: String = "All Workspaces",
    val workspaceContext: String = "",
    val history: List<HistoryItemDto> = emptyList(),
    val useWebSearch: Boolean = false,
    val detailMode: String = "concise",
)

@Serializable
data class AssistantResponse(
    val reply: String = "",
    val explanation: String = "",
    val suggestedModule: String? = null,
    val model: String = "",
    val routingTier: String = "",
    val cached: Boolean = false,
    val ttftMs: Long? = null,
    val totalMs: Long? = null,
    @SerialName("uncertaintyNote") val uncertaintyNote: String = "",
)

@Serializable
data class MonitorProbeRequest(
    val scope: String = "standard",
)

@Serializable
data class MonitorProbeResponse(
    val ok: Boolean = false,
    val restored: Boolean = false,
    val error: String? = null,
)

interface AegisApiService {
    @GET(AegisEndpoints.HEALTH)
    suspend fun health(): HealthResponse

    @GET(AegisEndpoints.REGULUS_MONITOR_STATUS)
    suspend fun monitorStatus(): MonitorStatusResponse

    @POST(AegisEndpoints.VERITAS_EXTRACT)
    suspend fun extractDocument(@Body body: VeritasExtractRequest): VeritasExtractResponse

    @POST(AegisEndpoints.REGULUS_MONITOR)
    suspend fun runRegulusMonitor(@Body body: RegulusMonitorRequest): RegulusMonitorResponse

    @POST(AegisEndpoints.REGULUS_MONITOR_PROBE)
    suspend fun probeMonitorQuota(@Body body: MonitorProbeRequest): MonitorProbeResponse

    @POST(AegisEndpoints.REGULUS_RESEARCH)
    suspend fun runRegulusResearch(@Body body: RegulusResearchRequest): RegulusResearchResponse

    @POST(AegisEndpoints.VOICE_TRANSCRIBE)
    suspend fun transcribeVoice(@Body body: VoiceTranscribeRequest): VoiceTranscribeResponse

    @POST(AegisEndpoints.GENESIS_EXTRACT)
    suspend fun extractGenesis(@Body body: GenesisExtractRequest): GenesisExtractResponse

    @POST(AegisEndpoints.ATLAS_COMPARE)
    suspend fun compareStates(@Body body: AtlasCompareRequest): AtlasCompareResponse

    @POST(AegisEndpoints.SCRIBE_DRAFT)
    suspend fun generateDraft(@Body body: ScribeDraftRequest): ScribeDraftResponse

    @POST(AegisEndpoints.CONVERSATION)
    suspend fun conversation(@Body body: ConversationRequest): ConversationResponse

    @POST(AegisEndpoints.ASSISTANT)
    suspend fun askAssistant(@Body body: AssistantRequest): AssistantResponse
}

object AegisNetworkFactory {
    val json: Json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        coerceInputValues = true
    }

    fun resolveBaseUrl(storage: SecureStorage): String {
        val candidate = storage.getApiBaseUrlOverride() ?: BuildConfig.AEGIS_API_BASE_URL
        return if (candidate.endsWith("/")) candidate else "$candidate/"
    }

    fun createOkHttpClient(storage: SecureStorage): OkHttpClient {
        val authInterceptor = Interceptor { chain ->
            val reqBuilder = chain.request().newBuilder()
                .header("Accept", "application/json")
                .header("X-Aegis-Client", "android/${BuildConfig.VERSION_NAME}")
            // Forward Firebase ID token when available so future server auth verification works seamlessly.
            val idToken = storage.getIdToken()
            if (!idToken.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $idToken")
            }
            chain.proceed(reqBuilder.build())
        }

        val logging = HttpLoggingInterceptor().apply {
            level = if (BuildConfig.DEBUG) HttpLoggingInterceptor.Level.BASIC
            else HttpLoggingInterceptor.Level.NONE
        }

        return OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .writeTimeout(45, TimeUnit.SECONDS)
            .addInterceptor(authInterceptor)
            .addInterceptor(logging)
            .retryOnConnectionFailure(true)
            .build()
    }

    fun createApiService(storage: SecureStorage, client: OkHttpClient): AegisApiService {
        val baseUrl = resolveBaseUrl(storage)
        return Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(client)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(AegisApiService::class.java)
    }
}
