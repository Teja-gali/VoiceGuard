package com.voiceguard.client.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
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
import com.voiceguard.client.data.model.AnalysisHistoryItemResponse
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import com.voiceguard.client.viewmodel.MainUiState
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.util.Locale

private fun extractFilenameLabel(row: AnalysisHistoryItemResponse): String {
    val meta = row.audioMetadata
    (meta["filename"]?.jsonPrimitive?.contentOrNull)?.let { return it }
    val a1 = (meta["audio1"] as? JsonObject)?.get("filename")?.jsonPrimitive?.contentOrNull
    val a2 = (meta["audio2"] as? JsonObject)?.get("filename")?.jsonPrimitive?.contentOrNull
    if (a1 != null || a2 != null) return "${a2 ?: "Target"} vs ${a1 ?: "Ref"}"
    return "Saved Voice Analysis"
}

@Composable
fun HistoryScreen(
    uiState: MainUiState,
    onRefresh: () -> Unit,
    onSetFilter: (String) -> Unit,
    onSearchChange: (String) -> Unit,
    onOpenDetail: (String) -> Unit,
    onExportItemPdf: (AnalysisHistoryItemResponse) -> Unit,
    onDeleteItem: (String) -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    val resp = uiState.historyResponse
    val q = uiState.historySearchQuery.trim().lowercase(Locale.US)
    val itemsList = remember(resp, q) {
        val raw = resp?.items.orEmpty()
        if (q.isBlank()) raw
        else raw.filter {
            extractFilenameLabel(it).lowercase(Locale.US).contains(q) ||
                it.analysisResult.lowercase(Locale.US).contains(q) ||
                it.analysisType.lowercase(Locale.US).contains(q)
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(colors.cardSurface)
                    .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Shared Cloud History", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Black)
                    IconButton(onClick = onRefresh) {
                        Icon(Icons.Filled.Refresh, contentDescription = "Refresh history", tint = colors.secondary)
                    }
                }
                Text(
                    "Synced directly with Supabase PostgreSQL RLS across Web and Android. Raw audio files are never uploaded to storage.",
                    color = Color.White.copy(alpha = 0.8f),
                    fontSize = 12.sp,
                )
                if (resp != null) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        StatBadge("Saved", resp.totalSaved.toString(), Modifier.weight(1f))
                        StatBadge("Genuine", resp.genuineCount.toString(), Modifier.weight(1f))
                        StatBadge("Spoof", resp.spoofFlaggedCount.toString(), Modifier.weight(1f))
                        StatBadge("ECAPA", (resp.speakerVerificationCount + resp.combinedCount).toString(), Modifier.weight(1f))
                    }
                }
            }
        }

        item {
            OutlinedTextField(
                value = uiState.historySearchQuery,
                onValueChange = onSearchChange,
                singleLine = true,
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null, tint = colors.secondary) },
                label = { Text("Search saved analyses", color = Color.White.copy(alpha = 0.78f)) },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White,
                    focusedBorderColor = colors.primary,
                    unfocusedBorderColor = colors.cardBorder,
                ),
                modifier = Modifier.fillMaxWidth(),
            )
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("" to "All", "detection" to "AASIST", "speaker_verification" to "ECAPA", "combined" to "Combined").forEach { (key, label) ->
                    ModePill(label, uiState.historyTypeFilter == key, Modifier.weight(1f)) {
                        onSetFilter(key)
                    }
                }
            }
        }

        if (!uiState.historyError.isNullOrBlank()) {
            item { ErrorCard(uiState.historyError) }
        }

        if (uiState.historyLoading && itemsList.isEmpty()) {
            item {
                Box(modifier = Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = colors.primary)
                }
            }
        } else if (itemsList.isEmpty()) {
            item {
                Text(
                    text = "No saved analysis records yet. Run an analysis and tap Save History to sync here and on the web.",
                    color = Color.White.copy(alpha = 0.78f),
                    fontSize = 13.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(colors.cardSurface)
                        .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
                        .padding(18.dp),
                )
            }
        } else {
            items(itemsList, key = { it.id }) { row ->
                val isBad = row.analysisResult.contains("spoof", ignoreCase = true) ||
                    row.analysisResult == "different_speaker"
                val accent = if (isBad) colors.semanticDanger else colors.primary
                var confirmDel by remember(row.id) { mutableStateOf(false) }

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(colors.cardSurface)
                        .border(1.dp, colors.cardBorder, RoundedCornerShape(16.dp))
                        .clickable { onOpenDetail(row.id) }
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(extractFilenameLabel(row), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.5.sp, modifier = Modifier.weight(1f))
                        Box(
                            modifier = Modifier
                                .clip(CircleShape)
                                .background(accent.copy(alpha = 0.22f))
                                .border(1.dp, accent.copy(alpha = 0.55f), CircleShape)
                                .padding(horizontal = 9.dp, vertical = 3.dp),
                        ) {
                            Text(row.analysisResult.uppercase(Locale.US), color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                        }
                    }

                    Text(
                        "${row.analysisType} · ${row.processingTimeMs.toInt()} ms · ${row.createdAt.take(19).replace('T', ' ')}",
                        color = Color.White.copy(alpha = 0.72f),
                        fontSize = 11.5.sp,
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { onExportItemPdf(row) },
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                            border = BorderStroke(1.dp, colors.secondary.copy(alpha = 0.45f)),
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.Filled.PictureAsPdf, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(5.dp))
                            Text("PDF", fontSize = 12.sp)
                        }
                        if (confirmDel) {
                            Button(
                                onClick = { onDeleteItem(row.id) },
                                colors = ButtonDefaults.buttonColors(containerColor = colors.semanticDanger, contentColor = Color.White),
                            ) {
                                Text("Confirm Delete", fontSize = 12.sp)
                            }
                        } else {
                            IconButton(onClick = { confirmDel = true }) {
                                Icon(Icons.Filled.Delete, contentDescription = "Delete record", tint = colors.semanticDanger)
                            }
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(18.dp)) }
    }
}

@Composable
fun HistoryDetailScreen(
    item: AnalysisHistoryItemResponse?,
    loading: Boolean,
    onBack: () -> Unit,
    onExportPdf: (AnalysisHistoryItemResponse) -> Unit,
    onDelete: (String) -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                }
                Text("Saved Analysis Report", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 20.sp)
            }
        }

        if (loading && item == null) {
            item {
                Box(modifier = Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = colors.primary)
                }
            }
        } else if (item != null) {
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .background(colors.cardSurface)
                        .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(extractFilenameLabel(item), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    Text("Result: ${item.analysisResult.uppercase(Locale.US)} · Risk: ${item.riskAssessment ?: "N/A"}", color = colors.secondary, fontWeight = FontWeight.SemiBold)
                    Text("Type: ${item.analysisType} · Saved UTC: ${item.createdAt}", color = Color.White.copy(alpha = 0.75f), fontSize = 12.sp)
                }
            }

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
                    Text("Raw Stored Model Outputs", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    item.rawScores.forEach { (k, v) ->
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(k, color = Color.White.copy(alpha = 0.72f), fontSize = 12.sp)
                            Text(v.jsonPrimitive.contentOrNull ?: v.toString(), color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                        }
                    }
                }
            }

            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(
                        onClick = { onExportPdf(item) },
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
                    ) {
                        Icon(Icons.Filled.PictureAsPdf, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Download PDF")
                    }
                    OutlinedButton(
                        onClick = { onDelete(item.id) },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.semanticDanger),
                        border = BorderStroke(1.dp, colors.semanticDanger.copy(alpha = 0.5f)),
                    ) {
                        Text("Delete")
                    }
                }
            }
        }
    }
}

@Composable
private fun StatBadge(label: String, value: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(Color.Black.copy(alpha = 0.25f))
            .padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(value, color = Color.White, fontWeight = FontWeight.Black, fontSize = 16.sp)
        Text(label, color = Color.White.copy(alpha = 0.72f), fontSize = 10.sp)
    }
}
