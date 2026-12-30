package com.aegis.onevoice.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.aegis.onevoice.core.model.INDIAN_LANGUAGES
import com.aegis.onevoice.core.voice.AndroidVoiceState
import com.aegis.onevoice.core.voice.VoiceIntentEngine
import com.aegis.onevoice.ui.AegisViewModel
import com.aegis.onevoice.ui.components.AegisCard
import com.aegis.onevoice.ui.components.LiveVoiceWaveform
import com.aegis.onevoice.ui.components.StatusPill
import com.aegis.onevoice.ui.theme.AegisColors

@Composable
fun VoiceAssistantScreen(
    viewModel: AegisViewModel,
    onNavigateTarget: (String) -> Unit,
) {
    val context = LocalContext.current
    val state by viewModel.uiState.collectAsState()
    val voiceState by viewModel.voiceState.collectAsState()
    val liveText by viewModel.voiceLiveTranscript.collectAsState()
    val bars by viewModel.voiceBars.collectAsState()
    val voiceErr by viewModel.voiceError.collectAsState()

    var manualInput by remember { mutableStateOf("") }

    val micPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
        onResult = { granted ->
            if (granted) viewModel.startVoiceListening()
        }
    )

    fun toggleMic() {
        if (voiceState == AndroidVoiceState.LISTENING) {
            viewModel.stopVoiceListening()
            return
        }
        val hasPerm = ContextCompat.checkSelfPermission(
            context, Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (hasPerm) {
            viewModel.startVoiceListening()
        } else {
            micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    val statusBadge = when {
        voiceState == AndroidVoiceState.LISTENING -> "Listening" to AegisColors.Crimson
        voiceState == AndroidVoiceState.TRANSCRIBING || state.voiceBusy -> "Processing" to AegisColors.Amber
        voiceState == AndroidVoiceState.SPEAKING -> "Speaking" to AegisColors.Emerald
        voiceState == AndroidVoiceState.ERROR -> "Error" to AegisColors.Crimson
        else -> "Ready" to AegisColors.ElectricBlueLight
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("LEXICON Voice OS", style = MaterialTheme.typography.headlineMedium)
                    Text(
                        "Indian languages · Command routing · Editable transcripts",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                StatusPill(statusBadge.first, statusBadge.second)
            }
        }

        // Language picker
        item {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(INDIAN_LANGUAGES) { lang ->
                    FilterChip(
                        selected = state.voiceLanguageCode == lang.code,
                        onClick = {
                            viewModel.updateVoiceSettings(lang.code, state.voiceAutoSpeak, state.voiceSpeechRate)
                        },
                        label = { Text("${lang.label}", fontSize = 11.sp) },
                    )
                }
            }
        }

        // Live Audio Waveform Card
        item {
            AegisCard(borderColor = statusBadge.second.copy(alpha = 0.45f)) {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    LiveVoiceWaveform(
                        bars = bars,
                        activeColor = if (voiceState == AndroidVoiceState.SPEAKING) AegisColors.Emerald else AegisColors.VoiceOrange,
                        isActive = voiceState == AndroidVoiceState.LISTENING || voiceState == AndroidVoiceState.SPEAKING,
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Button(
                            onClick = ::toggleMic,
                            enabled = !state.voiceBusy,
                            shape = CircleShape,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (voiceState == AndroidVoiceState.LISTENING) AegisColors.Crimson else AegisColors.VoiceOrange
                            ),
                            contentPadding = PaddingValues(horizontal = 24.dp, vertical = 14.dp),
                        ) {
                            if (state.voiceBusy) {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
                            } else {
                                Icon(
                                    if (voiceState == AndroidVoiceState.LISTENING) Icons.Default.Stop else Icons.Default.Mic,
                                    null,
                                )
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(if (voiceState == AndroidVoiceState.LISTENING) "Stop" else "Speak")
                        }
                        if (voiceState == AndroidVoiceState.SPEAKING) {
                            OutlinedButton(onClick = viewModel::stopSpeaking, shape = CircleShape) {
                                Icon(Icons.Default.VolumeOff, null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Interrupt")
                            }
                        }
                    }

                    if (liveText.isNotBlank() && voiceState == AndroidVoiceState.LISTENING) {
                        Text(liveText, style = MaterialTheme.typography.bodySmall, color = AegisColors.TextPrimary)
                    }
                    if (!viewModel.isSpeechRecAvailable) {
                        Text(
                            "On-device SpeechRecognizer unavailable; recorded audio uses cloud Gemini 3.5 Transcribe when online.",
                            fontSize = 11.sp,
                            color = AegisColors.Amber,
                        )
                    }
                }
            }
        }

        // Editable staged transcript review
        state.voiceStagedTranscript?.let { staged ->
            item {
                AegisCard(borderColor = AegisColors.Amber.copy(alpha = 0.6f)) {
                    Text("REVIEW & EDIT TRANSCRIPT", style = MaterialTheme.typography.labelMedium, color = AegisColors.Amber)
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = staged,
                        onValueChange = { viewModel.updateStagedTranscript(it) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Detected action: ${VoiceIntentEngine.parse(staged).label}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = { viewModel.submitVoiceUtterance(staged, onNavigateTarget) },
                            colors = ButtonDefaults.buttonColors(containerColor = AegisColors.ElectricBlue),
                        ) {
                            Icon(Icons.AutoMirrored.Filled.Send, null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Send")
                        }
                        OutlinedButton(onClick = { viewModel.updateStagedTranscript(null) }) {
                            Text("Discard")
                        }
                    }
                }
            }
        }

        // Confirmation card for sensitive/heavy voice actions
        state.voicePendingIntent?.let { intent ->
            item {
                AegisCard(borderColor = AegisColors.ElectricBlue) {
                    Text("CONFIRM VOICE ACTION", style = MaterialTheme.typography.labelMedium, color = AegisColors.ElectricBlueLight)
                    Spacer(Modifier.height(6.dp))
                    Text(intent.label, style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(
                            onClick = { viewModel.confirmPendingVoiceIntent(onNavigateTarget) },
                            colors = ButtonDefaults.buttonColors(containerColor = AegisColors.ElectricBlue),
                        ) {
                            Icon(Icons.Default.Check, null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Confirm")
                        }
                        OutlinedButton(onClick = viewModel::cancelPendingVoiceIntent) {
                            Icon(Icons.Default.Close, null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Cancel")
                        }
                    }
                }
            }
        }

        if (!voiceErr.isNullOrBlank()) {
            item {
                AegisCard(borderColor = AegisColors.Crimson) {
                    Text(voiceErr.orEmpty(), color = Color(0xFFFDA4AF), fontSize = 12.sp)
                }
            }
        }

        // Playback controls (Auto-speak + Speech Rate)
        item {
            AegisCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Auto-speak AI replies", style = MaterialTheme.typography.bodyMedium)
                    Switch(
                        checked = state.voiceAutoSpeak,
                        onCheckedChange = {
                            viewModel.updateVoiceSettings(state.voiceLanguageCode, it, state.voiceSpeechRate)
                        }
                    )
                }
                Text("Speech speed: ${String.format("%.2f", state.voiceSpeechRate)}×", style = MaterialTheme.typography.bodySmall)
                Slider(
                    value = state.voiceSpeechRate,
                    onValueChange = {
                        viewModel.updateVoiceSettings(state.voiceLanguageCode, state.voiceAutoSpeak, it)
                    },
                    valueRange = 0.75f..1.5f,
                )
            }
        }

        // Quick 12-module voice command chips
        item {
            Text("QUICK VOICE COMMANDS", style = MaterialTheme.typography.labelMedium)
            Spacer(Modifier.height(6.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(VoiceIntentEngine.QUICK_COMMANDS) { phrase ->
                    AssistChip(
                        onClick = { viewModel.submitVoiceUtterance(phrase, onNavigateTarget) },
                        label = { Text(phrase, fontSize = 11.sp) },
                    )
                }
            }
        }

        // Voice history
        items(state.voiceTurns, key = { it.id }) { turn ->
            AegisCard(
                containerColor = if (turn.role == "user") AegisColors.CardElevated else AegisColors.CardSurface,
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        if (turn.role == "user") "YOU (VOICE)" else "AEGIS ONEVOICE",
                        style = MaterialTheme.typography.labelMedium,
                        color = if (turn.role == "user") AegisColors.VoiceOrange else AegisColors.Emerald,
                    )
                    if (turn.role == "assistant") {
                        IconButton(onClick = { viewModel.speakTurn(turn.content) }, modifier = Modifier.size(28.dp)) {
                            Icon(Icons.Default.VolumeUp, "Replay", modifier = Modifier.size(16.dp))
                        }
                    }
                }
                Text(turn.content, style = MaterialTheme.typography.bodyMedium)
            }
        }

        // Text fallback input
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = manualInput,
                    onValueChange = { manualInput = it },
                    placeholder = { Text("Type command or question...") },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(14.dp),
                    singleLine = true,
                )
                IconButton(
                    onClick = {
                        viewModel.submitVoiceUtterance(manualInput, onNavigateTarget)
                        manualInput = ""
                    },
                    enabled = manualInput.isNotBlank(),
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, "Send", tint = AegisColors.VoiceOrange)
                }
            }
        }
    }
}
