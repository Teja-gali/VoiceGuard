package com.voiceguard.client.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.AudioFile
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Fingerprint
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.SettingsEthernet
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Waves
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.voiceguard.client.data.model.FeatureKind
import com.voiceguard.client.ui.components.UnifiedAiEngineCard
import com.voiceguard.client.ui.components.VoiceGuardLogo
import com.voiceguard.client.ui.theme.AlluraFontFamily
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import com.voiceguard.client.viewmodel.MainUiState

@Composable
fun HomeScreen(
    uiState: MainUiState,
    onToggleTheme: () -> Unit,
    onOpenBackendSettings: () -> Unit,
    onOpenLogin: () -> Unit,
    onOpenRegister: () -> Unit,
    onOpenQuickAnalysis: () -> Unit,
    onOpenFeature: (FeatureKind) -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    val featureIcons: Map<FeatureKind, ImageVector> = mapOf(
        FeatureKind.AI_VOICE_DETECTION to Icons.Filled.Shield,
        FeatureKind.GENUINE_VOICE_ANALYSIS to Icons.Filled.Psychology,
        FeatureKind.SPEAKER_VERIFICATION to Icons.Filled.Fingerprint,
        FeatureKind.AUDIO_COMPARISON to Icons.Filled.GraphicEq,
        FeatureKind.WAVEFORM_VISUALIZATION to Icons.Filled.AudioFile,
        FeatureKind.SPECTROGRAM_ANALYSIS to Icons.Filled.Waves,
    )

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // Header Bar
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.navBarSurface)
                    .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    VoiceGuardLogo(size = 34.dp)
                    Text(
                        text = "VOICEGUARD",
                        color = Color.White,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 16.sp,
                        letterSpacing = 1.6.sp,
                    )
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onOpenBackendSettings) {
                        Icon(
                            imageVector = Icons.Filled.SettingsEthernet,
                            contentDescription = "Backend server connection",
                            tint = colors.secondary,
                        )
                    }
                    IconButton(onClick = onToggleTheme) {
                        Icon(
                            imageVector = if (colors.isDark) Icons.Filled.LightMode else Icons.Filled.DarkMode,
                            contentDescription = if (colors.isDark) "Switch to light mode" else "Switch to dark mode",
                            tint = Color.White,
                        )
                    }
                }
            }
        }

        // Hero & Personalized Allura Greeting
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(22.dp))
                    .background(colors.cardSurface)
                    .border(1.dp, colors.cardBorder, RoundedCornerShape(22.dp))
                    .padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(colors.primary.copy(alpha = 0.22f))
                        .border(1.dp, colors.secondary.copy(alpha = 0.45f), CircleShape)
                        .padding(horizontal = 12.dp, vertical = 5.dp),
                ) {
                    Text(
                        text = if (uiState.isAuthenticated) "AUTHENTICATED WORKSPACE" else "AUDIO SECURITY & ACOUSTIC ANALYSIS",
                        color = Color.White,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.4.sp,
                    )
                }

                if (uiState.isAuthenticated && uiState.user != null) {
                    Text(
                        text = "Welcome, ${uiState.user.displayName}",
                        style = TextStyle(
                            fontFamily = AlluraFontFamily,
                            color = Color.White,
                            fontSize = 40.sp,
                            lineHeight = 46.sp,
                            shadow = Shadow(
                                color = Color.White.copy(alpha = 0.58f),
                                offset = Offset.Zero,
                                blurRadius = 22f,
                            ),
                        ),
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = "Trust Every Voice.",
                        color = Color.White,
                        fontSize = 28.sp,
                        fontWeight = FontWeight.Black,
                        textAlign = TextAlign.Center,
                    )
                    Text(
                        text = "Verify Every Sound.",
                        color = Color.White,
                        fontSize = 28.sp,
                        fontWeight = FontWeight.Black,
                        textAlign = TextAlign.Center,
                    )
                }

                Text(
                    text = "AI-based voice deepfake detection & ECAPA-TDNN speaker verification via FastAPI with interactive visualizations and A4 PDF reports.",
                    color = Color.White.copy(alpha = 0.86f),
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                    textAlign = TextAlign.Center,
                )

                Button(
                    onClick = onOpenQuickAnalysis,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.primary,
                        contentColor = Color.White,
                    ),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(50.dp)
                        .shadow(10.dp, RoundedCornerShape(14.dp), ambientColor = colors.glow, spotColor = colors.glow),
                ) {
                    Icon(
                        imageVector = if (uiState.isAuthenticated) Icons.Filled.Layers else Icons.Filled.Lock,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text("Quick Voice Analysis", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                }

                if (!uiState.isAuthenticated) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        OutlinedButton(
                            onClick = onOpenLogin,
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                            border = BorderStroke(1.dp, colors.secondary.copy(alpha = 0.5f)),
                        ) {
                            Text("Sign In")
                        }
                        Button(
                            onClick = onOpenRegister,
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = colors.darkAccent,
                                contentColor = Color.White,
                            ),
                        ) {
                            Text("Register")
                        }
                    }
                }
            }
        }

        // Unified AI Engine Card
        item {
            UnifiedAiEngineCard(
                statusLabel = uiState.engineHealth.label,
                isHealthy = uiState.engineHealth.isHealthy,
            )
        }

        // Quick Analysis Spotlight
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(20.dp))
                    .background(colors.cardSurface)
                    .border(1.dp, colors.cardBorder, RoundedCornerShape(20.dp))
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = "UNIFIED AI ANALYSIS WORKSPACE",
                    color = colors.secondary,
                    fontSize = 10.5.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.2.sp,
                )
                Text(
                    text = "Quick Voice Analysis",
                    color = Color.White,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = "Analyze a single voice with AASIST (Quick ~4.04s or Full Recording scan), or attach an optional reference recording for ECAPA-TDNN speaker verification and combined risk assessment.",
                    color = Color.White.copy(alpha = 0.84f),
                    fontSize = 12.5.sp,
                    lineHeight = 18.sp,
                )
                Button(
                    onClick = onOpenQuickAnalysis,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.primary,
                        contentColor = Color.White,
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("Launch Quick Voice Analysis", fontWeight = FontWeight.SemiBold)
                }
            }
        }

        // 6 Functional Feature Cards
        item {
            Text(
                text = "Complete 6-Tool Security Suite",
                color = Color.White,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(top = 4.dp),
            )
        }

        items(FeatureKind.entries.size) { index ->
            val feature = FeatureKind.entries[index]
            val icon = featureIcons[feature] ?: Icons.Filled.Shield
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
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(colors.primary.copy(alpha = 0.22f))
                            .border(1.dp, colors.secondary.copy(alpha = 0.45f), RoundedCornerShape(12.dp)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(icon, contentDescription = null, tint = colors.brightAccent, modifier = Modifier.size(22.dp))
                    }
                    Box(
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(colors.primary.copy(alpha = 0.20f))
                            .border(1.dp, colors.secondary.copy(alpha = 0.40f), CircleShape)
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                    ) {
                        Text(feature.tag, color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                    }
                }
                Text(feature.title, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                Text(feature.shortSummary, color = Color.White.copy(alpha = 0.82f), fontSize = 12.5.sp, lineHeight = 18.sp)
                Button(
                    onClick = { onOpenFeature(feature) },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.primary,
                        contentColor = Color.White,
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(if (uiState.isAuthenticated) "Open Tool" else "Sign In to Unlock")
                    Spacer(Modifier.width(6.dp))
                    Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp))
                }
            }
        }
        item { Spacer(Modifier.height(16.dp)) }
    }
}
