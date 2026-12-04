package com.voiceguard.client.ui.components

import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

private data class WaveLayerConfig(
    val yRatio: Float,
    val baseAmplitude: Float,
    val frequency: Float,
    val speedFactor: Float,
    val strokeWidthPx: Float,
)

private val WAVE_LAYERS = listOf(
    WaveLayerConfig(0.18f, 24f, 0.0085f, 0.72f, 5.5f),
    WaveLayerConfig(0.36f, 34f, 0.0068f, -0.58f, 7.0f),
    WaveLayerConfig(0.55f, 28f, 0.0094f, 0.90f, 6.0f),
    WaveLayerConfig(0.74f, 36f, 0.0062f, -0.64f, 7.5f),
    WaveLayerConfig(0.89f, 22f, 0.0105f, 0.80f, 4.5f),
)

/**
 * Lightweight Compose Canvas flowing wave background for ALL FOUR theme states:
 * - Guest Dark (black + flowing emerald waves)
 * - Guest Light (soft mint #DCFCE7 + clearly visible flowing emerald waves)
 * - Auth Dark (black/#170D07 + flowing orange waves)
 * - Auth Light (#FFE1C2 peach + clearly visible flowing orange/amber waves)
 *
 * Pauses cleanly when app enters background, supports system reduced-motion fallback,
 * and reacts smoothly to real playback amplitude/bands without fabricating audio signals.
 */
@Composable
fun AudioWaveBackground(
    reactiveEnergy: Float,
    reactiveBands: List<Float>,
    modifier: Modifier = Modifier,
) {
    val colors = VoiceGuardTheme.colors
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current

    val reduceMotion = remember(context) {
        runCatching {
            Settings.Global.getFloat(
                context.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE,
                1.0f,
            ) <= 0.0f
        }.getOrDefault(false)
    }

    var isResumed by remember {
        mutableStateOf(lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED))
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, _ ->
            isResumed = lifecycleOwner.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    var phase by remember { mutableFloatStateOf(0f) }
    var smoothedEnergy by remember { mutableFloatStateOf(0f) }

    LaunchedEffect(isResumed, reduceMotion, reactiveEnergy) {
        if (!isResumed || reduceMotion) {
            smoothedEnergy = 0f
            return@LaunchedEffect
        }
        var lastNanos = 0L
        while (true) {
            withFrameNanos { frameNanos ->
                val dt = if (lastNanos == 0L) 0.016f else ((frameNanos - lastNanos) / 1_000_000_000f).coerceIn(0.001f, 0.05f)
                lastNanos = frameNanos
                val target = reactiveEnergy.coerceIn(0f, 1f)
                val alpha = if (target > smoothedEnergy) 0.25f else 0.08f
                smoothedEnergy += (target - smoothedEnergy) * alpha
                phase += dt * (0.95f + smoothedEnergy * 2.2f)
            }
        }
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(
                        colors.pageBackgroundTop,
                        colors.pageBackgroundMid,
                        colors.pageBackgroundBottom,
                    )
                )
            )
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            if (w <= 0f || h <= 0f) return@Canvas

            // Ambient radial corner lighting matching the website gradient
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(colors.glow.copy(alpha = if (colors.isDark) 0.34f else 0.24f), androidx.compose.ui.graphics.Color.Transparent),
                    center = Offset(w * 0.2f, h * 0.16f),
                    radius = w * 0.8f,
                ),
                center = Offset(w * 0.2f, h * 0.16f),
                radius = w * 0.8f,
            )

            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(colors.secondary.copy(alpha = if (colors.isDark) 0.22f else 0.18f), androidx.compose.ui.graphics.Color.Transparent),
                    center = Offset(w * 0.84f, h * 0.78f),
                    radius = w * 0.7f,
                ),
                center = Offset(w * 0.84f, h * 0.78f),
                radius = w * 0.7f,
            )

            val strokePalette = listOf(
                colors.waveStrokeSecondary,
                colors.waveStrokePrimary,
                colors.waveStrokeTertiary,
                colors.waveStrokePrimary.copy(alpha = colors.waveStrokePrimary.alpha * 0.85f),
                colors.waveStrokeSecondary.copy(alpha = colors.waveStrokeSecondary.alpha * 0.75f),
            )

            val stepX = (w / 44f).coerceAtLeast(16f)
            val liveFactor = 1f + smoothedEnergy * 2.35f

            WAVE_LAYERS.forEachIndexed { idx, layer ->
                val baseY = h * layer.yRatio
                val amp = layer.baseAmplitude * liveFactor
                val offset = phase * layer.speedFactor
                val path = Path()
                val fillPath = Path()

                var x = 0f
                var first = true
                while (x <= w + stepX) {
                    val normX = (x / w).coerceIn(0f, 0.999f)
                    val bandBoost = if (reactiveBands.isNotEmpty() && smoothedEnergy > 0.01f) {
                        val binIdx = (normX * reactiveBands.size).toInt().coerceIn(0, reactiveBands.lastIndex)
                        reactiveBands[binIdx] * 42f * (if (idx % 2 == 0) 1f else -0.75f)
                    } else {
                        0f
                    }

                    val h1 = sin(x * layer.frequency + offset + idx * 0.9f) * amp
                    val h2 = cos(x * layer.frequency * 0.56f - offset * 0.65f + idx * 1.4f) * (amp * 0.45f)
                    val y = baseY + h1 + h2 + bandBoost

                    if (first) {
                        path.moveTo(x, y)
                        fillPath.moveTo(x, y)
                        first = false
                    } else {
                        path.lineTo(x, y)
                        fillPath.lineTo(x, y)
                    }
                    x += stepX
                }

                // Subtle soft halo pass (lightweight blur alternative without RenderEffect overhead)
                val baseStroke = strokePalette[idx % strokePalette.size]
                drawPath(
                    path = path,
                    color = baseStroke.copy(alpha = baseStroke.alpha * 0.35f),
                    style = Stroke(
                        width = layer.strokeWidthPx * 2.6f,
                        cap = StrokeCap.Round,
                        join = StrokeJoin.Round,
                    ),
                )

                drawPath(
                    path = path,
                    color = baseStroke,
                    style = Stroke(
                        width = layer.strokeWidthPx,
                        cap = StrokeCap.Round,
                        join = StrokeJoin.Round,
                    ),
                )

                if (idx < 4) {
                    fillPath.lineTo(w + stepX, h)
                    fillPath.lineTo(0f, h)
                    fillPath.close()
                    drawPath(
                        path = fillPath,
                        color = colors.waveFill,
                    )
                }
            }
        }
    }
}
