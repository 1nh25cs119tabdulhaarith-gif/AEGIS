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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aegis.onevoice.core.compliance.ComplianceEngine
import com.aegis.onevoice.core.model.AegisModule
import com.aegis.onevoice.ui.AegisUiState
import com.aegis.onevoice.ui.components.AegisCard
import com.aegis.onevoice.ui.components.MetricTile
import com.aegis.onevoice.ui.components.StatusPill
import com.aegis.onevoice.ui.components.SyncStatusBanner
import com.aegis.onevoice.ui.components.severityColor
import com.aegis.onevoice.ui.theme.AegisColors

@Composable
fun DashboardScreen(
    state: AegisUiState,
    onRefresh: () -> Unit,
    onSelectOrg: (String) -> Unit,
    onOpenModule: (AegisModule) -> Unit,
    onOpenAssistant: () -> Unit,
    onOpenVoice: () -> Unit,
    onOpenNotifications: () -> Unit,
) {
    val readiness = state.readiness
    val highRisks = state.risks.filter { it.severity == "high" }
    val openDeadlines = state.snapshot.deadlines.filter { it.status == "open" }
        .sortedBy { it.dueDate }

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
                    Text(
                        text = state.activeOrganisation?.name ?: "AEGIS Command Centre",
                        style = MaterialTheme.typography.headlineMedium,
                    )
                    Text(
                        text = "${state.activeOrganisation?.jurisdiction ?: "India"} · ${state.snapshot.dataSource.replace("_", " ").uppercase()}",
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
                IconButton(onClick = onRefresh, enabled = !state.isRefreshing) {
                    Icon(Icons.Default.Refresh, "Sync workspace", tint = AegisColors.ElectricBlueLight)
                }
            }
        }

        item {
            SyncStatusBanner(
                dataSource = state.snapshot.dataSource,
                warning = state.snapshot.syncWarning,
                pendingCount = state.pendingQueue.size,
            )
        }

        // Organisation switcher chips (multi-tenant isolation)
        if (state.snapshot.organisations.size > 1) {
            item {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    item {
                        FilterChip(
                            selected = state.activeOrgId == "all",
                            onClick = { onSelectOrg("all") },
                            label = { Text("All Orgs") },
                        )
                    }
                    items(state.snapshot.organisations) { org ->
                        FilterChip(
                            selected = state.activeOrgId == org.id,
                            onClick = { onSelectOrg(org.id) },
                            label = { Text(org.name.take(20)) },
                        )
                    }
                }
            }
        }

        // AI & Voice primary launch bar
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = onOpenAssistant,
                    modifier = Modifier.weight(1f).height(48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = AegisColors.ElectricBlue),
                ) {
                    Icon(Icons.Default.AutoAwesome, null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Ask AEGIS AI", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
                OutlinedButton(
                    onClick = onOpenVoice,
                    modifier = Modifier.weight(1f).height(48.dp),
                ) {
                    Icon(Icons.Default.Mic, null, tint = AegisColors.VoiceOrange, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Voice OS", fontSize = 13.sp, color = AegisColors.TextPrimary)
                }
            }
        }

        // Executive KPIs
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricTile(
                    label = "Readiness",
                    value = readiness?.score?.let { "$it%" } ?: "—",
                    accent = when {
                        (readiness?.score ?: 0) >= 80 -> AegisColors.Emerald
                        (readiness?.score ?: 0) >= 50 -> AegisColors.Amber
                        else -> AegisColors.Crimson
                    },
                    subtext = readiness?.scope?.replace("_", " "),
                    modifier = Modifier.weight(1f),
                )
                MetricTile(
                    label = "High Risks",
                    value = highRisks.size.toString(),
                    accent = if (highRisks.isEmpty()) AegisColors.Emerald else AegisColors.Crimson,
                    subtext = "${state.risks.size} total open",
                    modifier = Modifier.weight(1f),
                )
            }
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricTile(
                    label = "Deadlines",
                    value = openDeadlines.size.toString(),
                    accent = AegisColors.Violet,
                    subtext = "${readiness?.overdueDeadlinesCount ?: 0} overdue",
                    modifier = Modifier.weight(1f),
                )
                MetricTile(
                    label = "Policies",
                    value = "${readiness?.policiesCompliant ?: 0}/${readiness?.policiesTotal ?: 0}",
                    accent = AegisColors.ElectricBlueLight,
                    subtext = "compliant",
                    modifier = Modifier.weight(1f),
                )
            }
        }

        // Quick 12-module carousel
        item {
            Text(
                text = "QUICK MODULE ACCESS (ALL 12)",
                style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.padding(top = 4.dp),
            )
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(AegisModule.entries) { module ->
                    AssistChip(
                        onClick = { onOpenModule(module) },
                        label = {
                            Text(
                                text = "${module.number} ${module.displayName}",
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace,
                            )
                        },
                    )
                }
            }
        }

        // High-priority Risks
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("RISK SUMMARY", style = MaterialTheme.typography.labelMedium)
                Text(
                    text = "${state.unreadNotificationCount} alerts",
                    style = MaterialTheme.typography.labelMedium,
                    color = AegisColors.Crimson,
                )
            }
        }

        if (state.risks.isEmpty()) {
            item {
                AegisCard {
                    Text("No open compliance risks detected.", style = MaterialTheme.typography.bodyMedium)
                }
            }
        } else {
            items(state.risks.take(4)) { risk ->
                AegisCard(
                    borderColor = severityColor(risk.severity).copy(alpha = 0.4f),
                    onClick = {
                        when (risk.source) {
                            "VERITAS" -> onOpenModule(AegisModule.VERITAS)
                            "REGULUS" -> onOpenModule(AegisModule.REGULUS)
                            else -> onOpenModule(AegisModule.CHRONOS)
                        }
                    }
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        StatusPill(label = "${risk.source} · ${risk.severity}", accent = severityColor(risk.severity))
                        StatusPill(label = risk.dataOrigin, accent = if (risk.dataOrigin == "real") AegisColors.Emerald else AegisColors.Amber)
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(risk.title, style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(4.dp))
                    Text(risk.summary, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                }
            }
        }

        // Upcoming Deadlines
        item { Text("UPCOMING & OVERDUE DEADLINES", style = MaterialTheme.typography.labelMedium) }
        items(openDeadlines.take(3)) { dl ->
            val delta = ComplianceEngine.daysUntil(dl.dueDate) ?: 0L
            val accent = if (delta < 0) AegisColors.Crimson else if (delta <= 7) AegisColors.Amber else AegisColors.ElectricBlueLight
            AegisCard(onClick = { onOpenModule(AegisModule.CHRONOS) }) {
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(dl.title, style = MaterialTheme.typography.titleMedium)
                        Text("${dl.authority} · Due ${dl.dueDate}", style = MaterialTheme.typography.bodySmall)
                    }
                    StatusPill(
                        label = if (delta < 0) "${-delta}d overdue" else "${delta}d left",
                        accent = accent
                    )
                }
            }
        }

        // Regulatory Updates
        item { Text("REGULATORY UPDATES", style = MaterialTheme.typography.labelMedium) }
        items(state.snapshot.regulatoryUpdates.take(2)) { upd ->
            AegisCard(onClick = { onOpenModule(AegisModule.REGULUS) }) {
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(upd.authority, style = MaterialTheme.typography.labelMedium, color = AegisColors.ElectricBlueLight)
                        Spacer(Modifier.height(2.dp))
                        Text(upd.title, style = MaterialTheme.typography.titleMedium)
                        Text(upd.summary, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                    }
                    Icon(Icons.Default.ChevronRight, null, tint = AegisColors.TextMuted)
                }
            }
        }

        // Recent Activity
        item {
            Text("RECENT ACTIVITY & NOTIFICATIONS", style = MaterialTheme.typography.labelMedium)
            Spacer(Modifier.height(6.dp))
            AegisCard(onClick = onOpenNotifications) {
                Text(
                    text = "Open Notification Centre (${state.unreadNotificationCount} unread)",
                    style = MaterialTheme.typography.titleMedium,
                    color = AegisColors.ElectricBlueLight,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    text = "Backend status: ${state.backendStatusText}",
                    style = MaterialTheme.typography.bodySmall,
                )
                if (state.snapshot.auditLogs.isNotEmpty()) {
                    val last = state.snapshot.auditLogs.first()
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Latest audit: [${last.module}] ${last.action} — ${last.details.take(80)}",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = AegisColors.TextMuted,
                    )
                }
            }
        }
    }
}
