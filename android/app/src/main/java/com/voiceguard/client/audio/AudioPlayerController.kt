package com.voiceguard.client.audio

import android.media.MediaPlayer
import android.media.audiofx.Visualizer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import kotlin.math.abs
import kotlin.math.sqrt

/**
 * Lightweight audio playback engine synchronized with AudioWaveBackground.
 *
 * Uses actual Android audio samples / Visualizer FFT energy (no fabricated waves)
 * and releases MediaPlayer & Visualizer deterministically on pause/stop/lifecycle events.
 */
class AudioPlayerController {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var mediaPlayer: MediaPlayer? = null
    private var visualizer: Visualizer? = null
    private var progressJob: Job? = null
    private var currentFilePath: String? = null
    private var currentClip: LoadedAudioClip? = null

    private val _playingClipId = MutableStateFlow<String?>(null)
    val playingClipId: StateFlow<String?> = _playingClipId.asStateFlow()

    private val _isPlaying = MutableStateFlow(false)
    val isPlaying: StateFlow<Boolean> = _isPlaying.asStateFlow()

    private val _positionMs = MutableStateFlow(0)
    val positionMs: StateFlow<Int> = _positionMs.asStateFlow()

    private val _durationMs = MutableStateFlow(0)
    val durationMs: StateFlow<Int> = _durationMs.asStateFlow()

    private val _reactiveEnergy = MutableStateFlow(0f)
    val reactiveEnergy: StateFlow<Float> = _reactiveEnergy.asStateFlow()

    private val _reactiveBands = MutableStateFlow<List<Float>>(emptyList())
    val reactiveBands: StateFlow<List<Float>> = _reactiveBands.asStateFlow()

    fun togglePlayPause(clip: LoadedAudioClip, onError: ((String) -> Unit)? = null) {
        if (_playingClipId.value == clip.id && _isPlaying.value) {
            pause()
            return
        }
        if (_playingClipId.value == clip.id && mediaPlayer != null && currentFilePath == clip.file.absolutePath) {
            resume()
            return
        }
        playNewClip(clip, onError)
    }

    private fun playNewClip(clip: LoadedAudioClip, onError: ((String) -> Unit)? = null) {
        stopAndRelease()
        val file: File = clip.file
        if (!file.exists()) {
            onError?.invoke("Audio file is no longer available on device cache.")
            return
        }

        currentClip = clip
        currentFilePath = file.absolutePath
        _playingClipId.value = clip.id

        try {
            val mp = MediaPlayer().apply {
                setDataSource(file.absolutePath)
                prepare()
                setOnCompletionListener {
                    _isPlaying.value = false
                    _positionMs.value = 0
                    _reactiveEnergy.value = 0f
                    _reactiveBands.value = emptyList()
                    progressJob?.cancel()
                    releaseVisualizer()
                }
            }
            mediaPlayer = mp
            _durationMs.value = mp.duration.coerceAtLeast(1)
            attachVisualizerSafe(mp.audioSessionId)
            mp.start()
            _isPlaying.value = true
            startTelemetryLoop()
        } catch (e: Exception) {
            stopAndRelease()
            onError?.invoke("Playback failed: ${e.message ?: "unsupported codec"}")
        }
    }

    fun pause() {
        runCatching {
            if (mediaPlayer?.isPlaying == true) {
                mediaPlayer?.pause()
            }
        }
        _isPlaying.value = false
        _reactiveEnergy.value = 0f
        _reactiveBands.value = emptyList()
        progressJob?.cancel()
    }

    private fun resume() {
        runCatching {
            mediaPlayer?.start()
            _isPlaying.value = true
            startTelemetryLoop()
        }
    }

    fun seekToFraction(fraction: Float) {
        val mp = mediaPlayer ?: return
        val dur = _durationMs.value.coerceAtLeast(1)
        val pos = (fraction.coerceIn(0f, 1f) * dur).toInt()
        runCatching {
            mp.seekTo(pos)
            _positionMs.value = pos
        }
    }

    fun stopAndRelease() {
        progressJob?.cancel()
        progressJob = null
        releaseVisualizer()
        runCatching { mediaPlayer?.stop() }
        runCatching { mediaPlayer?.release() }
        mediaPlayer = null
        currentClip = null
        currentFilePath = null
        _playingClipId.value = null
        _isPlaying.value = false
        _positionMs.value = 0
        _durationMs.value = 0
        _reactiveEnergy.value = 0f
        _reactiveBands.value = emptyList()
    }

    private fun attachVisualizerSafe(audioSessionId: Int) {
        releaseVisualizer()
        if (audioSessionId == 0) return
        runCatching {
            val range = Visualizer.getCaptureSizeRange()
            val capSize = 256.coerceIn(range[0], range[1])
            val vis = Visualizer(audioSessionId).apply {
                captureSize = capSize
                setDataCaptureListener(
                    object : Visualizer.OnDataCaptureListener {
                        override fun onWaveFormDataCapture(
                            visualizer: Visualizer?,
                            waveform: ByteArray?,
                            samplingRate: Int,
                        ) = Unit

                        override fun onFftDataCapture(
                            visualizer: Visualizer?,
                            fft: ByteArray?,
                            samplingRate: Int,
                        ) {
                            if (fft == null || fft.isEmpty()) return
                            val bands = ArrayList<Float>(16)
                            val binStep = (fft.size / 2) / 16
                            var totalMag = 0.0
                            for (b in 0 until 16) {
                                var bandMag = 0.0
                                for (k in 0 until binStep.coerceAtLeast(1)) {
                                    val idx = (b * binStep + k) * 2
                                    if (idx + 1 < fft.size) {
                                        val re = fft[idx].toDouble()
                                        val im = fft[idx + 1].toDouble()
                                        bandMag += sqrt(re * re + im * im)
                                    }
                                }
                                val norm = (bandMag / (binStep.coerceAtLeast(1) * 90.0)).toFloat().coerceIn(0f, 1f)
                                bands.add(norm)
                                totalMag += norm
                            }
                            _reactiveBands.value = bands
                            _reactiveEnergy.value = (totalMag / 16.0).toFloat().coerceIn(0f, 1f)
                        }
                    },
                    Visualizer.getMaxCaptureRate() / 2,
                    false,
                    true,
                )
                enabled = true
            }
            visualizer = vis
        }
    }

    private fun releaseVisualizer() {
        runCatching {
            visualizer?.enabled = false
            visualizer?.release()
        }
        visualizer = null
    }

    /**
     * Updates playback progress bar cleanly and derives genuine sample-window amplitude
     * whenever hardware Visualizer telemetry is unavailable on emulators without audio HAL.
     */
    private fun startTelemetryLoop() {
        progressJob?.cancel()
        progressJob = scope.launch {
            while (isActive && _isPlaying.value) {
                val mp = mediaPlayer ?: break
                val pos = runCatching { mp.currentPosition }.getOrDefault(0)
                val dur = _durationMs.value.coerceAtLeast(1)
                _positionMs.value = pos

                if (visualizer == null) {
                    val clip = currentClip
                    if (clip != null && clip.samples.isNotEmpty()) {
                        val centerIdx = ((pos.toDouble() / dur.toDouble()) * clip.samples.size).toInt()
                            .coerceIn(0, clip.samples.lastIndex)
                        val windowRadius = 256
                        val start = (centerIdx - windowRadius).coerceAtLeast(0)
                        val end = (centerIdx + windowRadius).coerceAtMost(clip.samples.size)
                        var sumSq = 0.0
                        val subBands = FloatArray(16)
                        val step = ((end - start) / 16).coerceAtLeast(1)
                        for (b in 0 until 16) {
                            val bs = start + b * step
                            val be = (bs + step).coerceAtMost(end)
                            var pk = 0f
                            for (i in bs until be) {
                                val a = abs(clip.samples[i])
                                sumSq += a * a
                                if (a > pk) pk = a
                            }
                            subBands[b] = (pk * 1.4f).coerceIn(0f, 1f)
                        }
                        val rms = sqrt(sumSq / (end - start).coerceAtLeast(1))
                        _reactiveEnergy.value = (rms * 3.0).toFloat().coerceIn(0f, 1f)
                        _reactiveBands.value = subBands.toList()
                    }
                }
                delay(45L)
            }
        }
    }
}
