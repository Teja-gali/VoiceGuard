package com.voiceguard.client.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.voiceguard.client.audio.LoadedAudioClip
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

@Composable
fun AudioSlotCard(
    title: String,
    badge: String,
    clip: LoadedAudioClip?,
    isRecordingThisSlot: Boolean,
    recordingElapsedMs: Long,
    liveAmplitude: Float,
    isPlayingThisClip: Boolean,
    playbackPosMs: Int,
    playbackDurMs: Int,
    onUploadClick: () -> Unit,
    onStartRecord: () -> Unit,
    onStopRecord: () -> Unit,
    onCancelRecord: () -> Unit,
    onTogglePlay: () -> Unit,
    onSeekFraction: (Float) -> Unit,
    onReplace: () -> Unit,
    onRemove: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = VoiceGuardTheme.colors
    val shape = RoundedCornerShape(18.dp)

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.cardSurface)
            .border(1.dp, colors.cardBorder, shape)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(text = title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Box(
                modifier = Modifier
                    .clip(CircleShape)
                    .background(Color.White.copy(alpha = 0.08f))
                    .border(1.dp, colors.secondary.copy(alpha = 0.35f), CircleShape)
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(text = badge, color = Color.White.copy(alpha = 0.85f), fontSize = 11.sp)
            }
        }

        if (isRecordingThisSlot) {
            val sec = (recordingElapsedMs / 1000).toInt()
            val minPart = sec / 60
            val secPart = sec % 60
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color(0x557F1D1D))
                    .border(1.dp, colors.semanticDanger.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "Recording 16 kHz Mono PCM · ${String.format(Locale.US, "%d:%02d", minPart, secPart)}",
                        color = Color.White,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.sp,
                    )
                }
                LinearProgressIndicator(
                    progress = { liveAmplitude.coerceIn(0f, 1f) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(8.dp)
                        .clip(CircleShape),
                    color = colors.primary,
                    trackColor = Color.White.copy(alpha = 0.16f),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(
                        onClick = onStopRecord,
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.primary,
                            contentColor = Color.White,
                        ),
                    ) {
                        Icon(Icons.Filled.Stop, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Stop & Use")
                    }
                    OutlinedButton(
                        onClick = onCancelRecord,
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                    ) {
                        Icon(Icons.Filled.Close, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Cancel")
                    }
                }
            }
        } else if (clip == null) {
            Text(
                text = "Upload WAV, MP3, OGG, M4A, FLAC, WebM (max 15 MB) or record clear speech (3–10s recommended).",
                color = Color.White.copy(alpha = 0.78f),
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = onUploadClick,
                    modifier = Modifier
                        .weight(1f)
                        .height(46.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                    border = androidx.compose.foundation.BorderStroke(1.dp, colors.secondary.copy(alpha = 0.5f)),
                ) {
                    Icon(Icons.Filled.UploadFile, contentDescription = null, tint = colors.secondary, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Upload Audio", fontSize = 13.sp)
                }
                Button(
                    onClick = onStartRecord,
                    modifier = Modifier
                        .weight(1f)
                        .height(46.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.primary,
                        contentColor = Color.White,
                    ),
                ) {
                    Icon(Icons.Filled.Mic, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Record", fontSize = 13.sp)
                }
            }
        } else {
            val kbText = String.format(Locale.US, "%.1f KB", clip.sizeBytes / 1024.0)
            val durText = String.format(Locale.US, "%.2fs", clip.durationSec)
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color.Black.copy(alpha = 0.30f))
                    .border(1.dp, colors.secondary.copy(alpha = 0.30f), RoundedCornerShape(14.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    IconButton(
                        onClick = onTogglePlay,
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .background(colors.primary),
                    ) {
                        Icon(
                            imageVector = if (isPlayingThisClip) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                            contentDescription = if (isPlayingThisClip) "Pause audio" else "Play audio",
                            tint = Color.White,
                        )
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = clip.displayName,
                            color = Color.White,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 13.5.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = "${clip.formatExtension.uppercase(Locale.US)} · $durText · ${clip.sampleRateHz} Hz · $kbText",
                            color = Color.White.copy(alpha = 0.72f),
                            fontSize = 11.5.sp,
                        )
                    }
                }

                // Inline waveform preview + playback scrubber
                val progress = if (isPlayingThisClip && playbackDurMs > 0) {
                    (playbackPosMs.toFloat() / playbackDurMs.toFloat()).coerceIn(0f, 1f)
                } else {
                    0f
                }

                TimeDomainWaveformChart(
                    bars = clip.acoustics.waveform64,
                    progress = progress,
                    onScrub = { frac -> if (isPlayingThisClip) onSeekFraction(frac) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp),
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedButton(
                        onClick = onReplace,
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = 0.25f)),
                    ) {
                        Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Replace", fontSize = 12.sp)
                    }
                    OutlinedButton(
                        onClick = onStartRecord,
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = 0.25f)),
                    ) {
                        Icon(Icons.Filled.Mic, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Re-record", fontSize = 12.sp)
                    }
                    OutlinedButton(
                        onClick = onRemove,
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.semanticDanger),
                        border = androidx.compose.foundation.BorderStroke(1.dp, colors.semanticDanger.copy(alpha = 0.45f)),
                    ) {
                        Icon(Icons.Filled.Delete, contentDescription = "Remove audio", modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
    }
}

@Composable
fun TimeDomainWaveformChart(
    bars: List<Float>,
    progress: Float = 0f,
    zoomLevel: Float = 1f,
    onScrub: ((Float) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val colors = VoiceGuardTheme.colors
    Canvas(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xBB090A0D))
            .border(1.dp, colors.secondary.copy(alpha = 0.25f), RoundedCornerShape(10.dp))
            .pointerInput(onScrub) {
                if (onScrub != null) {
                    detectTapGestures { offset ->
                        if (size.width > 0) {
                            onScrub((offset.x / size.width).coerceIn(0f, 1f))
                        }
                    }
                }
            }
            .padding(horizontal = 6.dp, vertical = 4.dp),
    ) {
        val midY = size.height / 2f
        drawLine(
            color = Color.White.copy(alpha = 0.14f),
            start = Offset(0f, midY),
            end = Offset(size.width, midY),
            strokeWidth = 1.5f,
        )

        if (bars.isEmpty()) return@Canvas
        val visibleCount = (bars.size / zoomLevel.coerceIn(1f, 8f)).toInt().coerceAtLeast(12)
        val sliced = bars.take(visibleCount)
        val step = size.width / sliced.size
        val barWidth = (step * 0.68f).coerceAtLeast(2f)

        sliced.forEachIndexed { idx, amp ->
            val x = idx * step
            val frac = idx.toFloat() / sliced.size
            val isPlayed = progress > 0f && frac <= progress
            val h = (amp.coerceIn(0f, 1f) * (size.height * 0.9f)).coerceAtLeast(4f)
            drawRect(
                color = if (isPlayed) colors.brightAccent else colors.primary,
                topLeft = Offset(x, midY - h / 2f),
                size = Size(barWidth, h),
            )
        }

        if (progress > 0f) {
            val px = progress.coerceIn(0f, 1f) * size.width
            drawLine(
                color = Color.White,
                start = Offset(px, 0f),
                end = Offset(px, size.height),
                strokeWidth = 2.5f,
            )
        }
    }
}

enum class SpectrogramPalette(val label: String) {
    ADAPTIVE("Adaptive"),
    VIRIDIS("Viridis"),
    INFERNO("Inferno"),
}

@Composable
fun SpectrogramHeatmapChart(
    slices: List<List<Int>>,
    bands: Int,
    sampleRateHz: Int,
    durationSec: Double,
    palette: SpectrogramPalette,
    showVocoderLine: Boolean,
    onInspectCoordinate: ((timeSec: Double, freqHz: Int) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val colors = VoiceGuardTheme.colors
    Canvas(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xFF07090D))
            .border(1.dp, colors.secondary.copy(alpha = 0.25f), RoundedCornerShape(10.dp))
            .pointerInput(durationSec, sampleRateHz) {
                if (onInspectCoordinate != null) {
                    detectTapGestures { offset ->
                        val tRatio = (offset.x / max(1, size.width)).coerceIn(0f, 1f)
                        val fRatio = 1f - (offset.y / max(1, size.height)).coerceIn(0f, 1f)
                        val t = tRatio * durationSec
                        val f = (fRatio * (sampleRateHz / 2.0)).toInt()
                        onInspectCoordinate(t, f)
                    }
                }
            },
    ) {
        if (slices.isEmpty() || bands <= 0) return@Canvas
        val colW = size.width / slices.size
        val rowH = size.height / bands

        for (x in slices.indices) {
            val slice = slices[x]
            for (y in 0 until min(bands, slice.size)) {
                val v = slice[y] / 255f
                val cellColor = when (palette) {
                    SpectrogramPalette.VIRIDIS -> Color(
                        red = (if (v < 0.5f) v * 2f * 68f else 68f + (v - 0.5f) * 2f * 185f) / 255f,
                        green = (if (v < 0.5f) v * 2f * 180f else 180f + (v - 0.5f) * 2f * 51f) / 255f,
                        blue = (if (v < 0.5f) 120f + v * 60f else 150f - (v - 0.5f) * 226f).coerceIn(0f, 255f) / 255f,
                    )
                    SpectrogramPalette.INFERNO -> Color(
                        red = min(255f, v * 320f) / 255f,
                        green = max(0f, (v - 0.3f) * 350f).coerceAtMost(255f) / 255f,
                        blue = (if (v < 0.3f) v * 540f else max(0f, 180f - (v - 0.3f) * 250f)).coerceIn(0f, 255f) / 255f,
                    )
                    SpectrogramPalette.ADAPTIVE -> if (colors.isAuthenticated) {
                        Color(
                            red = min(255f, 25f + v * 230f) / 255f,
                            green = min(255f, 8f + v * 135f) / 255f,
                            blue = (if (v > 0.75f) (v - 0.75f) * 665f else 8f).coerceAtMost(255f) / 255f,
                        )
                    } else {
                        Color(
                            red = (if (v > 0.7f) (v - 0.7f) * 660f else 5f).coerceAtMost(255f) / 255f,
                            green = min(255f, v * 280f) / 255f,
                            blue = (if (v < 0.5f) v * 280f else 140f + (v - 0.5f) * 230f).coerceAtMost(255f) / 255f,
                        )
                    }
                }
                val topY = size.height - (y + 1) * rowH
                drawRect(
                    color = cellColor,
                    topLeft = Offset(x * colW, topY),
                    size = Size(colW + 0.8f, rowH + 0.8f),
                )
            }
        }

        if (showVocoderLine && sampleRateHz > 16000) {
            val nyquist = sampleRateHz / 2f
            val yRatio = (8000f / nyquist).coerceIn(0f, 1f)
            val lineY = size.height - yRatio * size.height
            drawLine(
                color = Color(0xFFEF4444),
                start = Offset(0f, lineY),
                end = Offset(size.width, lineY),
                strokeWidth = 2.5f,
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f)),
            )
        }
    }
}
