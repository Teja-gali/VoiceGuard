package com.voiceguard.client.data.remote

import com.voiceguard.client.audio.WavCodec
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class VoiceGuardApiClientTest {

    private lateinit var server: MockWebServer
    private lateinit var apiClient: VoiceGuardApiClient

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Before
    fun setup() {
        server = MockWebServer()
        server.start()
        apiClient = VoiceGuardApiClient(baseUrlProvider = { server.url("/").toString().trimEnd('/') })
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `getHealth parses nested models ready and device status`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "status": "ok",
                      "service": "VoiceGuard Backend",
                      "version": "1.0.0",
                      "database": {"configured": true, "status": "connected"},
                      "models": {"aasist_loaded": true, "ecapa_loaded": true, "device": "cpu", "ready": true}
                    }
                    """.trimIndent(),
                ),
        )

        val health = apiClient.getHealth()
        val recorded = server.takeRequest()

        assertEquals("/api/health", recorded.path)
        assertEquals("ok", health.status)
        assertTrue(health.models?.ready == true)
        assertEquals("cpu", health.models?.device)
    }

    @Test
    fun `analyzeDetection sends Bearer JWT, full_recording query param, and multipart file field`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "result": "Bonafide",
                      "raw_score": 2.41,
                      "spoof_logit": -2.18,
                      "logit_margin": 4.59,
                      "score_interpretation": "Clear bonafide separation.",
                      "processing_time_ms": 142.5,
                      "analysis_mode": "full_recording",
                      "aggregation_method": "multi_window",
                      "window_count": 3,
                      "analyzed_duration_sec": 10.2,
                      "coverage_ratio": 1.0,
                      "is_inconclusive": false,
                      "why_this_result": ["All windows scored Bonafide."],
                      "limitations": "Prototype verification notice.",
                      "receipt_token": "signed.receipt.jwt"
                    }
                    """.trimIndent(),
                ),
        )

        val sampleFile = createDummyWav("probe.wav")
        val response = apiClient.analyzeDetection(
            accessToken = "test-jwt-123",
            audioFile = sampleFile,
            uploadFilename = "probe.wav",
            analysisMode = "full_recording",
        )

        val recorded = server.takeRequest()
        assertEquals("/api/detection/analyze?analysis_mode=full_recording", recorded.path)
        assertEquals("Bearer test-jwt-123", recorded.getHeader("Authorization"))
        val rawBody = recorded.body.readUtf8()
        assertTrue(rawBody.contains("name=\"file\""))
        assertTrue(rawBody.contains("filename=\"probe.wav\""))

        assertEquals("Bonafide", response.result)
        assertEquals(3, response.windowCount)
        assertEquals("signed.receipt.jwt", response.receiptToken)
    }

    @Test
    fun `verifySpeakers and analyzeCombined send file1 and file2 with Authorization`() = runTest {
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """
                {
                  "result": "Same Speaker",
                  "verified": true,
                  "cosine_similarity": 0.72,
                  "threshold": 0.25,
                  "embedding_dimension": 192,
                  "processing_time_ms": 98.1,
                  "receipt_token": "spk.receipt"
                }
                """.trimIndent(),
            ),
        )
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """
                {
                  "reference_authenticity": {
                    "result": "Bonafide",
                    "raw_score": 2.3,
                    "spoof_logit": -2.0,
                    "logit_margin": 4.3
                  },
                  "suspected_authenticity": {
                    "result": "Bonafide",
                    "raw_score": 2.1,
                    "spoof_logit": -1.8,
                    "logit_margin": 3.9
                  },
                  "speaker_verification": {
                    "result": "Same Speaker",
                    "verified": true,
                    "cosine_similarity": 0.71,
                    "threshold": 0.25
                  },
                  "reference_reliable": true,
                  "identity_conclusion_trusted": true,
                  "assessment_code": "trusted_verified_human",
                  "risk_level": "low",
                  "combined_assessment": "Trusted Verified Human",
                  "explanation": "Bonafide speech matching reference speaker.",
                  "receipt_token": "comb.receipt"
                }
                """.trimIndent(),
            ),
        )

        val f1 = createDummyWav("ref.wav")
        val f2 = createDummyWav("sus.wav")

        val spk = apiClient.verifySpeakers("jwt-1", f1, "ref.wav", f2, "sus.wav")
        val req1 = server.takeRequest()
        assertEquals("/api/speaker/verify", req1.path)
        assertTrue(spk.verified)
        val req1Body = req1.body.readUtf8()
        assertTrue(req1Body.contains("name=\"file1\""))
        assertTrue(req1Body.contains("name=\"file2\""))

        val comb = apiClient.analyzeCombined("jwt-1", f1, "ref.wav", f2, "sus.wav", "first_window")
        val req2 = server.takeRequest()
        assertEquals("/api/analysis/combined?analysis_mode=first_window", req2.path)
        assertEquals("Trusted Verified Human", comb.combinedAssessment)
        assertEquals("low", comb.riskLevel)
        assertTrue(comb.identityConclusionTrusted)
    }

    @Test
    fun `history and profile endpoints map payloads and HTTP errors accurately`() = runTest {
        server.enqueue(
            MockResponse().setResponseCode(200).setBody(
                """
                {
                  "created": true,
                  "item": {
                    "id": "hist-99",
                    "user_id": "user-1",
                    "analysis_type": "detection",
                    "analysis_result": "Bonafide",
                    "created_at": "2026-12-02T00:00:00Z"
                  }
                }
                """.trimIndent(),
            ),
        )
        server.enqueue(
            MockResponse().setResponseCode(401).setBody("""{"detail": "Invalid or expired JWT"}"""),
        )
        server.enqueue(
            MockResponse().setResponseCode(503).setBody("""{"detail": "AI queue busy"}"""),
        )

        val saved = apiClient.saveHistory("jwt-1", "signed.receipt", mapOf("rms_energy" to 0.12))
        assertTrue(saved.created)
        assertEquals("hist-99", saved.item.id)
        assertEquals("Bonafide", saved.item.analysisResult)

        val err401 = runCatching { apiClient.getMyProfile("expired-jwt") }.exceptionOrNull() as ApiException
        assertEquals(401, err401.statusCode)
        assertTrue(err401.isAuthExpired)

        val err503 = runCatching { apiClient.listHistory("jwt-1") }.exceptionOrNull() as ApiException
        assertEquals(503, err503.statusCode)
        assertTrue(err503.isQueueBusy)
    }

    private fun createDummyWav(name: String): File {
        val file = tempFolder.newFile(name)
        file.writeBytes(WavCodec.buildWavHeader(100) + ByteArray(100))
        return file
    }
}
