package com.voiceguard.client.audio

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sin

class WavCodecAndAcousticsTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `buildWavHeader writes canonical 16kHz mono PCM16 RIFF header`() {
        val pcmByteCount = 32000 // 1 second at 16 kHz mono PCM16
        val header = WavCodec.buildWavHeader(pcmByteCount, WavCodec.TARGET_SAMPLE_RATE)

        assertEquals(44, header.size)
        assertEquals("RIFF", String(header, 0, 4, Charsets.US_ASCII))
        assertEquals("WAVE", String(header, 8, 4, Charsets.US_ASCII))
        assertEquals("fmt ", String(header, 12, 4, Charsets.US_ASCII))
        assertEquals("data", String(header, 36, 4, Charsets.US_ASCII))

        val bb = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(pcmByteCount + 36, bb.getInt(4))
        assertEquals(1.toShort(), bb.getShort(20)) // Linear PCM
        assertEquals(1.toShort(), bb.getShort(22)) // Mono
        assertEquals(16000, bb.getInt(24)) // Sample rate
        assertEquals(32000, bb.getInt(28)) // Byte rate
        assertEquals(16.toShort(), bb.getShort(34)) // Bits per sample
        assertEquals(pcmByteCount, bb.getInt(40))
    }

    @Test
    fun `writePcm16Wav and decodeUncompressedWav roundtrip samples accurately`() {
        val sampleRate = 16000
        val count = 16000
        val pcmBytes = ByteArray(count * 2)
        val bb = ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until count) {
            val sample = (sin(2.0 * PI * 220.0 * i / sampleRate) * 0.6 * 32767.0).roundToInt().toShort()
            bb.putShort(sample)
        }

        val outFile = tempFolder.newFile("sine_220hz.wav")
        WavCodec.writePcm16Wav(pcmBytes, outFile, sampleRate)
        val decoded = WavCodec.decodeUncompressedWav(outFile.readBytes())

        assertNotNull(decoded)
        assertEquals(sampleRate, decoded!!.first)
        assertEquals(count, decoded.second.size)

        val expectedFloats = WavCodec.pcm16ToFloatArray(pcmBytes)
        assertArrayEquals(expectedFloats, decoded.second, 1e-5f)
    }

    @Test
    fun `AcousticAnalyzer extracts waveform spectrogram and accurate F0 on 220Hz tone`() {
        val sampleRate = 16000
        val count = 16000
        val samples = FloatArray(count) { i ->
            (sin(2.0 * PI * 220.0 * i / sampleRate) * 0.5).toFloat()
        }

        val acoustics = AcousticAnalyzer.analyze(samples, sampleRate)

        assertEquals(1.0, acoustics.durationSec, 0.01)
        assertEquals(16000, acoustics.sampleRateHz)
        assertTrue(acoustics.peakAmplitude in 0.49..0.51)
        assertTrue(acoustics.rmsEnergy in 0.34..0.37)
        assertEquals(64, acoustics.waveform64.size)
        assertEquals(180, acoustics.waveformHiRes.size)
        assertTrue(acoustics.spectrogramSlices.isNotEmpty())
        assertEquals(48, acoustics.spectrogramBands)

        assertNotNull(acoustics.estimatedF0Hz)
        assertTrue(
            "Expected F0 near 220 Hz but got ${acoustics.estimatedF0Hz}",
            abs(acoustics.estimatedF0Hz!! - 220.0) < 12.0,
        )
    }

    @Test
    fun `AcousticAnalyzer handles empty signal cleanly`() {
        val acoustics = AcousticAnalyzer.analyze(FloatArray(0), 16000)
        assertEquals(0.0, acoustics.peakAmplitude, 1e-6)
        assertEquals(0.0, acoustics.rmsEnergy, 1e-6)
        assertEquals(64, acoustics.waveform64.size)
        assertTrue(acoustics.spectrogramSlices.isEmpty())
    }
}
