package com.voiceguard.client.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.voiceguard.client.R
import com.voiceguard.client.data.model.ThemeSurface

val AlluraFontFamily = FontFamily(Font(R.font.allura_regular, FontWeight.Normal))

@Immutable
data class VoiceGuardColors(
    val isAuthenticated: Boolean,
    val isDark: Boolean,
    val primary: Color,
    val secondary: Color,
    val brightAccent: Color,
    val darkAccent: Color,
    val glow: Color,
    val pageBackgroundTop: Color,
    val pageBackgroundMid: Color,
    val pageBackgroundBottom: Color,
    val cardSurface: Color,
    val cardBorder: Color,
    val navBarSurface: Color,
    val waveStrokePrimary: Color,
    val waveStrokeSecondary: Color,
    val waveStrokeTertiary: Color,
    val waveFill: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val semanticDanger: Color,
    val semanticWarning: Color,
)

private val GuestDarkColors = VoiceGuardColors(
    isAuthenticated = false,
    isDark = true,
    primary = Color(0xFF10B981),
    secondary = Color(0xFF34D399),
    brightAccent = Color(0xFF6EE7B7),
    darkAccent = Color(0xFF059669),
    glow = Color(0x5910B981),
    pageBackgroundTop = Color(0xFF042016),
    pageBackgroundMid = Color(0xFF050908),
    pageBackgroundBottom = Color(0xFF030504),
    cardSurface = Color(0xC4061610),
    cardBorder = Color(0x4734D399),
    navBarSurface = Color(0xE8050C09),
    waveStrokePrimary = Color(0x6B10B981),
    waveStrokeSecondary = Color(0x5934D399),
    waveStrokeTertiary = Color(0x4D059669),
    waveFill = Color(0x1410B981),
    textPrimary = Color.White,
    textSecondary = Color(0xFFD1FAE5),
    semanticDanger = Color(0xFFEF4444),
    semanticWarning = Color(0xFFF59E0B),
)

private val GuestLightColors = VoiceGuardColors(
    isAuthenticated = false,
    isDark = false,
    primary = Color(0xFF10B981),
    secondary = Color(0xFF34D399),
    brightAccent = Color(0xFF6EE7B7),
    darkAccent = Color(0xFF059669),
    glow = Color(0x5910B981),
    pageBackgroundTop = Color(0xFFDCFCE7),
    pageBackgroundMid = Color(0xFFD1FAE5),
    pageBackgroundBottom = Color(0xFFE6F9EF),
    cardSurface = Color(0xEB064836), // Deep green translucent panel keeping white text crisp
    cardBorder = Color(0x8810B981),
    navBarSurface = Color(0xF0043E2E),
    waveStrokePrimary = Color(0x6E059669),
    waveStrokeSecondary = Color(0x6610B981),
    waveStrokeTertiary = Color(0x54047857),
    waveFill = Color(0x1610B981),
    textPrimary = Color.White,
    textSecondary = Color(0xFFE2FCEE),
    semanticDanger = Color(0xFFEF4444),
    semanticWarning = Color(0xFFF59E0B),
)

private val AuthDarkColors = VoiceGuardColors(
    isAuthenticated = true,
    isDark = true,
    primary = Color(0xFFF97316),
    secondary = Color(0xFFFB923C),
    brightAccent = Color(0xFFFF7518),
    darkAccent = Color(0xFFEA580C),
    glow = Color(0x59F97316),
    pageBackgroundTop = Color(0xFF2C1508),
    pageBackgroundMid = Color(0xFF170D07),
    pageBackgroundBottom = Color(0xFF0C0603),
    cardSurface = Color(0xCC1D1009),
    cardBorder = Color(0x5CFB923C),
    navBarSurface = Color(0xEA170D07),
    waveStrokePrimary = Color(0x73F97316),
    waveStrokeSecondary = Color(0x63FF7518),
    waveStrokeTertiary = Color(0x4DEA580C),
    waveFill = Color(0x16F97316),
    textPrimary = Color.White,
    textSecondary = Color(0xFFFFEDD5),
    semanticDanger = Color(0xFFEF4444),
    semanticWarning = Color(0xFFF59E0B),
)

private val AuthLightColors = VoiceGuardColors(
    isAuthenticated = true,
    isDark = false,
    primary = Color(0xFFF97316),
    secondary = Color(0xFFFB923C),
    brightAccent = Color(0xFFFF7518),
    darkAccent = Color(0xFFEA580C),
    glow = Color(0x59F97316),
    pageBackgroundTop = Color(0xFFFFE1C2), // Exact website peach #FFE1C2
    pageBackgroundMid = Color(0xFFFFD5AD),
    pageBackgroundBottom = Color(0xFFFFEAD5),
    cardSurface = Color(0xEA7C2A0E), // Rich orange translucent card keeping white text crisp
    cardBorder = Color(0x99FB923C),
    navBarSurface = Color(0xF06E240C),
    waveStrokePrimary = Color(0x70EA580C),
    waveStrokeSecondary = Color(0x6BF97316),
    waveStrokeTertiary = Color(0x59C2410C),
    waveFill = Color(0x16F97316),
    textPrimary = Color.White,
    textSecondary = Color(0xFFFFF7ED),
    semanticDanger = Color(0xFFEF4444),
    semanticWarning = Color(0xFFF59E0B),
)

val LocalVoiceGuardColors = staticCompositionLocalOf { GuestDarkColors }

object VoiceGuardTheme {
    val colors: VoiceGuardColors
        @Composable
        get() = LocalVoiceGuardColors.current
}

private val VoiceGuardTypography = Typography(
    displaySmall = TextStyle(fontSize = 30.sp, fontWeight = FontWeight.Black, color = Color.White),
    headlineMedium = TextStyle(fontSize = 24.sp, fontWeight = FontWeight.Bold, color = Color.White),
    titleLarge = TextStyle(fontSize = 19.sp, fontWeight = FontWeight.Bold, color = Color.White),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Color.White),
    bodyLarge = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Normal, color = Color.White),
    bodyMedium = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Normal, color = Color.White),
    labelLarge = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = Color.White),
    labelSmall = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = Color.White),
)

@Composable
fun VoiceGuardTheme(
    isAuthenticated: Boolean,
    surface: ThemeSurface,
    content: @Composable () -> Unit,
) {
    val isDark = surface == ThemeSurface.DARK
    val vgColors = when {
        isAuthenticated && isDark -> AuthDarkColors
        isAuthenticated && !isDark -> AuthLightColors
        !isAuthenticated && isDark -> GuestDarkColors
        else -> GuestLightColors
    }

    val m3Scheme = if (isDark) {
        darkColorScheme(
            primary = vgColors.primary,
            secondary = vgColors.secondary,
            tertiary = vgColors.brightAccent,
            background = vgColors.pageBackgroundMid,
            surface = vgColors.cardSurface,
            onPrimary = Color.White,
            onSecondary = Color.White,
            onBackground = Color.White,
            onSurface = Color.White,
            error = vgColors.semanticDanger,
        )
    } else {
        lightColorScheme(
            primary = vgColors.primary,
            secondary = vgColors.secondary,
            tertiary = vgColors.brightAccent,
            background = vgColors.pageBackgroundTop,
            surface = vgColors.cardSurface,
            onPrimary = Color.White,
            onSecondary = Color.White,
            onBackground = Color.White,
            onSurface = Color.White,
            error = vgColors.semanticDanger,
        )
    }

    CompositionLocalProvider(LocalVoiceGuardColors provides vgColors) {
        MaterialTheme(
            colorScheme = m3Scheme,
            typography = VoiceGuardTypography,
            content = content,
        )
    }
}
