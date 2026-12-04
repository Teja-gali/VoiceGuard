package com.voiceguard.client.ui.components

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
import androidx.compose.material.icons.filled.BookmarkAdd
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.voiceguard.client.audio.AudioAcoustics
import com.voiceguard.client.data.model.AudioQualityDto
import com.voiceguard.client.data.model.CombinedAnalysisResponse
import com.voiceguard.client.data.model.DetectionAnalyzeResponse
import com.voiceguard.client.data.model.QualityWarningDto
import com.voiceguard.client.data.model.SpeakerVerifyResponse
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import java.util.Locale

@Composable
fun AudioQualityBannerCard(
    quality: AudioQualityDto?,
    secondaryQuality: AudioQualityDto? = null,
    warnings: List<QualityWarningDto> = emptyList(),
    label: String = "Pre-Inference Audio Quality",
) {
    if (quality == null && warnings.isEmpty()) return
    val colors = VoiceGuardTheme.colors
    val grade = quality?.overallQuality?.lowercase(Locale.US) ?: "fair"
    val gradeColor = when (grade) {
        "good" -> colors.primary
        "poor" -> colors.semanticDanger
        else -> colors.semanticWarning
    }
    val activeWarnings = if (warnings.isNotEmpty()) warnings else quality?.warnings.orEmpty()

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(Color.Black.copy(alpha = 0.28f))
            .border(1.dp, gradeColor.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(text = label, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                QualityGradeChip(
                    text = if (secondaryQuality != null) "Ref: ${grade.uppercase(Locale.US)}" else grade.uppercase(Locale.US),
                    accent = gradeColor,
                )
                secondaryQuality?.let { q2 ->
                    val g2 = q2.overallQuality.lowercase(Locale.US)
                    val c2 = when (g2) {
                        "good" -> colors.primary
                        "poor" -> colors.semanticDanger
                        else -> colors.semanticWarning
                    }
                    QualityGradeChip(text = "Suspected: ${g2.uppercase(Locale.US)}", accent = c2)
                }
            }
        }
        quality?.qualityNote?.takeIf { it.isNotBlank() }?.let {
            Text(text = it, color = Color.White.copy(alpha = 0.8f), fontSize = 11.5.sp)
        }
        activeWarnings.forEach { w ->
            Text(
                text = "• [${w.code}] ${w.message}",
                color = if (w.severity == "critical") colors.semanticDanger else colors.semanticWarning,
                fontSize = 11.5.sp,
            )
        }
    }
}

@Composable
private fun QualityGradeChip(text: String, accent: Color) {
    Box(
        modifier = Modifier
            .clip(CircleShape)
            .background(accent.copy(alpha = 0.22f))
            .border(1.dp, accent.copy(alpha = 0.55f), CircleShape)
            .padding(horizontal = 9.dp, vertical = 3.dp),
    ) {
        Text(text = text, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 10.sp)
    }
}

@Composable
fun DetectionResultCard(
    result: DetectionAnalyzeResponse,
    acoustics: AudioAcoustics?,
    savingHistory: Boolean,
    savedStatus: String?,
    onExportPdf: () -> Unit,
    onSaveHistory: () -> Unit,
    onReset: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    val isSpoof = result.result.equals("spoof", ignoreCase = true)
    val bannerAccent = when {
        isSpoof -> colors.semanticDanger
        result.ruleBasedRisk?.level == "inconclusive" -> colors.semanticWarning
        else -> colors.primary
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(colors.cardSurface)
            .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("AASIST Analysis Result", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
            QualityGradeChip(
                text = "${result.model.name} · ${result.model.device.uppercase(Locale.US)}",
                accent = colors.primary,
            )
        }

        // Prediction banner
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(bannerAccent.copy(alpha = 0.16f))
                .border(1.dp, bannerAccent.copy(alpha = 0.5f), RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                imageVector = if (isSpoof) Icons.Filled.Warning else Icons.Filled.CheckCircle,
                contentDescription = null,
                tint = bannerAccent,
                modifier = Modifier.size(26.dp),
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (isSpoof) "Spoof (Model Prediction)" else "Genuine (Model Prediction)",
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 16.sp,
                )
                Text(
                    text = "${result.ruleBasedRisk?.label ?: "Uncalibrated raw logit decision"} · ${result.scoreInterpretation}",
                    color = Color.White.copy(alpha = 0.8f),
                    fontSize = 11.5.sp,
                )
            }
        }

        // Raw model metrics
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            MetricTile(
                label = "Bonafide Logit",
                value = String.format(Locale.US, "%.4f", result.rawScore),
                modifier = Modifier.weight(1f),
            )
            MetricTile(
                label = "Spoof Logit",
                value = String.format(Locale.US, "%.4f", result.spoofLogit),
                modifier = Modifier.weight(1f),
            )
            MetricTile(
                label = "Processing",
                value = "${result.processingTimeMs.toInt()} ms",
                modifier = Modifier.weight(1f),
            )
        }

        // Scan coverage & multi-window disclosure
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(Color.Black.copy(alpha = 0.25f))
                .border(1.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(12.dp))
                .padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                text = "Coverage: ${String.format(Locale.US, "%.2fs", result.analyzedDurationSec)} / ${String.format(Locale.US, "%.2fs", result.audioMetadata.durationSec)} (${(result.coverageRatio * 100).toInt()}% · ${result.windowCount} window${if (result.windowCount > 1) "s" else ""} · ${result.analysisMode})",
                color = Color.White,
                fontWeight = FontWeight.SemiBold,
                fontSize = 12.sp,
            )
            if (result.windowScores.size > 1) {
                result.windowScores.forEach { w ->
                    Text(
                        text = "W${w.windowIndex + 1} (${String.format(Locale.US, "%.1fs–%.1fs", w.startSec, w.endSec)}): ${w.result.uppercase(Locale.US)} (margin ${String.format(Locale.US, "%.2f", w.logitMargin)})",
                        color = if (w.result == "spoof") colors.semanticDanger else colors.secondary,
                        fontSize = 11.sp,
                    )
                }
            }
        }

        AudioQualityBannerCard(quality = result.audioQuality)

        WhyAndAcousticsSection(
            whyBullets = result.whyThisResult,
            acoustics = acoustics,
            limitations = result.limitations,
        )

        ResultActionsRow(
            hasReceipt = !result.receiptToken.isNullOrBlank(),
            savingHistory = savingHistory,
            savedStatus = savedStatus,
            onExportPdf = onExportPdf,
            onSaveHistory = onSaveHistory,
            onReset = onReset,
        )
    }
}

@Composable
fun SpeakerResultCard(
    result: SpeakerVerifyResponse,
    savingHistory: Boolean,
    savedStatus: String?,
    onExportPdf: () -> Unit,
    onSaveHistory: () -> Unit,
    onReset: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    val isSame = result.result.equals("same_speaker", ignoreCase = true)
    val accent = if (isSame) colors.primary else colors.semanticDanger

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(colors.cardSurface)
            .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("ECAPA-TDNN Verification Result", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
            QualityGradeChip(text = "${result.embeddingDimension}-D Cosine", accent = colors.primary)
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(accent.copy(alpha = 0.16f))
                .border(1.dp, accent.copy(alpha = 0.5f), RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                imageVector = if (isSame) Icons.Filled.CheckCircle else Icons.Filled.Warning,
                contentDescription = null,
                tint = accent,
                modifier = Modifier.size(26.dp),
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = if (isSame) "Same Speaker (Model Prediction)" else "Different Speaker (Model Prediction)",
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 16.sp,
                )
                Text(
                    text = "Cosine similarity vs threshold ${String.format(Locale.US, "%.2f", result.threshold)} (raw embedding similarity, not a percentage)",
                    color = Color.White.copy(alpha = 0.8f),
                    fontSize = 11.5.sp,
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            MetricTile(
                label = "Cosine Similarity",
                value = String.format(Locale.US, "%.4f", result.cosineSimilarity),
                modifier = Modifier.weight(1f),
            )
            MetricTile(
                label = "Threshold",
                value = String.format(Locale.US, "%.2f", result.threshold),
                modifier = Modifier.weight(1f),
            )
            MetricTile(
                label = "Processing",
                value = "${result.processingTimeMs.toInt()} ms",
                modifier = Modifier.weight(1f),
            )
        }

        AudioQualityBannerCard(
            quality = result.audio1Quality,
            secondaryQuality = result.audio2Quality,
            warnings = result.qualityWarnings,
            label = "Reference & Comparison Quality",
        )

        WhyAndAcousticsSection(
            whyBullets = result.whyThisResult,
            acoustics = null,
            limitations = result.limitations,
        )

        ResultActionsRow(
            hasReceipt = !result.receiptToken.isNullOrBlank(),
            savingHistory = savingHistory,
            savedStatus = savedStatus,
            onExportPdf = onExportPdf,
            onSaveHistory = onSaveHistory,
            onReset = onReset,
        )
    }
}

@Composable
fun CombinedResultCard(
    result: CombinedAnalysisResponse,
    acoustics: AudioAcoustics?,
    savingHistory: Boolean,
    savedStatus: String?,
    onExportPdf: () -> Unit,
    onSaveHistory: () -> Unit,
    onReset: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    val riskAccent = when (result.riskLevel) {
        "low" -> colors.primary
        "high" -> colors.semanticDanger
        else -> colors.semanticWarning
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(colors.cardSurface)
            .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Combined AASIST + ECAPA", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
            QualityGradeChip(text = result.riskLevel.uppercase(Locale.US), accent = riskAccent)
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(riskAccent.copy(alpha = 0.16f))
                .border(1.dp, riskAccent.copy(alpha = 0.5f), RoundedCornerShape(14.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(text = result.combinedAssessment, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.5.sp)
            Text(text = result.explanation, color = Color.White.copy(alpha = 0.85f), fontSize = 12.sp)
            result.referenceReliabilityWarning?.let { warn ->
                Text(text = warn, color = colors.semanticWarning, fontWeight = FontWeight.SemiBold, fontSize = 11.5.sp)
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            MetricTile(
                label = "Ref AASIST",
                value = "${result.referenceAuthenticity.result.uppercase(Locale.US)}\n${String.format(Locale.US, "%.2f", result.referenceAuthenticity.rawScore)}",
                modifier = Modifier.weight(1f),
            )
            MetricTile(
                label = "Target AASIST",
                value = "${result.suspectedAuthenticity.result.uppercase(Locale.US)}\n${String.format(Locale.US, "%.2f", result.suspectedAuthenticity.rawScore)}",
                modifier = Modifier.weight(1f),
            )
            MetricTile(
                label = "ECAPA Cos",
                value = String.format(Locale.US, "%.4f\n%s", result.speakerVerification.cosineSimilarity, if (result.identityConclusionTrusted) result.speakerVerification.result else "WITHHELD"),
                modifier = Modifier.weight(1f),
            )
        }

        AudioQualityBannerCard(
            quality = result.audio1Quality,
            secondaryQuality = result.audio2Quality,
            warnings = result.qualityWarnings,
            label = "Dual-Input Signal Quality",
        )

        WhyAndAcousticsSection(
            whyBullets = result.whyThisResult,
            acoustics = acoustics,
            limitations = result.limitations,
        )

        ResultActionsRow(
            hasReceipt = !result.receiptToken.isNullOrBlank(),
            savingHistory = savingHistory,
            savedStatus = savedStatus,
            onExportPdf = onExportPdf,
            onSaveHistory = onSaveHistory,
            onReset = onReset,
        )
    }
}

@Composable
private fun MetricTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color.Black.copy(alpha = 0.28f))
            .border(1.dp, Color.White.copy(alpha = 0.12f), RoundedCornerShape(12.dp))
            .padding(10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(text = label, color = Color.White.copy(alpha = 0.72f), fontSize = 10.5.sp)
        Spacer(Modifier.height(4.dp))
        Text(text = value, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
    }
}

@Composable
private fun WhyAndAcousticsSection(
    whyBullets: List<String>,
    acoustics: AudioAcoustics?,
    limitations: String,
) {
    val colors = VoiceGuardTheme.colors
    if (whyBullets.isNotEmpty()) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(Color.Black.copy(alpha = 0.22f))
                .border(1.dp, colors.secondary.copy(alpha = 0.25f), RoundedCornerShape(12.dp))
                .padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text("Why This Result?", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
            whyBullets.forEach { bullet ->
                Text("• $bullet", color = Color.White.copy(alpha = 0.85f), fontSize = 11.5.sp, lineHeight = 16.sp)
            }
        }
    }

    acoustics?.let { ac ->
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            MetricTile("RMS Energy", String.format(Locale.US, "%.4f", ac.rmsEnergy), Modifier.weight(1f))
            MetricTile("F0 Pitch", ac.estimatedF0Hz?.let { "${it.toInt()} Hz" } ?: "N/A", Modifier.weight(1f))
            MetricTile("ZCR", "${ac.zeroCrossingRateHz.toInt()} Hz", Modifier.weight(1f))
        }
    }

    if (limitations.isNotBlank()) {
        Text(
            text = "Limitations: $limitations",
            color = Color.White.copy(alpha = 0.72f),
            fontSize = 11.sp,
            lineHeight = 15.5.sp,
        )
    }
}

@Composable
private fun ResultActionsRow(
    hasReceipt: Boolean,
    savingHistory: Boolean,
    savedStatus: String?,
    onExportPdf: () -> Unit,
    onSaveHistory: () -> Unit,
    onReset: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Button(
                onClick = onExportPdf,
                modifier = Modifier.weight(1f),
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.primary,
                    contentColor = Color.White,
                ),
            ) {
                Icon(Icons.Filled.PictureAsPdf, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(5.dp))
                Text("PDF Report", fontSize = 12.5.sp)
            }
            if (hasReceipt) {
                OutlinedButton(
                    onClick = onSaveHistory,
                    enabled = !savingHistory,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                    border = androidx.compose.foundation.BorderStroke(1.dp, colors.secondary.copy(alpha = 0.5f)),
                ) {
                    Icon(Icons.Filled.BookmarkAdd, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(5.dp))
                    Text(if (savingHistory) "Saving..." else "Save History", fontSize = 12.5.sp)
                }
            }
        }
        if (!savedStatus.isNullOrBlank()) {
            Text(text = savedStatus, color = colors.brightAccent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
        OutlinedButton(
            onClick = onReset,
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
        ) {
            Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text("Analyze Again")
        }
    }
}
