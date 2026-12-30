package com.aegis.onevoice.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aegis.onevoice.BuildConfig
import com.aegis.onevoice.core.model.NotificationItem
import com.aegis.onevoice.ui.AegisUiState
import com.aegis.onevoice.ui.components.AegisCard
import com.aegis.onevoice.ui.components.StatusPill
import com.aegis.onevoice.ui.components.severityColor
import com.aegis.onevoice.ui.theme.AegisColors

@Composable
fun NotificationsScreen(
    notifications: List<NotificationItem>,
    readIds: Set<String>,
    onMarkRead: (String) -> Unit,
    onMarkAllRead: () -> Unit,
    onOpenTarget: (String) -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Notification Centre", style = MaterialTheme.typography.headlineMedium)
                if (notifications.isNotEmpty()) {
                    TextButton(onClick = onMarkAllRead) { Text("Mark all read") }
                }
            }
            Text(
                "Overdue deadlines, high-risk findings, regulatory updates, and human approvals.",
                style = MaterialTheme.typography.bodySmall,
            )
        }

        if (notifications.isEmpty()) {
            item {
                AegisCard {
                    Text("No active compliance notifications.", style = MaterialTheme.typography.bodyMedium)
                }
            }
        } else {
            items(notifications, key = { it.id }) { n ->
                val unread = n.id !in readIds
                AegisCard(
                    borderColor = if (unread) severityColor(n.severity).copy(alpha = 0.6f) else AegisColors.Border,
                    onClick = {
                        onMarkRead(n.id)
                        onOpenTarget(n.targetModule)
                    }
                ) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        StatusPill(n.category.replace("_", " "), severityColor(n.severity))
                        StatusPill(n.dataOrigin, if (n.dataOrigin == "real") AegisColors.Emerald else AegisColors.Amber)
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(n.title, style = MaterialTheme.typography.titleMedium)
                    Text(n.message, style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "Tap to open ${n.targetModule.uppercase()} · ${n.timestampIso}",
                        fontSize = 10.sp,
                        fontFamily = FontFamily.Monospace,
                        color = AegisColors.TextMuted,
                    )
                }
            }
        }
    }
}

@Composable
fun ProfileSettingsScreen(
    state: AegisUiState,
    currentApiBaseUrl: String,
    onUpdateApiBaseUrl: (String) -> Unit,
    onSyncNow: () -> Unit,
    onCheckBackend: () -> Unit,
    onSignOut: () -> Unit,
) {
    val session = state.session
    var apiUrlInput by remember(currentApiBaseUrl) { mutableStateOf(currentApiBaseUrl) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            AegisCard {
                Text("ACCOUNT & ROLE", style = MaterialTheme.typography.labelMedium, color = AegisColors.ElectricBlueLight)
                Spacer(Modifier.height(8.dp))
                Text(session?.displayName ?: "Signed out", style = MaterialTheme.typography.titleLarge)
                Text(session?.email.orEmpty(), style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    StatusPill(session?.role?.label ?: "Employee", AegisColors.ElectricBlueLight)
                    if (session?.isPlatformAdmin == true) StatusPill("ADMIN", AegisColors.Emerald)
                    if (session?.isDemoPreview == true) StatusPill("PREVIEW MODE", AegisColors.Amber)
                }
            }
        }

        item {
            AegisCard {
                Text("SHARED BACKEND & DATABASE", style = MaterialTheme.typography.labelMedium, color = AegisColors.ElectricBlueLight)
                Spacer(Modifier.height(6.dp))
                Text("Firebase Project: ${BuildConfig.FIREBASE_PROJECT_ID}", fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                Text("Firestore DB ID: ${BuildConfig.FIRESTORE_DATABASE_ID}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = AegisColors.TextSecondary)
                Text("API Health: ${state.backendStatusText}", style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = apiUrlInput,
                    onValueChange = { apiUrlInput = it },
                    label = { Text("AEGIS Backend Base URL") },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    singleLine = true,
                )
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = { onUpdateApiBaseUrl(apiUrlInput) },
                        colors = ButtonDefaults.buttonColors(containerColor = AegisColors.ElectricBlue),
                    ) { Text("Save URL") }
                    OutlinedButton(onClick = onCheckBackend) { Text("Test Health") }
                }
            }
        }

        item {
            AegisCard {
                Text("OFFLINE SYNC QUEUE (${state.pendingQueue.size})", style = MaterialTheme.typography.labelMedium, color = AegisColors.Amber)
                Spacer(Modifier.height(6.dp))
                if (state.pendingQueue.isEmpty()) {
                    Text("All queued actions are synchronized.", style = MaterialTheme.typography.bodySmall)
                } else {
                    state.pendingQueue.forEach { item ->
                        Text("• ${item.label} (attempts: ${item.attempts})", style = MaterialTheme.typography.bodySmall)
                    }
                }
                Spacer(Modifier.height(8.dp))
                Button(
                    onClick = onSyncNow,
                    enabled = !state.isRefreshing,
                    colors = ButtonDefaults.buttonColors(containerColor = AegisColors.ElectricBlue),
                ) { Text("Sync & Flush Queue Now") }
            }
        }

        item {
            AegisCard {
                Text("SECURITY GUARANTEES", style = MaterialTheme.typography.labelMedium, color = AegisColors.Emerald)
                Spacer(Modifier.height(6.dp))
                Text("• Hardware-backed AES-256 EncryptedSharedPreferences", style = MaterialTheme.typography.bodySmall)
                Text("• HTTPS-only network policy (no cleartext in production)", style = MaterialTheme.typography.bodySmall)
                Text("• Zero Gemini API keys embedded in APK", style = MaterialTheme.typography.bodySmall)
                Text("• 12-hour session expiry & org-scoped isolation", style = MaterialTheme.typography.bodySmall)
            }
        }

        item {
            OutlinedButton(
                onClick = onSignOut,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("Sign Out & Clear Local Session", color = AegisColors.Crimson)
            }
        }
    }
}
