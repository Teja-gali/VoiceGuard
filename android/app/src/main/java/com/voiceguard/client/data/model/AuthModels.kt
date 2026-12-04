package com.voiceguard.client.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * UI theme surfaces synchronized between Guest/Authenticated users and Dark/Light preference.
 */
enum class ThemeSurface {
    DARK,
    LIGHT,
}

/**
 * Navigation identifiers matching Android bottom tabs and the 6 feature tools.
 */
enum class FeatureKind(
    val route: String,
    val title: String,
    val tag: String,
    val shortSummary: String,
) {
    AI_VOICE_DETECTION(
        route = "feature/ai_voice_detection",
        title = "AI Voice Detection",
        tag = "Feature 01 · AASIST Anti-Spoofing",
        shortSummary = "Detect synthetic speech via pretrained AASIST neural scoring with Quick (~4.04s) & Full Recording modes.",
    ),
    GENUINE_VOICE_ANALYSIS(
        route = "feature/genuine_voice_analysis",
        title = "Genuine Voice Analysis",
        tag = "Feature 02 · AASIST + Biomarkers",
        shortSummary = "Authenticate speech alongside non-neural jitter, shimmer, HNR, and pitch biomarkers.",
    ),
    SPEAKER_VERIFICATION(
        route = "feature/speaker_verification",
        title = "Speaker Verification",
        tag = "Feature 03 · ECAPA-TDNN",
        shortSummary = "Compare two voices via 192-D ECAPA-TDNN embeddings and documented 0.25 cosine similarity threshold.",
    ),
    AUDIO_COMPARISON(
        route = "feature/audio_comparison",
        title = "Audio Comparison",
        tag = "Feature 04 · Dual Analysis",
        shortSummary = "Dual waveforms, duration/energy deltas, and one-tap ECAPA or Combined AASIST+ECAPA verification.",
    ),
    WAVEFORM_VISUALIZATION(
        route = "feature/waveform_visualization",
        title = "Waveform Visualization",
        tag = "Feature 05 · Time-Domain",
        shortSummary = "Interactive Canvas time-domain waveform inspection with 1x–8x zoom, scrubbing, and True Peak/RMS metrics.",
    ),
    SPECTROGRAM_ANALYSIS(
        route = "feature/spectrogram_analysis",
        title = "Spectrogram Analysis",
        tag = "Feature 06 · Frequency-Domain",
        shortSummary = "2D STFT spectrogram heatmap with Viridis, Inferno & Adaptive palettes plus 8 kHz vocoder reference line.",
    ),
}

@Serializable
data class StoredUserSession(
    val accessToken: String,
    val refreshToken: String = "",
    val expiresAtEpochSec: Long = 0L,
    val userId: String = "",
    val email: String = "",
    val authFullName: String = "",
    val provider: String = "email",
)

data class AuthUserDisplay(
    val id: String,
    val email: String,
    val displayName: String,
    val preferredName: String,
    val avatarUrl: String?,
    val provider: String,
    val createdAt: String?,
)

/**
 * Mirrors website username resolution priority strictly without exposing full email in greeting:
 * 1. Preferred profile full_name
 * 2. Supabase user_metadata full_name
 * 3. Google display name metadata
 * 4. Email prefix before '@'
 */
fun resolveDisplayUsername(
    profileFullName: String?,
    metadataFullName: String?,
    googleName: String?,
    email: String?,
): String {
    profileFullName?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    metadataFullName?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    googleName?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    val cleanEmail = email?.trim().orEmpty()
    if ('@' in cleanEmail) {
        return cleanEmail.substringBefore('@').ifBlank { "User" }
    }
    return "User"
}
