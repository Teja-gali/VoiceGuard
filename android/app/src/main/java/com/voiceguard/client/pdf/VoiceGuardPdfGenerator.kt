package com.voiceguard.client.pdf

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import androidx.core.content.FileProvider
import com.voiceguard.client.audio.AudioAcoustics
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Date
import java.util.Locale
import java.util.UUID

data class PdfAudioRow(
    val role: String,
    val filename: String,
    val format: String,
    val duration: String,
    val sampleRate: String,
    val channels: String,
    val analyzedWindow: String,
    val fileSize: String,
)

data class PdfReportSpec(
    val analysisTypeLabel: String,
    val reportTitle: String,
    val reportId: String = "VG-${UUID.randomUUID().toString().take(8).uppercase()}",
    val username: String,
    val isAuthenticated: Boolean,
    val analyzedAtIsoUtc: String = Instant.now().toString(),
    val audioRows: List<PdfAudioRow>,
    val predictionRows: List<Pair<String, String>>,
    val qualityRows: List<Pair<String, String>>,
    val whyBullets: List<String>,
    val acoustics: AudioAcoustics? = null,
    val waveformBitmap: Bitmap? = null,
    val spectrogramBitmap: Bitmap? = null,
    val modelNotes: String,
    val limitations: String,
    val visualUnavailableReason: String? = null,
)

/**
 * Generates clean, paginated A4 (595x842pt) forensic VoiceGuard PDF reports using Android's
 * native PdfDocument API with zero heavyweight external PDF SDK dependencies.
 */
object VoiceGuardPdfGenerator {

    private const val PAGE_W = 595
    private const val PAGE_H = 842
    private const val MARGIN_X = 34f
    private const val CONTENT_W = PAGE_W - 68f

    fun buildReportFilename(date: Date = Date()): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.US)
        return "VoiceGuard_Report_${fmt.format(date)}.pdf"
    }

    fun generatePdfFile(context: Context, spec: PdfReportSpec): Result<File> = runCatching {
        val outDir = File(context.cacheDir, "reports").apply { mkdirs() }
        val file = File(outDir, buildReportFilename())

        val doc = PdfDocument()
        try {
            val accentColor = if (spec.isAuthenticated) 0xFFEA580C.toInt() else 0xFF059669.toInt()
            val softFill = if (spec.isAuthenticated) 0xFFFFF1E0.toInt() else 0xFFECFDF5.toInt()
            val darkInk = 0xFF0F172A.toInt()
            val mutedInk = 0xFF475569.toInt()

            var pageNum = 1
            var page = doc.startPage(PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNum).create())
            var canvas = page.canvas
            var y = 0f

            fun newPage(): Float {
                drawPageFooter(canvas, pageNum, spec.reportId, mutedInk)
                doc.finishPage(page)
                pageNum += 1
                page = doc.startPage(PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNum).create())
                canvas = page.canvas
                return 34f
            }

            fun ensureSpace(needed: Float) {
                if (y + needed > PAGE_H - 42f) {
                    y = newPage()
                }
            }

            // Header Banner
            val bannerPaint = Paint().apply { color = accentColor }
            canvas.drawRect(0f, 0f, PAGE_W.toFloat(), 84f, bannerPaint)

            val whiteBold = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xFFFFFFFF.toInt()
                typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
                textSize = 18f
            }
            val whiteRegular = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xFFFFFFFF.toInt()
                textSize = 11f
            }
            val whiteSmall = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = 0xEEFFFFFF.toInt()
                textSize = 8.8f
            }
            canvas.drawText("VOICEGUARD", MARGIN_X, 30f, whiteBold)
            canvas.drawText(spec.reportTitle, MARGIN_X, 49f, whiteRegular)
            canvas.drawText(
                "Profile: ${if (spec.isAuthenticated) "Authenticated User" else "Guest Access"}",
                MARGIN_X,
                67f,
                whiteSmall,
            )

            val rightAlign = TextPaint(whiteSmall).apply { textAlign = Paint.Align.RIGHT }
            canvas.drawText("Report ID: ${spec.reportId}", PAGE_W - MARGIN_X, 30f, rightAlign)
            canvas.drawText("User: ${spec.username}", PAGE_W - MARGIN_X, 47f, rightAlign)

            y = 102f

            // Metadata / Timestamps
            val tz = ZoneId.systemDefault()
            val analyzedLocal = runCatching {
                DateTimeFormatter.ofPattern("MMM dd, yyyy HH:mm:ss z")
                    .format(Instant.parse(spec.analyzedAtIsoUtc).atZone(tz))
            }.getOrElse { spec.analyzedAtIsoUtc }
            val generatedInstant = Instant.now()
            val generatedLocal = DateTimeFormatter.ofPattern("MMM dd, yyyy HH:mm:ss z")
                .format(generatedInstant.atZone(tz))

            y = drawSectionHeading(canvas, "Report Metadata & Audit Timestamps", y, darkInk)
            y = drawKeyValueTable(
                canvas = canvas,
                rows = listOf(
                    "Prepared For" to spec.username,
                    "Analysis Type" to spec.analysisTypeLabel.uppercase(Locale.US),
                    "Analysis Time (Local)" to "$analyzedLocal (${tz.id})",
                    "Analysis Time (UTC)" to spec.analyzedAtIsoUtc,
                    "PDF Generated At" to "$generatedLocal / $generatedInstant",
                ),
                startY = y,
                accentColor = accentColor,
                softFill = softFill,
                darkInk = darkInk,
                ensureSpace = ::ensureSpace,
                rebindCanvas = { page.canvas.also { canvas = it } },
            )

            // Audio Metadata
            if (spec.audioRows.isNotEmpty()) {
                ensureSpace(64f)
                y = drawSectionHeading(canvas, "Audio File & Preprocessing Details", y, darkInk)
                val rows = spec.audioRows.map { r ->
                    r.role to "${r.filename} (${r.format.uppercase(Locale.US)}) · ${r.duration} · ${r.sampleRate} · ${r.channels} · ${r.analyzedWindow} · ${r.fileSize}"
                }
                y = drawKeyValueTable(
                    canvas = canvas,
                    rows = rows,
                    startY = y,
                    accentColor = accentColor,
                    softFill = softFill,
                    darkInk = darkInk,
                    ensureSpace = ::ensureSpace,
                    rebindCanvas = { page.canvas.also { canvas = it } },
                )
            }

            // Prediction & Scores
            if (spec.predictionRows.isNotEmpty()) {
                ensureSpace(72f)
                y = drawSectionHeading(canvas, "Model Predictions, Risk & Raw AI Scores", y, darkInk)
                y = drawKeyValueTable(
                    canvas = canvas,
                    rows = spec.predictionRows,
                    startY = y,
                    accentColor = accentColor,
                    softFill = softFill,
                    darkInk = darkInk,
                    ensureSpace = ::ensureSpace,
                    rebindCanvas = { page.canvas.also { canvas = it } },
                )
            }

            // Pre-Inference Audio Quality
            if (spec.qualityRows.isNotEmpty()) {
                ensureSpace(64f)
                y = drawSectionHeading(canvas, "Pre-Inference Audio Quality & Reliability", y, darkInk)
                y = drawKeyValueTable(
                    canvas = canvas,
                    rows = spec.qualityRows,
                    startY = y,
                    accentColor = accentColor,
                    softFill = softFill,
                    darkInk = darkInk,
                    ensureSpace = ::ensureSpace,
                    rebindCanvas = { page.canvas.also { canvas = it } },
                )
            }

            // Why This Result
            if (spec.whyBullets.isNotEmpty()) {
                ensureSpace(58f)
                y = drawSectionHeading(canvas, "Why This Result?", y, darkInk)
                val bulletPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = mutedInk
                    textSize = 9.2f
                }
                for (line in spec.whyBullets) {
                    val text = "• $line"
                    val layout = StaticLayout.Builder
                        .obtain(text, 0, text.length, bulletPaint, CONTENT_W.toInt() - 12)
                        .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                        .setLineSpacing(2f, 1.0f)
                        .build()
                    ensureSpace(layout.height + 6f)
                    canvas = page.canvas
                    canvas.save()
                    canvas.translate(MARGIN_X + 6f, y)
                    layout.draw(canvas)
                    canvas.restore()
                    y += layout.height + 4f
                }
                y += 8f
            }

            // Measured Acoustics
            spec.acoustics?.let { ac ->
                ensureSpace(72f)
                y = drawSectionHeading(
                    canvas,
                    "Measured Acoustic Properties (Non-Neural Client Signal Metrics)",
                    y,
                    darkInk,
                )
                val acRows = buildList {
                    add("Signal Duration / Rate" to "${String.format(Locale.US, "%.2fs", ac.durationSec)} @ ${ac.sampleRateHz} Hz")
                    add("RMS Energy / True Peak" to "${String.format(Locale.US, "%.4f", ac.rmsEnergy)} / ${String.format(Locale.US, "%.4f", ac.peakAmplitude)}")
                    add("Zero-Crossing Rate" to "${String.format(Locale.US, "%.1f", ac.zeroCrossingRateHz)} Hz")
                    add("Estimated Pitch (F0)" to (ac.estimatedF0Hz?.let { "${String.format(Locale.US, "%.1f", it)} Hz" } ?: "Inconclusive / Unvoiced"))
                    if (ac.jitterPercent != null && ac.shimmerPercent != null) {
                        add(
                            "Jitter / Shimmer / SNR" to "${String.format(Locale.US, "%.2f%%", ac.jitterPercent)} / ${String.format(Locale.US, "%.2f%%", ac.shimmerPercent)} / ${String.format(Locale.US, "%.1f dB", ac.hnrDb ?: 0.0)}"
                        )
                    }
                }
                y = drawKeyValueTable(
                    canvas = canvas,
                    rows = acRows,
                    startY = y,
                    accentColor = accentColor,
                    softFill = softFill,
                    darkInk = darkInk,
                    ensureSpace = ::ensureSpace,
                    rebindCanvas = { page.canvas.also { canvas = it } },
                )
            }

            // Visual Waveform & Spectrogram
            ensureSpace(95f)
            canvas = page.canvas
            y = drawSectionHeading(canvas, "Visual Signal Inspection (Waveform & Spectrogram)", y, darkInk)
            if (spec.waveformBitmap != null || spec.spectrogramBitmap != null) {
                spec.waveformBitmap?.let { bmp ->
                    ensureSpace(112f)
                    canvas = page.canvas
                    y = drawCaption(canvas, "Time-Domain Waveform (captured from analyzed audio):", y, mutedInk)
                    val dest = android.graphics.RectF(MARGIN_X, y, MARGIN_X + CONTENT_W, y + 88f)
                    canvas.drawBitmap(bmp, null, dest, null)
                    y += 98f
                }
                spec.spectrogramBitmap?.let { bmp ->
                    ensureSpace(118f)
                    canvas = page.canvas
                    y = drawCaption(canvas, "Frequency-Domain 2D STFT Spectrogram:", y, mutedInk)
                    val dest = android.graphics.RectF(MARGIN_X, y, MARGIN_X + CONTENT_W, y + 92f)
                    canvas.drawBitmap(bmp, null, dest, null)
                    y += 102f
                }
            } else {
                val boxPaint = Paint().apply { color = softFill }
                canvas.drawRoundRect(MARGIN_X, y, MARGIN_X + CONTENT_W, y + 36f, 6f, 6f, boxPaint)
                val infoPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = mutedInk
                    textSize = 8.8f
                }
                val note = spec.visualUnavailableReason
                    ?: "Historical Supabase records omit raw audio & canvas plots by privacy design; numeric measurements remain intact."
                val layout = StaticLayout.Builder
                    .obtain(note, 0, note.length, infoPaint, (CONTENT_W - 18f).toInt())
                    .build()
                canvas.save()
                canvas.translate(MARGIN_X + 9f, y + 8f)
                layout.draw(canvas)
                canvas.restore()
                y += 46f
            }

            // Model Versions & Limitations
            ensureSpace(90f)
            canvas = page.canvas
            y = drawSectionHeading(canvas, "Models & Limitations Disclosure", y, darkInk)
            val fullNotes = "${spec.modelNotes}\n\n${spec.limitations}"
            val notePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = mutedInk
                textSize = 8.6f
            }
            val noteLayout = StaticLayout.Builder
                .obtain(fullNotes, 0, fullNotes.length, notePaint, CONTENT_W.toInt() - 8)
                .setLineSpacing(2f, 1.0f)
                .build()
            ensureSpace(noteLayout.height + 10f)
            canvas = page.canvas
            canvas.save()
            canvas.translate(MARGIN_X + 4f, y)
            noteLayout.draw(canvas)
            canvas.restore()

            drawPageFooter(canvas, pageNum, spec.reportId, mutedInk)
            doc.finishPage(page)

            FileOutputStream(file).use { fos ->
                doc.writeTo(fos)
            }
        } finally {
            doc.close()
        }
        file
    }

    fun getFileProviderUri(context: Context, pdfFile: File): Uri {
        return FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            pdfFile,
        )
    }

    fun buildOpenPdfIntent(context: Context, pdfFile: File): Intent {
        val uri = getFileProviderUri(context, pdfFile)
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/pdf")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun buildSharePdfIntent(context: Context, pdfFile: File, reportTitle: String): Intent {
        val uri = getFileProviderUri(context, pdfFile)
        return Intent(Intent.ACTION_SEND).apply {
            type = "application/pdf"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "VoiceGuard Report — $reportTitle")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    private fun drawSectionHeading(canvas: Canvas, title: String, y: Float, color: Int): Float {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textSize = 11.2f
        }
        canvas.drawText(title, MARGIN_X, y + 11f, paint)
        return y + 19f
    }

    private fun drawCaption(canvas: Canvas, caption: String, y: Float, color: Int): Float {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textSize = 8.8f
        }
        canvas.drawText(caption, MARGIN_X, y + 9f, paint)
        return y + 14f
    }

    private fun drawKeyValueTable(
        canvas: Canvas,
        rows: List<Pair<String, String>>,
        startY: Float,
        accentColor: Int,
        softFill: Int,
        darkInk: Int,
        ensureSpace: (Float) -> Unit,
        rebindCanvas: () -> Canvas,
    ): Float {
        var curCanvas = canvas
        var y = startY
        val keyPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = darkInk
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textSize = 8.5f
        }
        val valPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = darkInk
            textSize = 8.5f
        }
        val borderPaint = Paint().apply {
            color = 0x220F172A
            style = Paint.Style.STROKE
            strokeWidth = 0.8f
        }
        val keyW = 165f
        val valW = CONTENT_W - keyW - 14f

        rows.forEachIndexed { idx, (k, v) ->
            val keyLayout = StaticLayout.Builder
                .obtain(k, 0, k.length, keyPaint, keyW.toInt() - 10)
                .build()
            val valText = v.ifBlank { "—" }
            val valLayout = StaticLayout.Builder
                .obtain(valText, 0, valText.length, valPaint, valW.toInt())
                .build()
            val rowH = maxOf(keyLayout.height, valLayout.height).toFloat() + 10f
            ensureSpace(rowH + 4f)
            curCanvas = rebindCanvas()

            val bgPaint = Paint().apply {
                color = if (idx % 2 == 0) softFill else 0xFFFFFFFF.toInt()
            }
            curCanvas.drawRect(MARGIN_X, y, MARGIN_X + CONTENT_W, y + rowH, bgPaint)
            curCanvas.drawRect(MARGIN_X, y, MARGIN_X + CONTENT_W, y + rowH, borderPaint)

            val stripePaint = Paint().apply { color = accentColor }
            curCanvas.drawRect(MARGIN_X, y, MARGIN_X + 2.5f, y + rowH, stripePaint)

            curCanvas.save()
            curCanvas.translate(MARGIN_X + 7f, y + 5f)
            keyLayout.draw(curCanvas)
            curCanvas.restore()

            curCanvas.save()
            curCanvas.translate(MARGIN_X + keyW + 4f, y + 5f)
            valLayout.draw(curCanvas)
            curCanvas.restore()

            y += rowH
        }
        return y + 10f
    }

    private fun drawPageFooter(canvas: Canvas, pageNum: Int, reportId: String, mutedInk: Int) {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = mutedInk
            textSize = 7.8f
        }
        canvas.drawText(
            "VoiceGuard Academic Security Prototype · $reportId · Page $pageNum",
            MARGIN_X,
            PAGE_H - 18f,
            paint,
        )
    }
}
