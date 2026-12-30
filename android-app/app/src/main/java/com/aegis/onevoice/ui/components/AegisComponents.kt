package com.aegis.onevoice.ui.components

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aegis.onevoice.ui.theme.AegisColors

@Composable
fun AegisCard(
    modifier: Modifier = Modifier,
    borderColor: Color = AegisColors.Border,
    containerColor: Color = AegisColors.CardSurface,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    if (onClick != null) {
        Card(
            onClick = onClick,
            modifier = modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = containerColor),
            border = BorderStroke(1.dp, borderColor),
        ) {
            Column(modifier = Modifier.padding(16.dp), content = content)
        }
    } else {
        Card(
            modifier = modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            colors = CardDefaults.cardColors(containerColor = containerColor),
            border = BorderStroke(1.dp, borderColor),
        ) {
            Column(modifier = Modifier.padding(16.dp), content = content)
        }
    }
}

@Composable
fun StatusPill(
    label: String,
    accent: Color,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(8.dp),
        color = accent.copy(alpha = 0.14f),
        border = BorderStroke(1.dp, accent.copy(alpha = 0.4f)),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(accent)
            )
            Spacer(Modifier.width(6.dp))
            Text(
                text = label.uppercase(),
                fontSize = 10.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.SemiBold,
                color = accent,
            )
        }
    }
}

@Composable
fun MetricTile(
    label: String,
    value: String,
    accent: Color,
    modifier: Modifier = Modifier,
    subtext: String? = null,
) {
    AegisCard(modifier = modifier, borderColor = accent.copy(alpha = 0.35f)) {
        Text(
            text = label.uppercase(),
            style = MaterialTheme.typography.labelMedium,
            color = AegisColors.TextSecondary,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = value,
            fontSize = 24.sp,
            fontWeight = FontWeight.Bold,
            color = accent,
        )
        if (!subtext.isNullOrBlank()) {
            Spacer(Modifier.height(2.dp))
            Text(text = subtext, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
fun SyncStatusBanner(
    dataSource: String,
    warning: String?,
    pendingCount: Int,
) {
    if (warning.isNullOrBlank() && pendingCount == 0 && dataSource == "firestore_live") return
    val accent = when (dataSource) {
        "firestore_live" -> AegisColors.ElectricBlueLight
        "offline_cache" -> AegisColors.Amber
        else -> AegisColors.Amber
    }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = accent.copy(alpha = 0.12f),
        border = BorderStroke(1.dp, accent.copy(alpha = 0.4f)),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                imageVector = Icons.Default.CloudOff,
                contentDescription = null,
                tint = accent,
                modifier = Modifier.size(18.dp),
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = warning ?: "Showing $dataSource data",
                    fontSize = 12.sp,
                    color = AegisColors.TextPrimary,
                )
                if (pendingCount > 0) {
                    Text(
                        text = "$pendingCount pending offline action(s) queued — NOT synced to server yet.",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = accent,
                    )
                }
            }
        }
    }
}

/**
 * Live audio energy waveform driven strictly by real SpeechRecognizer RMS dB levels.
 */
@Composable
fun LiveVoiceWaveform(
    bars: List<Float>,
    activeColor: Color,
    isActive: Boolean,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.height(56.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        bars.forEach { level ->
            val targetHeight by animateDpAsState(
                targetValue = (8f + (level.coerceIn(0.08f, 1.0f) * 44f)).dp,
                label = "bar"
            )
            Box(
                modifier = Modifier
                    .width(5.dp)
                    .height(targetHeight)
                    .clip(RoundedCornerShape(3.dp))
                    .background(if (isActive) activeColor else AegisColors.Border)
            )
        }
    }
}

fun severityColor(severity: String): Color = when (severity.lowercase()) {
    "high", "expired", "overdue", "critical" -> AegisColors.Crimson
    "medium", "review", "under review", "attention needed" -> AegisColors.Amber
    "low", "resolved", "compliant", "valid", "applicable" -> AegisColors.Emerald
    else -> AegisColors.ElectricBlueLight
}
