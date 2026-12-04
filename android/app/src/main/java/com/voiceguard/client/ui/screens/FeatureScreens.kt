package com.voiceguard.client.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.voiceguard.client.audio.LoadedAudioClip
import com.voiceguard.client.data.model.FeatureKind
import com.voiceguard.client.ui.components.AudioSlotCard
import com.voiceguard.client.ui.components.CombinedResultCard
import com.voiceguard.client.ui.components.DetectionResultCard
import com.voiceguard.client.ui.components.SpeakerResultCard
import com.voiceguard.client.ui.components.SpectrogramHeatmapChart
import com.voiceguard.client.ui.components.SpectrogramPalette
import com.voiceguard.client.ui.components.TimeDomainWaveformChart
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import com.voiceguard.client.viewmodel.AudioSlotRole
import com.voiceguard.client.viewmodel.MainUiState
import java.util.Locale
import kotlin.math.abs

/**
 * Functional screens for all 6 VoiceGuard tools:
 * 1. AI Voice Detection
 * 2. Genuine Voice Analysis
 * 3. Speaker Verification
 * 4. Audio Comparison
 * 5. Waveform Visualization
 * 6. Spectrogram Analysis
 */
@Composable
fun FeatureWorkspaceScreen(
    feature: FeatureKind,
    uiState: MainUiState,
    recordingElapsedMs: Long,
    liveAmplitude: Float,
    playingClipId: String?,
    isPlaying: Boolean,
    playbackPosMs: Int,
    playbackDurMs: Int,
    onBack: () -> Unit,
    onUploadClick: (AudioSlotRole) -> Unit,
    onStartRecord: (AudioSlotRole) -> Unit,
    onStopRecord: () -> Unit,
    onCancelRecord: () -> Unit,
    onTogglePlay: (LoadedAudioClip) -> Unit,
    onSeekFraction: (Float) -> Unit,
    onRemoveClip: (AudioSlotRole) -> Unit,
    onSetScanMode: (String) -> Unit,
    onRunDetection: () -> Unit,
    onRunSpeakerVerify: () -> Unit,
    onRunCombined: () -> Unit,
    onCancelAnalysis: () -> Unit,
    onResetResults: () -> Unit,
    onSaveHistory: () -> Unit,
    onExportPdf: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    val needsDualInputs = feature == FeatureKind.SPEAKER_VERIFICATION || feature == FeatureKind.AUDIO_COMPARISON
    var waveformZoom by remember { mutableFloatStateOf(1f) }
    var spectrogramPalette by remember { mutableStateOf(SpectrogramPalette.ADAPTIVE) }
    var show8kLine by remember { mutableStateOf(true) }
    var cursorInfo by remember { mutableStateOf<String?>(null) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(colors.cardSurface)
                    .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onBack, modifier = Modifier.size(34.dp)) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                    }
                    Spacer(Modifier.width(6.dp))
                    Text(feature.tag, color = colors.secondary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                }
                Text(feature.title, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Black)
                Text(feature.shortSummary, color = Color.White.copy(alpha = 0.82f), fontSize = 12.5.sp)
            }
        }

        if (needsDualInputs) {
            item {
                AudioSlotCard(
                    title = "Reference Voice",
                    badge = "file1 (required)",
                    clip = uiState.referenceClip,
                    isRecordingThisSlot = uiState.recordingRole == AudioSlotRole.REFERENCE,
                    recordingElapsedMs = recordingElapsedMs,
                    liveAmplitude = liveAmplitude,
                    isPlayingThisClip = isPlaying && playingClipId == uiState.referenceClip?.id,
                    playbackPosMs = playbackPosMs,
                    playbackDurMs = playbackDurMs,
                    onUploadClick = { onUploadClick(AudioSlotRole.REFERENCE) },
                    onStartRecord = { onStartRecord(AudioSlotRole.REFERENCE) },
                    onStopRecord = onStopRecord,
                    onCancelRecord = onCancelRecord,
                    onTogglePlay = { uiState.referenceClip?.let(onTogglePlay) },
                    onSeekFraction = onSeekFraction,
                    onReplace = { onUploadClick(AudioSlotRole.REFERENCE) },
                    onRemove = { onRemoveClip(AudioSlotRole.REFERENCE) },
                )
            }
        }

        item {
            AudioSlotCard(
                title = if (needsDualInputs) "Comparison / Suspected Voice" else "Target Voice Recording",
                badge = if (needsDualInputs) "file2 (required)" else "file",
                clip = uiState.targetClip,
                isRecordingThisSlot = uiState.recordingRole == AudioSlotRole.TARGET,
                recordingElapsedMs = recordingElapsedMs,
                liveAmplitude = liveAmplitude,
                isPlayingThisClip = isPlaying && playingClipId == uiState.targetClip?.id,
                playbackPosMs = playbackPosMs,
                playbackDurMs = playbackDurMs,
                onUploadClick = { onUploadClick(AudioSlotRole.TARGET) },
                onStartRecord = { onStartRecord(AudioSlotRole.TARGET) },
                onStopRecord = onStopRecord,
                onCancelRecord = onCancelRecord,
                onTogglePlay = { uiState.targetClip?.let(onTogglePlay) },
                onSeekFraction = onSeekFraction,
                onReplace = { onUploadClick(AudioSlotRole.TARGET) },
                onRemove = { onRemoveClip(AudioSlotRole.TARGET) },
            )
        }

        if (!uiState.audioLoadError.isNullOrBlank()) {
            item { ErrorCard(message = uiState.audioLoadError) }
        }

        // Feature-specific analytical modules
        when (feature) {
            FeatureKind.AI_VOICE_DETECTION, FeatureKind.GENUINE_VOICE_ANALYSIS -> {
                if (feature == FeatureKind.GENUINE_VOICE_ANALYSIS && uiState.targetClip != null) {
                    val ac = uiState.targetClip.acoustics
                    item {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(colors.cardSurface)
                                .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
                                .padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text("Vocal Biomarkers (Non-Neural Acoustics)", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.5.sp)
                            Text(
                                "Jitter: ${ac.jitterPercent?.let { String.format(Locale.US, "%.2f%%", it) } ?: "N/A"} · Shimmer: ${ac.shimmerPercent?.let { String.format(Locale.US, "%.2f%%", it) } ?: "N/A"} · Est SNR: ${ac.hnrDb?.let { String.format(Locale.US, "%.1f dB", it) } ?: "N/A"} · F0: ${ac.estimatedF0Hz?.let { "${it.toInt()} Hz" } ?: "N/A"}",
                                color = colors.secondary,
                                fontSize = 12.5.sp,
                            )
                        }
                    }
                }

                item {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(colors.cardSurface)
                            .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            ModePill("Quick Scan (~4.04s)", uiState.scanMode == "first_window", Modifier.weight(1f)) {
                                onSetScanMode("first_window")
                            }
                            ModePill("Full Recording", uiState.scanMode == "full_recording", Modifier.weight(1f)) {
                                onSetScanMode("full_recording")
                            }
                        }
                        if (uiState.isAnalyzing) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                CircularProgressIndicator(color = colors.primary, modifier = Modifier.size(24.dp))
                                OutlinedButton(onClick = onCancelAnalysis) { Text("Cancel", color = Color.White) }
                            }
                        } else {
                            Button(
                                onClick = onRunDetection,
                                enabled = uiState.targetClip != null,
                                colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                            ) {
                                Text(if (feature == FeatureKind.GENUINE_VOICE_ANALYSIS) "Run Genuine Voice AASIST Verification" else "Run AI Voice Detection", fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }

            FeatureKind.SPEAKER_VERIFICATION, FeatureKind.AUDIO_COMPARISON -> {
                if (feature == FeatureKind.AUDIO_COMPARISON && uiState.referenceClip != null && uiState.targetClip != null) {
                    val ref = uiState.referenceClip
                    val cmp = uiState.targetClip
                    item {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(colors.cardSurface)
                                .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
                                .padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text("Side-by-Side Acoustic Delta", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.5.sp)
                            Text(
                                "Duration Δ: ${String.format(Locale.US, "%.2fs", abs(ref.durationSec - cmp.durationSec))} · RMS Δ: ${String.format(Locale.US, "%.4f", abs(ref.acoustics.rmsEnergy - cmp.acoustics.rmsEnergy))}",
                                color = colors.secondary,
                                fontSize = 12.5.sp,
                            )
                        }
                    }
                }

                item {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(colors.cardSurface)
                            .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        val ready = uiState.referenceClip != null && uiState.targetClip != null
                        if (uiState.isAnalyzing) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                CircularProgressIndicator(color = colors.primary, modifier = Modifier.size(24.dp))
                                OutlinedButton(onClick = onCancelAnalysis) { Text("Cancel", color = Color.White) }
                            }
                        } else {
                            Button(
                                onClick = onRunSpeakerVerify,
                                enabled = ready,
                                colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
                                modifier = Modifier.fillMaxWidth().height(48.dp),
                            ) {
                                Text("Compare Speakers (ECAPA-TDNN)", fontWeight = FontWeight.Bold)
                            }
                            if (feature == FeatureKind.AUDIO_COMPARISON) {
                                OutlinedButton(
                                    onClick = onRunCombined,
                                    enabled = ready,
                                    modifier = Modifier.fillMaxWidth(),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                                ) {
                                    Text("Run Combined AASIST + ECAPA Analysis")
                                }
                            }
                        }
                    }
                }
            }

            FeatureKind.WAVEFORM_VISUALIZATION -> {
                uiState.targetClip?.let { clip ->
                    item {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(18.dp))
                                .background(colors.cardSurface)
                                .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
                                .padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Text("Interactive Waveform Zoom", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(1f, 2f, 4f, 8f).forEach { z ->
                                    ModePill("${z.toInt()}x", waveformZoom == z, Modifier.weight(1f)) { waveformZoom = z }
                                }
                            }
                            TimeDomainWaveformChart(
                                bars = clip.acoustics.waveformHiRes,
                                progress = if (isPlaying && playingClipId == clip.id && playbackDurMs > 0) {
                                    (playbackPosMs.toFloat() / playbackDurMs.toFloat()).coerceIn(0f, 1f)
                                } else 0f,
                                zoomLevel = waveformZoom,
                                onScrub = { frac -> if (isPlaying && playingClipId == clip.id) onSeekFraction(frac) },
                                modifier = Modifier.fillMaxWidth().height(175.dp),
                            )
                            Text(
                                "True Peak: ${String.format(Locale.US, "%.4f", clip.acoustics.peakAmplitude)} · RMS: ${String.format(Locale.US, "%.4f", clip.acoustics.rmsEnergy)} · F0: ${clip.acoustics.estimatedF0Hz?.let { "${it.toInt()} Hz" } ?: "N/A"}",
                                color = colors.secondary,
                                fontSize = 12.sp,
                            )
                        }
                    }
                }
            }

            FeatureKind.SPECTROGRAM_ANALYSIS -> {
                uiState.targetClip?.let { clip ->
                    item {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(18.dp))
                                .background(colors.cardSurface)
                                .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
                                .padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Text("2D STFT Frequency Spectrogram", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                SpectrogramPalette.entries.forEach { p ->
                                    ModePill(p.label, spectrogramPalette == p, Modifier.weight(1f)) { spectrogramPalette = p }
                                }
                            }
                            ModePill(if (show8kLine) "8 kHz Line: ON" else "8 kHz Line: OFF", show8kLine) {
                                show8kLine = !show8kLine
                            }
                            SpectrogramHeatmapChart(
                                slices = clip.acoustics.spectrogramSlices,
                                bands = clip.acoustics.spectrogramBands,
                                sampleRateHz = clip.sampleRateHz,
                                durationSec = clip.durationSec,
                                palette = spectrogramPalette,
                                showVocoderLine = show8kLine,
                                onInspectCoordinate = { t, f ->
                                    cursorInfo = "Tapped Coordinate -> Time: ${String.format(Locale.US, "%.2fs", t)} · Frequency: $f Hz"
                                },
                                modifier = Modifier.fillMaxWidth().height(200.dp),
                            )
                            Text(
                                cursorInfo ?: "Tap anywhere on the spectrogram to inspect time (s) & frequency (Hz). Nyquist: ${clip.sampleRateHz / 2} Hz.",
                                color = colors.secondary,
                                fontSize = 12.sp,
                            )
                        }
                    }
                }
            }
        }

        if (!uiState.analysisError.isNullOrBlank()) {
            item { ErrorCard(message = uiState.analysisError) }
        }

        uiState.detectionResult?.let { det ->
            item {
                DetectionResultCard(
                    result = det,
                    acoustics = uiState.targetClip?.acoustics,
                    savingHistory = uiState.savingHistory,
                    savedStatus = uiState.savedHistoryMessage,
                    onExportPdf = onExportPdf,
                    onSaveHistory = onSaveHistory,
                    onReset = onResetResults,
                )
            }
        }
        uiState.speakerResult?.let { spk ->
            item {
                SpeakerResultCard(
                    result = spk,
                    savingHistory = uiState.savingHistory,
                    savedStatus = uiState.savedHistoryMessage,
                    onExportPdf = onExportPdf,
                    onSaveHistory = onSaveHistory,
                    onReset = onResetResults,
                )
            }
        }
        uiState.combinedResult?.let { comb ->
            item {
                CombinedResultCard(
                    result = comb,
                    acoustics = uiState.targetClip?.acoustics,
                    savingHistory = uiState.savingHistory,
                    savedStatus = uiState.savedHistoryMessage,
                    onExportPdf = onExportPdf,
                    onSaveHistory = onSaveHistory,
                    onReset = onResetResults,
                )
            }
        }

        item { Spacer(Modifier.height(18.dp)) }
    }
}
