package com.aegis.onevoice.ui.screens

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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.AssistChip
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aegis.onevoice.ui.AegisUiState
import com.aegis.onevoice.ui.components.AegisCard
import com.aegis.onevoice.ui.components.StatusPill
import com.aegis.onevoice.ui.theme.AegisColors

private val ASSISTANT_PROMPTS = listOf(
    "Summarize my highest-priority compliance risks and overdue deadlines.",
    "What missing evidence blocks pending VERITAS cases?",
    "Which registrations are needed to expand from Karnataka to Maharashtra?",
    "Explain my current PRISM readiness score.",
)

@Composable
fun AssistantScreen(
    state: AegisUiState,
    onSend: (String) -> Unit,
    onStop: () -> Unit,
    onToggleWebSearch: (Boolean) -> Unit,
    onNavigateModule: (String) -> Unit,
    onSpeak: (String) -> Unit,
) {
    var input by remember { mutableStateOf("") }
    val listState = rememberLazyListState()

    LaunchedEffect(state.assistantTurns.size) {
        if (state.assistantTurns.isNotEmpty()) {
            listState.animateScrollToItem(state.assistantTurns.lastIndex)
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Central AI Assistant", style = MaterialTheme.typography.titleLarge)
                Text(
                    "Streaming SSE · Smart routing · Workspace-aware",
                    style = MaterialTheme.typography.labelMedium,
                )
            }
            FilterChip(
                selected = state.assistantUseWebSearch,
                onClick = { onToggleWebSearch(!state.assistantUseWebSearch) },
                label = { Text("Web Grounding", fontSize = 11.sp) },
            )
        }

        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (state.assistantTurns.isEmpty()) {
                item {
                    Text(
                        "Ask about your compliance posture, deadlines, policies, or expansion steps:",
                        style = MaterialTheme.typography.bodySmall,
                    )
                    Spacer(Modifier.height(10.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        ASSISTANT_PROMPTS.forEach { prompt ->
                            AegisCard(onClick = { onSend(prompt) }) {
                                Text(prompt, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
            } else {
                items(state.assistantTurns, key = { it.id }) { turn ->
                    val isUser = turn.role == "user"
                    AegisCard(
                        containerColor = if (isUser) AegisColors.CardElevated else AegisColors.CardSurface,
                        borderColor = if (isUser) AegisColors.ElectricBlue.copy(alpha = 0.45f) else AegisColors.Border,
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = if (isUser) "YOU" else "AEGIS AI",
                                style = MaterialTheme.typography.labelMedium,
                                color = if (isUser) AegisColors.ElectricBlueLight else AegisColors.Emerald,
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                if (turn.cached) {
                                    StatusPill("CACHED", AegisColors.Emerald)
                                    Spacer(Modifier.width(6.dp))
                                }
                                if (!turn.model.isNullOrBlank()) {
                                    Text(
                                        text = turn.model,
                                        fontSize = 9.sp,
                                        fontFamily = FontFamily.Monospace,
                                        color = AegisColors.TextMuted,
                                    )
                                }
                                if (!isUser && !turn.streaming && turn.content.isNotBlank()) {
                                    IconButton(onClick = { onSpeak(turn.content) }, modifier = Modifier.size(28.dp)) {
                                        Icon(Icons.Default.VolumeUp, "Speak", tint = AegisColors.TextSecondary, modifier = Modifier.size(16.dp))
                                    }
                                }
                            }
                        }
                        Spacer(Modifier.height(6.dp))
                        if (turn.streaming && turn.content.isBlank()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
                                Spacer(Modifier.width(8.dp))
                                Text("Connecting to stream...", style = MaterialTheme.typography.bodySmall)
                            }
                        } else {
                            Text(turn.content, style = MaterialTheme.typography.bodyMedium)
                        }
                        if (!turn.suggestedModule.isNullOrBlank() && turn.suggestedModule != "overview") {
                            TextButton(
                                onClick = { onNavigateModule(turn.suggestedModule) },
                                contentPadding = PaddingValues(0.dp),
                            ) {
                                Text("Open ${turn.suggestedModule.uppercase()}", fontSize = 12.sp)
                                Spacer(Modifier.width(4.dp))
                                Icon(Icons.AutoMirrored.Filled.ArrowForward, null, modifier = Modifier.size(14.dp))
                            }
                        }
                    }
                }
            }
        }

        if (state.assistantTurns.isNotEmpty()) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(ASSISTANT_PROMPTS.take(2)) { p ->
                    AssistChip(onClick = { onSend(p) }, label = { Text(p.take(28) + "…", fontSize = 11.sp) })
                }
            }
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                placeholder = { Text("Ask AEGIS AI...") },
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(14.dp),
                maxLines = 3,
            )
            if (state.assistantStreaming) {
                IconButton(onClick = onStop) {
                    Icon(Icons.Default.Stop, "Stop stream", tint = AegisColors.Crimson)
                }
            } else {
                IconButton(
                    onClick = {
                        onSend(input)
                        input = ""
                    },
                    enabled = input.isNotBlank(),
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, "Send", tint = AegisColors.ElectricBlueLight)
                }
            }
        }
    }
}
