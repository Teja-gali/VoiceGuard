package com.voiceguard.client.audio

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

/**
 * VoiceGuard native microphone recording pipeline reused & upgraded from the original
 * com.voiceguard.client prototype.
 *
 * Captures 16 kHz mono 16-bit PCM via Android AudioRecord with explicit start/stop/cancel
 * lifecycle guarantees, real-time normalized RMS meter, duration timer, and RIFF WAV encoding.
 */
class RealTimeAudioPipeline {

    companion object {
        const val SAMPLE_RATE = 16000
        const val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
        const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
        const val MAX_RECORDING_SECONDS = 115
        const val MIN_RECORDING_MS = 600L
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var audioRecord: AudioRecord? = null
    private var recordingJob: Job? = null
    private val pcmAccumulator = ByteArrayOutputStream()

    private val _isRecording = MutableStateFlow(false)
    val isRecording: StateFlow<Boolean> = _isRecording.asStateFlow()

    private val _elapsedMs = MutableStateFlow(0L)
    val elapsedMs: StateFlow<Long> = _elapsedMs.asStateFlow()

    private val _liveAmplitude = MutableStateFlow(0f)
    val liveAmplitude: StateFlow<Float> = _liveAmplitude.asStateFlow()

    private val minBufferSize = AudioRecord.getMinBufferSize(
        SAMPLE_RATE,
        CHANNEL_CONFIG,
        AUDIO_FORMAT,
    )

    private val bufferSize =
        if (minBufferSize != AudioRecord.ERROR_BAD_VALUE && minBufferSize != AudioRecord.ERROR) {
            (minBufferSize * 2).coerceAtLeast(4096)
        } else {
            4096
        }

    @SuppressLint("MissingPermission")
    fun start(
        onAudioChunk: ((ByteArray) -> Unit)? = null,
        onAutoStoppedMaxDuration: (() -> Unit)? = null,
        onError: (String) -> Unit,
    ) {
        if (recordingJob?.isActive == true) {
            onError("Recording is already in progress.")
            return
        }

        pcmAccumulator.reset()
        _elapsedMs.value = 0L
        _liveAmplitude.value = 0f

        try {
            val recorder = AudioRecord(
                MediaRecorder.AudioSource.MIC,
                SAMPLE_RATE,
                CHANNEL_CONFIG,
                AUDIO_FORMAT,
                bufferSize,
            )

            if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                recorder.release()
                onError("Unable to initialize microphone AudioRecord at 16 kHz mono PCM16.")
                return
            }

            audioRecord = recorder
            recorder.startRecording()
            _isRecording.value = true
            val startedAtMs = System.currentTimeMillis()

            recordingJob = scope.launch {
                val buffer = ByteArray(bufferSize)
                while (isActive) {
                    val readResult = audioRecord?.read(buffer, 0, buffer.size) ?: 0
                    if (readResult > 0) {
                        val chunk = buffer.copyOf(readResult)
                        synchronized(pcmAccumulator) {
                            pcmAccumulator.write(chunk)
                        }
                        onAudioChunk?.invoke(chunk)

                        // Compute instant RMS level for responsive meter
                        val rms = computeRms(chunk)
                        _liveAmplitude.value = rms

                        val elapsed = System.currentTimeMillis() - startedAtMs
                        _elapsedMs.value = elapsed
                        if (elapsed >= MAX_RECORDING_SECONDS * 1000L) {
                            _isRecording.value = false
                            releaseRecorder()
                            onAutoStoppedMaxDuration?.invoke()
                            break
                        }
                    } else if (readResult < 0) {
                        _isRecording.value = false
                        releaseRecorder()
                        onError("Microphone read failed (code $readResult).")
                        break
                    }
                }
            }
        } catch (sec: SecurityException) {
            _isRecording.value = false
            releaseRecorder()
            onError("Microphone permission denied.")
        } catch (e: Exception) {
            _isRecording.value = false
            releaseRecorder()
            onError("Microphone error: ${e.message ?: "unknown"}")
        }
    }

    /**
     * Stops recording and writes a valid 16 kHz mono RIFF WAV file in cacheDir.
     */
    fun stopToWavFile(context: Context, rolePrefix: String = "mic"): Result<LoadedAudioClip> {
        val elapsed = _elapsedMs.value
        recordingJob?.cancel()
        recordingJob = null
        _isRecording.value = false
        _liveAmplitude.value = 0f
        releaseRecorder()

        val pcmBytes = synchronized(pcmAccumulator) {
            val out = pcmAccumulator.toByteArray()
            pcmAccumulator.reset()
            out
        }

        if (pcmBytes.size < 3200 || elapsed < MIN_RECORDING_MS) {
            return Result.failure(
                IllegalArgumentException("Recording too short. Speak clearly for at least 1–10 seconds.")
            )
        }

        val dir = File(context.cacheDir, "audio_recordings").apply { mkdirs() }
        val fileName = "voiceguard_${rolePrefix}_${System.currentTimeMillis()}.wav"
        val destFile = File(dir, fileName)
        WavCodec.writePcm16Wav(pcmBytes, destFile, SAMPLE_RATE)

        val floats = WavCodec.pcm16ToFloatArray(pcmBytes)
        val durationSec = floats.size.toDouble() / SAMPLE_RATE
        val acoustics = AcousticAnalyzer.analyze(floats, SAMPLE_RATE, durationSec)

        return Result.success(
            LoadedAudioClip(
                id = "${rolePrefix}_${System.currentTimeMillis()}",
                file = destFile,
                displayName = fileName,
                formatExtension = "wav",
                sizeBytes = destFile.length(),
                sampleRateHz = SAMPLE_RATE,
                durationSec = durationSec,
                samples = floats,
                acoustics = acoustics,
            )
        )
    }

    fun cancel() {
        recordingJob?.cancel()
        recordingJob = null
        _isRecording.value = false
        _elapsedMs.value = 0L
        _liveAmplitude.value = 0f
        synchronized(pcmAccumulator) {
            pcmAccumulator.reset()
        }
        releaseRecorder()
    }

    private fun releaseRecorder() {
        val rec = audioRecord ?: return
        audioRecord = null
        runCatching { rec.stop() }
        runCatching { rec.release() }
    }

    private fun computeRms(chunk: ByteArray): Float {
        val sampleCount = chunk.size / 2
        if (sampleCount <= 0) return 0f
        val bb = ByteBuffer.wrap(chunk).order(ByteOrder.LITTLE_ENDIAN)
        var sumSq = 0.0
        for (i in 0 until sampleCount) {
            val s = bb.short / 32768.0
            sumSq += s * s
        }
        return (sqrt(sumSq / sampleCount) * 3.5).toFloat().coerceIn(0f, 1f)
    }
}
