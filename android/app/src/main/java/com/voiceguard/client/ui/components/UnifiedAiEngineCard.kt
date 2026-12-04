package com.voiceguard.client.ui.components

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.voiceguard.client.ui.theme.VoiceGuardTheme

/**
 * Unified AI Engine status & model card mirroring the website card:
 * green decorative lighting for guests, orange (#F97316 / #FB923C / #FF7518) when authenticated.
 * Always displays real backend readiness from GET /api/health.
 */
@Composable
fun UnifiedAiEngineCard(
    statusLabel: String,
    isHealthy: Boolean,
    modifier: Modifier = Modifier,
) {
    val colors = VoiceGuardTheme.colors
    val infiniteTransition = rememberInfiniteTransition(label = "engine_bars")
    val barRatios = listOf(0.35f, 0.72f, 0.55f, 0.95f, 0.62f, 0.85f, 0.45f, 0.90f, 0.50f, 0.76f, 0.42f, 0.65f)
    val cardShape = RoundedCornerShape(20.dp)

    Column(
        modifier = modifier
            .fillMaxWidth()
            .shadow(12.dp, cardShape, ambientColor = colors.glow, spotColor = colors.glow)
            .clip(cardShape)
            .background(colors.cardSurface)
            .border(1.dp, colors.secondary.copy(alpha = 0.48f), cardShape)
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.primary.copy(alpha = 0.22f))
                        .border(1.dp, colors.secondary.copy(alpha = 0.45f), RoundedCornerShape(10.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Filled.GraphicEq,
                        contentDescription = null,
                        tint = colors.secondary,
                        modifier = Modifier.size(20.dp),
                    )
                }
                Text(
                    text = "Unified AI Engine",
                    color = Color.White,
                    fontSize = 15.5.sp,
                    fontWeight = FontWeight.Bold,
                )
            }

            Box(
                modifier = Modifier
                    .clip(CircleShape)
                    .background(
                        if (isHealthy) colors.primary.copy(alpha = 0.22f)
                        else colors.semanticDanger.copy(alpha = 0.22f)
                    )
                    .border(
                        1.dp,
                        if (isHealthy) colors.secondary.copy(alpha = 0.55f)
                        else colors.semanticDanger.copy(alpha = 0.55f),
                        CircleShape,
                    )
                    .padding(horizontal = 12.dp, vertical = 5.dp),
            ) {
                Text(
                    text = statusLabel,
                    color = Color.White,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }

        // Animated Waveform Bar Container
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(92.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(
                    Brush.radialGradient(
                        listOf(colors.primary.copy(alpha = 0.16f), Color(0xAA000000))
                    )
                )
                .border(1.dp, colors.secondary.copy(alpha = 0.28f), RoundedCornerShape(14.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                barRatios.forEachIndexed { idx, ratio ->
                    val scale by infiniteTransition.animateFloat(
                        initialValue = 0.62f,
                        targetValue = 1.15f,
                        animationSpec = infiniteRepeatable(
                            animation = tween(
                                durationMillis = 1200 + (idx % 4) * 220,
                                delayMillis = idx * 65,
                                easing = FastOutSlowInEasing,
                            ),
                            repeatMode = RepeatMode.Reverse,
                        ),
                        label = "bar_$idx",
                    )
                    Box(
                        modifier = Modifier
                            .width(7.dp)
                            .height((ratio * 60f).dp)
                            .graphicsLayer { scaleY = scale }
                            .clip(CircleShape)
                            .background(
                                Brush.verticalGradient(
                                    listOf(colors.brightAccent, colors.primary, colors.darkAccent)
                                )
                            )
                    )
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            EngineModelChip(
                title = "AASIST",
                subtitle = "ASVspoof2019 LA",
                modifier = Modifier.weight(1f),
            )
            EngineModelChip(
                title = "ECAPA-TDNN",
                subtitle = "192-D Speaker Match",
                modifier = Modifier.weight(1f),
            )
        }
    }
}

@Composable
private fun EngineModelChip(
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier,
) {
    val colors = VoiceGuardTheme.colors
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color(0x55000000))
            .border(1.dp, colors.secondary.copy(alpha = 0.34f), RoundedCornerShape(12.dp))
            .padding(vertical = 10.dp, horizontal = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(text = title, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = subtitle,
            color = Color.White.copy(alpha = 0.78f),
            fontSize = 11.sp,
        )
    }
}
