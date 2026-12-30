package com.aegis.onevoice.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * AEGIS Regulatory Intelligence OS — Dark Futuristic Enterprise Palette.
 * Obsidian Black + Deep Navy surfaces, Crimson & Electric-Blue accents.
 */
object AegisColors {
    val Obsidian = Color(0xFF050507)
    val DeepNavy = Color(0xFF0B1020)
    val CardSurface = Color(0xFF10172A)
    val CardElevated = Color(0xFF162038)
    val Border = Color(0xFF1F2B48)

    val ElectricBlue = Color(0xFF2563EB)
    val ElectricBlueLight = Color(0xFF60A5FA)
    val Crimson = Color(0xFFE11D48)
    val VoiceOrange = Color(0xFFF0491F)
    val Emerald = Color(0xFF10B981)
    val Amber = Color(0xFFF59E0B)
    val Violet = Color(0xFF8B5CF6)

    val TextPrimary = Color(0xFFF5F7FB)
    val TextSecondary = Color(0xFF94A3B8)
    val TextMuted = Color(0xFF64748B)
}

private val AegisDarkScheme = darkColorScheme(
    primary = AegisColors.ElectricBlue,
    onPrimary = Color.White,
    primaryContainer = Color(0xFF172B5C),
    onPrimaryContainer = AegisColors.ElectricBlueLight,
    secondary = AegisColors.Crimson,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFF4C0D22),
    onSecondaryContainer = Color(0xFFFDA4AF),
    tertiary = AegisColors.Emerald,
    background = AegisColors.Obsidian,
    onBackground = AegisColors.TextPrimary,
    surface = AegisColors.DeepNavy,
    onSurface = AegisColors.TextPrimary,
    surfaceVariant = AegisColors.CardSurface,
    onSurfaceVariant = AegisColors.TextSecondary,
    outline = AegisColors.Border,
    error = AegisColors.Crimson,
)

private val AegisTypography = Typography(
    headlineLarge = TextStyle(
        fontSize = 28.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.5).sp,
        color = AegisColors.TextPrimary,
    ),
    headlineMedium = TextStyle(
        fontSize = 22.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.3).sp,
        color = AegisColors.TextPrimary,
    ),
    titleLarge = TextStyle(
        fontSize = 18.sp,
        fontWeight = FontWeight.SemiBold,
        color = AegisColors.TextPrimary,
    ),
    titleMedium = TextStyle(
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        color = AegisColors.TextPrimary,
    ),
    bodyMedium = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = AegisColors.TextPrimary,
    ),
    bodySmall = TextStyle(
        fontSize = 12.sp,
        lineHeight = 17.sp,
        color = AegisColors.TextSecondary,
    ),
    labelMedium = TextStyle(
        fontSize = 11.sp,
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Medium,
        letterSpacing = 0.6.sp,
        color = AegisColors.TextSecondary,
    ),
)

@Composable
fun AegisTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = AegisDarkScheme,
        typography = AegisTypography,
        content = content,
    )
}
