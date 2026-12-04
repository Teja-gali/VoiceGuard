package com.voiceguard.client.audio

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.min

/**
 * Metadata and decoded mono samples extracted from a local recording or Android Content Uri.
 */
data class LoadedAudioClip(
    val id: String,
    val file: File,
    val displayName: String,
    val formatExtension: String,
    val sizeBytes: Long,
    val sampleRateHz: Int,
    val durationSec: Double,
    val samples: FloatArray,
    val acoustics: AudioAcoustics,
)

/**
 * Pure Kotlin WAV RIFF encoder and Android-compatible audio decoder.
 * Produces valid 16 kHz mono PCM16 WAV files matching the backend pipeline.
 */
object WavCodec {

    const val TARGET_SAMPLE_RATE = 16000
    const val CHANNELS = 1
    const val BITS_PER_SAMPLE = 16

    fun buildWavHeader(pcmByteCount: Int, sampleRate: Int = TARGET_SAMPLE_RATE): ByteArray {
        val totalDataLen = pcmByteCount + 36
        val byteRate = sampleRate * CHANNELS * (BITS_PER_SAMPLE / 8)
        val blockAlign = CHANNELS * (BITS_PER_SAMPLE / 8)
        return ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray(Charsets.US_ASCII))
            putInt(totalDataLen)
            put("WAVE".toByteArray(Charsets.US_ASCII))
            put("fmt ".toByteArray(Charsets.US_ASCII))
            putInt(16) // PCM subchunk size
            putShort(1.toShort()) // Linear PCM format = 1
            putShort(CHANNELS.toShort())
            putInt(sampleRate)
            putInt(byteRate)
            putShort(blockAlign.toShort())
            putShort(BITS_PER_SAMPLE.toShort())
            put("data".toByteArray(Charsets.US_ASCII))
            putInt(pcmByteCount)
        }.array()
    }

    fun writePcm16Wav(pcmBytes: ByteArray, destFile: File, sampleRate: Int = TARGET_SAMPLE_RATE): File {
        destFile.parentFile?.mkdirs()
        FileOutputStream(destFile).use { fos ->
            fos.write(buildWavHeader(pcmBytes.size, sampleRate))
            fos.write(pcmBytes)
        }
        return destFile
    }

    fun pcm16ToFloatArray(pcmBytes: ByteArray): FloatArray {
        val sampleCount = pcmBytes.size / 2
        val out = FloatArray(sampleCount)
        val bb = ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until sampleCount) {
            out[i] = (bb.short / 32768.0f).coerceIn(-1.0f, 1.0f)
        }
        return out
    }

    /**
     * Parses canonical RIFF/WAVE files quickly without heavyweight frameworks.
     * Returns pair(sampleRateHz, monoNormalizedFloatArray) or null if compressed/non-PCM WAV.
     */
    fun decodeUncompressedWav(wavBytes: ByteArray): Pair<Int, FloatArray>? {
        if (wavBytes.size < 44) return null
        val header = String(wavBytes, 0, 4, Charsets.US_ASCII)
        val waveTag = String(wavBytes, 8, 4, Charsets.US_ASCII)
        if (header != "RIFF" || waveTag != "WAVE") return null

        var offset = 12
        var audioFormat = 1
        var channels = 1
        var sampleRate = TARGET_SAMPLE_RATE
        var bitsPerSample = 16
        var dataOffset = -1
        var dataSize = 0

        while (offset + 8 <= wavBytes.size) {
            val chunkId = String(wavBytes, offset, 4, Charsets.US_ASCII)
            val chunkSize = ByteBuffer.wrap(wavBytes, offset + 4, 4)
                .order(ByteOrder.LITTLE_ENDIAN).int
            val payloadStart = offset + 8
            if (chunkSize < 0 || payloadStart + chunkSize > wavBytes.size) break

            when (chunkId) {
                "fmt " -> if (chunkSize >= 16) {
                    val fmt = ByteBuffer.wrap(wavBytes, payloadStart, 16)
                        .order(ByteOrder.LITTLE_ENDIAN)
                    audioFormat = fmt.short.toInt() and 0xFFFF
                    channels = fmt.short.toInt() and 0xFFFF
                    sampleRate = fmt.int
                    fmt.int // byteRate
                    fmt.short // blockAlign
                    bitsPerSample = fmt.short.toInt() and 0xFFFF
                }
                "data" -> {
                    dataOffset = payloadStart
                    dataSize = chunkSize
                    break
                }
            }
            offset = payloadStart + chunkSize + (chunkSize and 1)
        }

        if (audioFormat != 1 || bitsPerSample != 16 || dataOffset < 0 || dataSize <= 0) {
            return null
        }

        val safeCh = channels.coerceAtLeast(1)
        val totalFrames = (dataSize / 2) / safeCh
        val mono = FloatArray(totalFrames)
        val bb = ByteBuffer.wrap(wavBytes, dataOffset, dataSize).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until totalFrames) {
            var acc = 0f
            for (c in 0 until safeCh) {
                if (bb.remaining() >= 2) {
                    acc += bb.short / 32768.0f
                }
            }
            mono[i] = (acc / safeCh).coerceIn(-1.0f, 1.0f)
        }
        return sampleRate to mono
    }

    /**
     * Decodes Android MediaExtractor-supported files (M4A, MP3, OGG, AAC, FLAC, WAV) into
     * mono float samples for accurate client-side Waveform, STFT Spectrogram, and Acoustic metrics.
     */
    fun decodeAudioFileForVisuals(file: File, maxDecodeSeconds: Double = 60.0): Pair<Int, FloatArray>? {
        runCatching {
            val head = file.inputStream().use { input ->
                val buf = ByteArray(min(file.length().toInt().coerceAtLeast(0), 2_000_000))
                val n = input.read(buf)
                if (n > 0) buf.copyOf(n) else ByteArray(0)
            }
            if (file.length() <= 2_000_000L) {
                decodeUncompressedWav(head)?.let { return it }
            }
        }

        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        return try {
            extractor.setDataSource(file.absolutePath)
            var trackIndex = -1
            var format: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val f = extractor.getTrackFormat(i)
                val mime = f.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("audio/")) {
                    trackIndex = i
                    format = f
                    break
                }
            }
            if (trackIndex < 0 || format == null) return null
            extractor.selectTrack(trackIndex)
            val mime = format.getString(MediaFormat.KEY_MIME) ?: return null
            val sampleRate = if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            } else {
                TARGET_SAMPLE_RATE
            }
            val channels = if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                format.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceAtLeast(1)
            } else {
                1
            }

            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(format, null, null, 0)
            codec.start()

            val pcmOut = ByteArrayOutputStream()
            val info = MediaCodec.BufferInfo()
            val maxSamples = (sampleRate * maxDecodeSeconds * channels * 2).toInt()
            var inputDone = false
            var outputDone = false

            while (!outputDone && pcmOut.size() < maxSamples) {
                if (!inputDone) {
                    val inIdx = codec.dequeueInputBuffer(5_000L)
                    if (inIdx >= 0) {
                        val buf = codec.getInputBuffer(inIdx)!!
                        val sampleSize = extractor.readSampleData(buf, 0)
                        if (sampleSize < 0) {
                            codec.queueInputBuffer(
                                inIdx,
                                0,
                                0,
                                0L,
                                MediaCodec.BUFFER_FLAG_END_OF_STREAM
                            )
                            inputDone = true
                        } else {
                            codec.queueInputBuffer(
                                inIdx,
                                0,
                                sampleSize,
                                extractor.sampleTime,
                                0
                            )
                            extractor.advance()
                        }
                    }
                }

                val outIdx = codec.dequeueOutputBuffer(info, 5_000L)
                if (outIdx >= 0) {
                    val outBuf = codec.getOutputBuffer(outIdx)
                    if (outBuf != null && info.size > 0) {
                        outBuf.position(info.offset)
                        outBuf.limit(info.offset + info.size)
                        val chunk = ByteArray(info.size)
                        outBuf.get(chunk)
                        pcmOut.write(chunk)
                    }
                    codec.releaseOutputBuffer(outIdx, false)
                    if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputDone = true
                    }
                }
            }

            val raw = pcmOut.toByteArray()
            val frameCount = (raw.size / 2) / channels
            if (frameCount <= 0) return null
            val mono = FloatArray(frameCount)
            val bb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN)
            for (i in 0 until frameCount) {
                var sum = 0f
                for (c in 0 until channels) {
                    if (bb.remaining() >= 2) {
                        sum += bb.short / 32768.0f
                    }
                }
                mono[i] = (sum / channels).coerceIn(-1.0f, 1.0f)
            }
            sampleRate to mono
        } catch (_: Throwable) {
            null
        } finally {
            runCatching { codec?.stop() }
            runCatching { codec?.release() }
            runCatching { extractor.release() }
        }
    }

    fun copyUriToCacheFile(context: Context, uri: Uri, rolePrefix: String): Pair<File, String>? {
        val resolver = context.contentResolver
        var displayName = "uploaded_audio.wav"
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (idx >= 0) {
                    cursor.getString(idx)?.takeIf { it.isNotBlank() }?.let { displayName = it }
                }
            }
        }
        val cleanName = displayName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val ext = cleanName.substringAfterLast('.', "wav").lowercase()
        val destDir = File(context.cacheDir, "audio_uploads").apply { mkdirs() }
        val destFile = File(destDir, "${rolePrefix}_${System.currentTimeMillis()}_${cleanName}")
        resolver.openInputStream(uri)?.use { input ->
            FileOutputStream(destFile).use { output ->
                val buf = ByteArray(16 * 1024)
                var total = 0L
                val maxAllowed = 15L * 1024L * 1024L
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    total += read
                    if (total > maxAllowed) {
                        destFile.delete()
                        throw IllegalArgumentException("Audio file exceeds the 15 MB upload limit.")
                    }
                    output.write(buf, 0, read)
                }
            }
        } ?: return null

        val normalizedExt = if (ext.isBlank()) "wav" else ext
        return destFile to displayName.ifBlank { "audio.$normalizedExt" }
    }
}
