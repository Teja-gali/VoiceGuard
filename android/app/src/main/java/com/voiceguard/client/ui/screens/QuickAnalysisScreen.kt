package com.voiceguard.client.ui.screens

import androidx.compose.foundation.BorderStroke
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
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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

@Composable
fun QuickAnalysisScreen(
    uiState: MainUiState,
    recordingElapsedMs: Long,
    liveAmplitude: Float,
    playingClipId: String?,
    isPlaying: Boolean,
    playbackPosMs: Int,
    playbackDurMs: Int,
    onUploadClick: (AudioSlotRole) -> Unit,
    onStartRecord: (AudioSlotRole) -> Unit,
    onStopRecord: () -> Unit,
    onCancelRecord: () -> Unit,
    onTogglePlay: (com.voiceguard.client.audio.LoadedAudioClip) -> Unit,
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
    var showRefSection by remember { mutableStateOf(uiState.referenceClip != null) }
    var chartTab by remember { mutableStateOf(0) } // 0 = Waveform, 1 = Spectrogram
    var specPalette by remember { mutableStateOf(SpectrogramPalette.ADAPTIVE) }
    var inspectedCoord by remember { mutableStateOf<String?>(null) }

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
                Text("UNIFIED AI AUDIO WORKSPACE", color = colors.secondary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Text("Quick Voice Analysis", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Black)
                Text(
                    "Analyze a single voice with AASIST or attach an optional reference recording for ECAPA-TDNN speaker verification and combined risk assessment.",
                    color = Color.White.copy(alpha = 0.82f),
                    fontSize = 12.5.sp,
                )
            }
        }

        // Target Voice Slot
        item {
            AudioSlotCard(
                title = "Target Voice Sample",
                badge = "file (required)",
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

        // Optional Reference Voice Slot
        item {
            if (!showRefSection && uiState.referenceClip == null) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(colors.cardSurface)
                        .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text("Optional Reference Voice", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Text(
                        "Attach a known genuine 3–10s reference voice to unlock ECAPA-TDNN speaker verification and Combined AASIST + ECAPA analysis.",
                        color = Color.White.copy(alpha = 0.78f),
                        fontSize = 12.sp,
                    )
                    OutlinedButton(
                        onClick = { showRefSection = true },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        border = BorderStroke(1.dp, colors.secondary.copy(alpha = 0.5f)),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("Attach Reference Voice")
                    }
                }
            } else {
                AudioSlotCard(
                    title = "Optional Reference Voice",
                    badge = "file1 (optional)",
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
                    onRemove = {
                        onRemoveClip(AudioSlotRole.REFERENCE)
                        showRefSection = false
                    },
                )
            }
        }

        if (!uiState.audioLoadError.isNullOrBlank()) {
            item {
                ErrorCard(message = uiState.audioLoadError)
            }
        }

        // Visual Waveform & STFT Spectrogram of loaded Target Clip
        uiState.targetClip?.let { target ->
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
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Acoustic Signal Inspection", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            ModePill("Waveform", chartTab == 0) { chartTab = 0 }
                            ModePill("Spectrogram", chartTab == 1) { chartTab = 1 }
                        }
                    }

                    if (chartTab == 0) {
                        TimeDomainWaveformChart(
                            bars = target.acoustics.waveformHiRes,
                            progress = if (isPlaying && playingClipId == target.id && playbackDurMs > 0) {
                                (playbackPosMs.toFloat() / playbackDurMs.toFloat()).coerceIn(0f, 1f)
                            } else 0f,
                            modifier = Modifier.fillMaxWidth().height(120.dp),
                        )
                    } else {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            SpectrogramPalette.entries.forEach { pal ->
                                ModePill(pal.label, specPalette == pal) { specPalette = pal }
                            }
                        }
                        SpectrogramHeatmapChart(
                            slices = target.acoustics.spectrogramSlices,
                            bands = target.acoustics.spectrogramBands,
                            sampleRateHz = target.sampleRateHz,
                            durationSec = target.durationSec,
                            palette = specPalette,
                            showVocoderLine = true,
                            onInspectCoordinate = { t, f ->
                                inspectedCoord = "T: ${String.format("%.2fs", t)} · F: $f Hz"
                            },
                            modifier = Modifier.fillMaxWidth().height(150.dp),
                        )
                        inspectedCoord?.let {
                            Text(it, color = colors.secondary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        // Scan Mode Selector & Trigger Controls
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
                Text("AASIST Scan Mode", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    ModePill(
                        label = "Quick Scan (~4.04s)",
                        selected = uiState.scanMode == "first_window",
                        modifier = Modifier.weight(1f),
                    ) { onSetScanMode("first_window") }
                    ModePill(
                        label = "Full Recording",
                        selected = uiState.scanMode == "full_recording",
                        modifier = Modifier.weight(1f),
                    ) { onSetScanMode("full_recording") }
                }
                Text(
                    text = if (uiState.scanMode == "first_window") {
                        "Quick Scan scores the validated first ~4.04s (64,600 samples) window. Speech beyond 4.04s is not inspected unless you switch to Full Recording."
                    } else {
                        "Full Recording runs sequential 4.04s AASIST windows across the entire recording, preserving per-window scores without diluting localized splices."
                    },
                    color = Color.White.copy(alpha = 0.76f),
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                )

                if (uiState.isAnalyzing) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(color = colors.primary, modifier = Modifier.size(22.dp), strokeWidth = 2.5.dp)
                            Spacer(Modifier.width(10.dp))
                            Text("Running neural inference on backend CPU...", color = Color.White, fontSize = 13.sp)
                        }
                        TextButton(onClick = onCancelAnalysis) {
                            Text("Cancel", color = colors.semanticWarning)
                        }
                    }
                } else if (uiState.referenceClip == null) {
                    Button(
                        onClick = onRunDetection,
                        enabled = uiState.targetClip != null,
                        colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth().height(50.dp),
                    ) {
                        Text("Analyze Voice", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    }
                } else {
                    Button(
                        onClick = onRunCombined,
                        enabled = uiState.targetClip != null,
                        colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                    ) {
                        Text("Run Combined AASIST + ECAPA Analysis", fontWeight = FontWeight.Bold)
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            onClick = onRunSpeakerVerify,
                            enabled = uiState.targetClip != null,
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        ) {
                            Text("Speaker Only", fontSize = 12.5.sp)
                        }
                        OutlinedButton(
                            onClick = onRunDetection,
                            enabled = uiState.targetClip != null,
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        ) {
                            Text("AASIST Target", fontSize = 12.5.sp)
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

        item { Spacer(Modifier.height(20.dp)) }
    }
}

@Composable
fun ModePill(
    label: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    Button(
        onClick = onClick,
        modifier = modifier.height(38.dp),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = if (selected) colors.primary else Color.White.copy(alpha = 0.08f),
            contentColor = Color.White,
        ),
        shape = RoundedCornerShape(10.dp),
    ) {
        Text(label, fontSize = 12.sp, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium)
    }
}

@Composable
fun ErrorCard(message: String) {
    val colors = VoiceGuardTheme.colors
    Text(
        text = message,
        color = Color.White,
        fontSize = 13.sp,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.semanticDanger.copy(alpha = 0.25f))
            .border(1.dp, colors.semanticDanger.copy(alpha = 0.6f), RoundedCornerShape(14.dp))
            .padding(14.dp),
    )
}
