package com.voiceguard.client.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

/**
 * Full-screen cinematic black intro mirroring web WelcomeScreen.jsx.
 * Always dark vignette with emerald glow; tapping triggers smooth upward slide.
 */
@Composable
fun WelcomeScreen(
    onFinished: () -> Unit,
) {
    var visible by remember { mutableStateOf(true) }
    var navigating by remember { mutableStateOf(false) }

    LaunchedEffect(navigating) {
        if (navigating) {
            delay(680L)
            onFinished()
        }
    }

    AnimatedVisibility(
        visible = visible,
        enter = fadeIn(tween(500)),
        exit = slideOutVertically(
            targetOffsetY = { -it },
            animationSpec = tween(durationMillis = 680, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)),
        ),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        listOf(Color(0xFF000000), Color(0xFF0B0E0C), Color(0xFF000000))
                    )
                )
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    role = Role.Button,
                    onClickLabel = "Tap to enter VoiceGuard",
                ) {
                    if (!navigating) {
                        visible = false
                        navigating = true
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            // Subtle emerald radial atmosphere matching web intro
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.radialGradient(
                            colors = listOf(Color(0x1C10B981), Color.Transparent),
                            radius = 900f,
                        )
                    )
            )

            Column(
                modifier = Modifier.padding(horizontal = 28.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(
                    text = "WELCOME",
                    style = TextStyle(
                        color = Color.White,
                        fontSize = 44.sp,
                        fontWeight = FontWeight.Black,
                        letterSpacing = 7.sp,
                        shadow = Shadow(
                            color = Color(0x8810B981),
                            offset = Offset.Zero,
                            blurRadius = 32f,
                        ),
                    ),
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    text = "TO VOICEGUARD",
                    color = Color.White.copy(alpha = 0.78f),
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Medium,
                    letterSpacing = 5.5.sp,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(44.dp))
                Text(
                    text = "TAP ANYWHERE TO CONTINUE",
                    color = Color(0xFF34D399).copy(alpha = 0.85f),
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 2.5.sp,
                )
            }
        }
    }
}
