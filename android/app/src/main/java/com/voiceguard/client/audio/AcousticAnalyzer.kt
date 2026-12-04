package com.voiceguard.client.audio

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Non-neural signal measurements derived strictly from decoded PCM samples.
 * Never fabricates vocoder probabilities or neural confidence scores.
 */
data class AudioAcoustics(
    val durationSec: Double,
    val sampleRateHz: Int,
    val peakAmplitude: Double,
    val rmsEnergy: Double,
    val zeroCrossingRateHz: Double,
    val estimatedF0Hz: Double?,
    val jitterPercent: Double?,
    val shimmerPercent: Double?,
    val hnrDb: Double?,
    val waveform64: List<Float>,
    val waveformHiRes: List<Float>,
    val spectrogramSlices: List<List<Int>>,
    val spectrogramBands: Int,
) {
    fun toMeasuredMap(): Map<String, Double> = buildMap {
        put("duration_sec", round4(durationSec))
        put("rms_energy", round4(rmsEnergy))
        put("peak_amplitude", round4(peakAmplitude))
        put("zero_crossing_rate_hz", round1(zeroCrossingRateHz))
        estimatedF0Hz?.let { put("estimated_f0_hz", round1(it)) }
        jitterPercent?.let { put("jitter_percent", round4(it)) }
        shimmerPercent?.let { put("shimmer_percent", round4(it)) }
    }

    private fun round1(v: Double): Double = (v * 10.0).roundToInt() / 10.0
    private fun round4(v: Double): Double = (v * 10000.0).roundToInt() / 10000.0
}

/**
 * Pure Kotlin acoustic signal processing engine mirroring the frontend Web Audio analyzer:
 * time-domain waveform buckets, 2D STFT spectrogram (Radix-2 Cooley-Tukey FFT),
 * autocorrelation F0 estimation, ZCR, and vocal tract micro-stability biomarkers.
 */
object AcousticAnalyzer {

    fun analyze(
        samples: FloatArray,
        sampleRateHz: Int,
        knownDurationSec: Double? = null,
    ): AudioAcoustics {
        val n = samples.size
        val sr = sampleRateHz.coerceAtLeast(8000)
        val durationSec = knownDurationSec ?: if (n > 0) n.toDouble() / sr else 0.0
        if (n == 0) {
            return AudioAcoustics(
                durationSec = durationSec,
                sampleRateHz = sr,
                peakAmplitude = 0.0,
                rmsEnergy = 0.0,
                zeroCrossingRateHz = 0.0,
                estimatedF0Hz = null,
                jitterPercent = null,
                shimmerPercent = null,
                hnrDb = null,
                waveform64 = List(64) { 0f },
                waveformHiRes = List(160) { 0f },
                spectrogramSlices = emptyList(),
                spectrogramBands = 48,
            )
        }

        var peak = 0.0
        var sumSq = 0.0
        var crossings = 0
        for (i in 0 until n) {
            val s = samples[i].toDouble()
            val absV = abs(s)
            if (absV > peak) peak = absV
            sumSq += s * s
            if (i > 0 && ((samples[i - 1] >= 0f && s < 0.0) || (samples[i - 1] < 0f && s >= 0.0))) {
                crossings += 1
            }
        }
        val rms = sqrt(sumSq / n)
        val zcr = if (durationSec > 0.0) crossings / durationSec else 0.0
        val f0 = estimateF0Hz(samples, sr)
        val (jitter, shimmer, hnr) = computeVoiceMicroStability(samples, sr, f0, rms)

        val wf64 = downsamplePeaks(samples, 64)
        val wfHi = downsamplePeaks(samples, 180)
        val (bands, slices) = computeStftSpectrogram(samples, fftSize = 512, numSlices = 72, outBands = 48)

        return AudioAcoustics(
            durationSec = durationSec,
            sampleRateHz = sr,
            peakAmplitude = peak,
            rmsEnergy = rms,
            zeroCrossingRateHz = zcr,
            estimatedF0Hz = f0,
            jitterPercent = jitter,
            shimmerPercent = shimmer,
            hnrDb = hnr,
            waveform64 = wf64,
            waveformHiRes = wfHi,
            spectrogramSlices = slices,
            spectrogramBands = bands,
        )
    }

    fun downsamplePeaks(samples: FloatArray, bins: Int): List<Float> {
        if (samples.isEmpty()) return List(bins) { 0f }
        val out = ArrayList<Float>(bins)
        val step = max(1, samples.size / bins)
        for (i in 0 until bins) {
            val start = i * step
            val end = min(samples.size, start + step)
            var maxAbs = 0f
            for (j in start until end) {
                val a = abs(samples[j])
                if (a > maxAbs) maxAbs = a
            }
            out.add(maxAbs.coerceIn(0f, 1f))
        }
        return out
    }

    fun estimateF0Hz(samples: FloatArray, sampleRate: Int): Double? {
        if (samples.size < 256 || sampleRate <= 0) return null
        val sliceLen = min(samples.size, (sampleRate * 0.5).toInt())
        val offset = max(0, (samples.size - sliceLen) / 2)

        var energy = 0.0
        for (i in offset until offset + sliceLen) {
            val s = samples[i].toDouble()
            energy += s * s
        }
        val rms = sqrt(energy / max(1, sliceLen))
        if (rms < 0.01) return null

        val minLag = max(1, sampleRate / 450)
        val maxLag = min(sliceLen / 2, sampleRate / 65)
        if (maxLag <= minLag) return null

        val corrs = DoubleArray(maxLag + 1)
        var globalMax = 0.0
        for (lag in minLag..maxLag) {
            var cross = 0.0
            var normA = 0.0
            var normB = 0.0
            var i = offset
            val limit = offset + sliceLen - lag
            while (i < limit) {
                val a = samples[i].toDouble()
                val b = samples[i + lag].toDouble()
                cross += a * b
                normA += a * a
                normB += b * b
                i += 2
            }
            val denom = sqrt(normA * normB)
            val corr = if (denom > 1e-8) cross / denom else 0.0
            corrs[lag] = corr
            if (corr > globalMax) {
                globalMax = corr
            }
        }
        if (globalMax < 0.45) return null

        // Prefer the first strong peak (fundamental F0) rather than integer multiples (sub-harmonics T/2, T/3)
        val peakThreshold = max(0.45, globalMax * 0.90)
        var bestLag = -1
        for (lag in (minLag + 1) until maxLag) {
            val c = corrs[lag]
            if (c >= peakThreshold && c >= corrs[lag - 1] && c >= corrs[lag + 1]) {
                bestLag = lag
                break
            }
        }
        if (bestLag <= 0) {
            bestLag = (minLag..maxLag).maxByOrNull { corrs[it] } ?: -1
        }
        if (bestLag <= 0 || corrs[bestLag] < 0.45) return null

        // Parabolic refinement around bestLag when interior
        val refinedLag = if (bestLag in (minLag + 1) until maxLag) {
            val left = corrs[bestLag - 1]
            val center = corrs[bestLag]
            val right = corrs[bestLag + 1]
            val denom = left - 2.0 * center + right
            if (abs(denom) > 1e-9) {
                (bestLag + 0.5 * (left - right) / denom).coerceIn(minLag.toDouble(), maxLag.toDouble())
            } else {
                bestLag.toDouble()
            }
        } else {
            bestLag.toDouble()
        }
        return sampleRate.toDouble() / refinedLag
    }

    private fun computeVoiceMicroStability(
        samples: FloatArray,
        sr: Int,
        f0Hz: Double?,
        rms: Double,
    ): Triple<Double?, Double?, Double?> {
        if (f0Hz == null || rms < 0.01 || samples.size < sr / 4) {
            return Triple(null, null, null)
        }
        // Frame-to-frame amplitude and short-window periodicity measurements
        val frameSize = (sr / f0Hz).roundToInt().coerceIn(32, 320)
        val frameCount = min(40, samples.size / frameSize)
        if (frameCount < 4) return Triple(null, null, null)

        val peaks = DoubleArray(frameCount)
        val zeroLag = IntArray(frameCount)
        for (f in 0 until frameCount) {
            val start = f * frameSize
            var pk = 0.0
            var zIdx = start
            for (k in 0 until frameSize) {
                val v = samples[start + k].toDouble()
                val a = abs(v)
                if (a > pk) pk = a
                if (k > 0 && samples[start + k - 1] < 0f && v >= 0.0) {
                    zIdx = k
                    break
                }
            }
            peaks[f] = pk
            zeroLag[f] = zIdx
        }

        var diffAmp = 0.0
        var meanAmp = 0.0
        var diffPeriod = 0.0
        var meanPeriod = 0.0
        for (i in 0 until frameCount) {
            meanAmp += peaks[i]
            meanPeriod += max(1, zeroLag[i])
            if (i > 0) {
                diffAmp += abs(peaks[i] - peaks[i - 1])
                diffPeriod += abs(zeroLag[i] - zeroLag[i - 1])
            }
        }
        meanAmp /= frameCount
        meanPeriod /= frameCount
        val shimmerPct = if (meanAmp > 1e-6) ((diffAmp / (frameCount - 1)) / meanAmp) * 100.0 else 0.0
        val jitterPct = if (meanPeriod > 1e-6) ((diffPeriod / (frameCount - 1)) / meanPeriod) * 100.0 else 0.0
        val snrApprox = 20.0 * log10((rms + 1e-6) / 0.002).coerceIn(0.1, 40.0)
        return Triple(jitterPct.coerceIn(0.0, 25.0), shimmerPct.coerceIn(0.0, 35.0), snrApprox)
    }

    fun computeStftSpectrogram(
        samples: FloatArray,
        fftSize: Int = 512,
        numSlices: Int = 72,
        outBands: Int = 48,
    ): Pair<Int, List<List<Int>>> {
        if (samples.size < fftSize) return outBands to emptyList()
        val usable = samples.size - fftSize
        val hop = max(1, usable / max(1, numSlices - 1))
        val window = FloatArray(fftSize) { i ->
            (0.54 - 0.46 * cos(2.0 * PI * i / (fftSize - 1))).toFloat()
        }
        val halfBins = fftSize / 2
        val binsPerBand = max(1, halfBins / outBands)
        val re = DoubleArray(fftSize)
        val im = DoubleArray(fftSize)
        val rawSlices = ArrayList<DoubleArray>(numSlices)
        var maxMag = 1e-6

        var s = 0
        while (s < numSlices) {
            val start = min(usable, s * hop)
            for (i in 0 until fftSize) {
                re[i] = (samples[start + i] * window[i]).toDouble()
                im[i] = 0.0
            }
            fftInPlace(re, im)
            val bands = DoubleArray(outBands)
            for (b in 0 until outBands) {
                var sum = 0.0
                val bStart = b * binsPerBand
                val bEnd = min(halfBins, bStart + binsPerBand)
                for (k in bStart until bEnd) {
                    val mag = sqrt(re[k] * re[k] + im[k] * im[k])
                    sum += ln(1.0 + mag * 8.0)
                }
                val avg = sum / max(1, bEnd - bStart)
                bands[b] = avg
                if (avg > maxMag) maxMag = avg
            }
            rawSlices.add(bands)
            s += 1
        }

        val normalized = rawSlices.map { slice ->
            slice.map { ((it / maxMag) * 255.0).roundToInt().coerceIn(0, 255) }
        }
        return outBands to normalized
    }

    private fun fftInPlace(re: DoubleArray, im: DoubleArray) {
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (i < j) {
                val tr = re[i]; re[i] = re[j]; re[j] = tr
                val ti = im[i]; im[i] = im[j]; im[j] = ti
            }
        }
        var len = 2
        while (len <= n) {
            val angle = -2.0 * PI / len
            val wLenRe = cos(angle)
            val wLenIm = sin(angle)
            var i = 0
            while (i < n) {
                var wRe = 1.0
                var wIm = 0.0
                for (k in 0 until len / 2) {
                    val uRe = re[i + k]
                    val uIm = im[i + k]
                    val idx = i + k + len / 2
                    val vRe = re[idx] * wRe - im[idx] * wIm
                    val vIm = re[idx] * wIm + im[idx] * wRe
                    re[i + k] = uRe + vRe
                    im[i + k] = uIm + vIm
                    re[idx] = uRe - vRe
                    im[idx] = uIm - vIm
                    val nextWRe = wRe * wLenRe - wIm * wLenIm
                    wIm = wRe * wLenIm + wIm * wLenRe
                    wRe = nextWRe
                }
                i += len
            }
            len = len shl 1
        }
    }

    /**
     * Renders offscreen authentic waveform Bitmap for A4 PDF embedding.
     */
    fun renderWaveformBitmap(waveform: List<Float>, isAuthenticated: Boolean): Bitmap? {
        if (waveform.isEmpty()) return null
        val width = 720
        val height = 160
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(0xFF0F172A.toInt())

        val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0x33FFFFFF
            strokeWidth = 2f
        }
        val mid = height / 2f
        canvas.drawLine(0f, mid, width.toFloat(), mid, linePaint)

        val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = if (isAuthenticated) 0xFFF97316.toInt() else 0xFF10B981.toInt()
            style = Paint.Style.FILL
        }
        val step = width.toFloat() / waveform.size
        waveform.forEachIndexed { idx, amp ->
            val h = (amp.coerceIn(0f, 1f) * (height - 20f)).coerceAtLeast(3f)
            val left = idx * step
            val right = (left + max(2f, step * 0.72f)).coerceAtMost(width.toFloat())
            canvas.drawRect(left, mid - h / 2f, right, mid + h / 2f, barPaint)
        }
        return bmp
    }

    /**
     * Renders offscreen 2D STFT Spectrogram Bitmap for A4 PDF embedding.
     */
    fun renderSpectrogramBitmap(
        slices: List<List<Int>>,
        bands: Int,
        isAuthenticated: Boolean,
    ): Bitmap? {
        if (slices.isEmpty() || bands <= 0) return null
        val width = 720
        val height = 168
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(0xFF090D14.toInt())

        val paint = Paint().apply { style = Paint.Style.FILL }
        val colW = width.toFloat() / slices.size
        val rowH = height.toFloat() / bands

        for (x in slices.indices) {
            val slice = slices[x]
            for (y in 0 until min(bands, slice.size)) {
                val v = slice[y] / 255.0f
                val r: Int
                val g: Int
                val b: Int
                if (isAuthenticated) {
                    r = min(255, (25f + v * 230f).toInt())
                    g = max(0, (v * 165f - 12f).toInt())
                    b = max(0, (40f - v * 25f).toInt())
                } else {
                    r = if (v > 0.7f) ((v - 0.7f) * 3.2f * 180f).toInt() else 8
                    g = min(255, (20f + v * 235f).toInt())
                    b = min(220, (35f + v * 140f).toInt())
                }
                paint.color = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
                val top = height - (y + 1) * rowH
                canvas.drawRect(
                    x * colW,
                    top,
                    (x + 1) * colW + 0.6f,
                    top + rowH + 0.6f,
                    paint
                )
            }
        }
        return bmp
    }
}
