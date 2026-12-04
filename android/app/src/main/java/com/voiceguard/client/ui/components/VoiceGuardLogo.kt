package com.voiceguard.client.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.voiceguard.client.ui.theme.VoiceGuardTheme

/**
 * Dynamic vector VoiceGuard mark mirroring vg-mark.svg.
 * Switches cleanly between Emerald (Guest) and Orange (Authenticated).
 */
@Composable
fun VoiceGuardLogo(
    size: Dp = 36.dp,
    modifier: Modifier = Modifier,
) {
    val colors = VoiceGuardTheme.colors
    val shape = RoundedCornerShape(10.dp)
    Box(
        modifier = modifier
            .size(size)
            .shadow(6.dp, shape, ambientColor = colors.glow, spotColor = colors.glow)
            .clip(shape)
            .background(Color(0xFF090807))
            .border(1.dp, colors.secondary.copy(alpha = 0.45f), shape)
    ) {
        Canvas(modifier = Modifier.size(size)) {
            val sx = this.size.width / 64f
            val sy = this.size.height / 64f
            val path = Path().apply {
                moveTo(14f * sx, 32f * sy)
                lineTo(18f * sx, 32f * sy)
                lineTo(22f * sx, 44f * sy)
                lineTo(28f * sx, 20f * sy)
                lineTo(34f * sx, 48f * sy)
                lineTo(39f * sx, 28f * sy)
                lineTo(43f * sx, 36f * sy)
                lineTo(49f * sx, 36f * sy)
            }
            drawPath(
                path = path,
                color = colors.primary,
                style = Stroke(
                    width = 3.6f * sx,
                    cap = StrokeCap.Round,
                    join = StrokeJoin.Round,
                ),
            )
            drawCircle(
                color = colors.brightAccent,
                radius = 2.8f * sx,
                center = Offset(51.5f * sx, 36f * sy),
            )
        }
    }
}
