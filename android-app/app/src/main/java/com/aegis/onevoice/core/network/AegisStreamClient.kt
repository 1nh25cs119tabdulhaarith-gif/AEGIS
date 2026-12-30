package com.aegis.onevoice.core.network

import com.aegis.onevoice.core.security.SecureStorage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.BufferedReader
import java.io.InputStreamReader

sealed interface AssistantStreamEvent {
    data class Ack(val model: String, val label: String, val cached: Boolean) : AssistantStreamEvent
    data class Delta(val text: String) : AssistantStreamEvent
    data class Done(
        val reply: String,
        val suggestedModule: String?,
        val model: String,
        val cached: Boolean,
        val totalMs: Long?,
    ) : AssistantStreamEvent
    data class Error(val message: String, val status: Int = 502) : AssistantStreamEvent
}

/**
 * Real OkHttp SSE streaming client for POST /api/assistant/stream.
 * Displays tokens progressively and surfaces 429 quota/circuit-breaker notices cleanly.
 */
class AegisStreamClient(
    private val client: OkHttpClient,
    private val storage: SecureStorage,
) {
    fun streamAssistant(requestPayload: AssistantRequest): Flow<AssistantStreamEvent> = flow {
        val url = AegisNetworkFactory.resolveBaseUrl(storage) + AegisEndpoints.ASSISTANT_STREAM
        val jsonBody = AegisNetworkFactory.json.encodeToString(requestPayload)
        val req = Request.Builder()
            .url(url)
            .header("Accept", "text/event-stream")
            .header("Content-Type", "application/json")
            .post(jsonBody.toRequestBody("application/json".toMediaType()))
            .build()

        val call = client.newCall(req)
        try {
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    val msg = if (response.code == 429) {
                        "AI quota temporarily exceeded. Cached data remains available offline."
                    } else {
                        "Assistant stream failed (HTTP ${response.code})."
                    }
                    emit(AssistantStreamEvent.Error(msg, response.code))
                    return@flow
                }

                val body = response.body ?: run {
                    emit(AssistantStreamEvent.Error("Empty response stream from server."))
                    return@flow
                }

                val reader = BufferedReader(InputStreamReader(body.byteStream(), Charsets.UTF_8))
                var currentEvent = "message"
                val dataBuffer = StringBuilder()

                while (true) {
                    val line = reader.readLine() ?: break
                    when {
                        line.startsWith("event:") -> currentEvent = line.removePrefix("event:").trim()
                        line.startsWith("data:") -> {
                            if (dataBuffer.isNotEmpty()) dataBuffer.append('\n')
                            dataBuffer.append(line.removePrefix("data:").trimStart())
                        }
                        line.isBlank() && dataBuffer.isNotEmpty() -> {
                            parseEvent(currentEvent, dataBuffer.toString())?.let { emit(it) }
                            dataBuffer.setLength(0)
                            currentEvent = "message"
                        }
                    }
                }
                if (dataBuffer.isNotEmpty()) {
                    parseEvent(currentEvent, dataBuffer.toString())?.let { emit(it) }
                }
            }
        } catch (e: Exception) {
            emit(AssistantStreamEvent.Error(e.message ?: "Unable to connect to AEGIS AI stream."))
        }
    }.flowOn(Dispatchers.IO)

    private fun parseEvent(eventName: String, rawJson: String): AssistantStreamEvent? = runCatching {
        val obj = AegisNetworkFactory.json.parseToJsonElement(rawJson).jsonObject
        when (eventName) {
            "ack" -> AssistantStreamEvent.Ack(
                model = obj["model"]?.jsonPrimitive?.content.orEmpty(),
                label = obj["label"]?.jsonPrimitive?.content.orEmpty(),
                cached = obj["cached"]?.jsonPrimitive?.booleanOrNull ?: false,
            )
            "delta" -> {
                val chunk = obj["text"]?.jsonPrimitive?.content.orEmpty()
                if (chunk.isNotEmpty()) AssistantStreamEvent.Delta(chunk) else null
            }
            "done" -> AssistantStreamEvent.Done(
                reply = obj["reply"]?.jsonPrimitive?.content.orEmpty(),
                suggestedModule = obj["suggestedModule"]?.jsonPrimitive?.content,
                model = obj["model"]?.jsonPrimitive?.content.orEmpty(),
                cached = obj["cached"]?.jsonPrimitive?.booleanOrNull ?: false,
                totalMs = obj["totalMs"]?.jsonPrimitive?.longOrNull,
            )
            "error" -> AssistantStreamEvent.Error(
                message = obj["error"]?.jsonPrimitive?.content ?: "AI service temporarily unavailable.",
                status = obj["status"]?.jsonPrimitive?.content?.toIntOrNull() ?: 502,
            )
            else -> null
        }
    }.getOrNull()
}
