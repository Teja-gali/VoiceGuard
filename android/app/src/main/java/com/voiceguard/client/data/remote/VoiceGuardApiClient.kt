package com.voiceguard.client.data.remote

import com.voiceguard.client.data.model.AnalysisHistoryItemResponse
import com.voiceguard.client.data.model.CombinedAnalysisResponse
import com.voiceguard.client.data.model.DetectionAnalyzeResponse
import com.voiceguard.client.data.model.HealthResponse
import com.voiceguard.client.data.model.HistoryListResponse
import com.voiceguard.client.data.model.ProfileResponse
import com.voiceguard.client.data.model.ProfileUpdateRequest
import com.voiceguard.client.data.model.SaveHistoryRequest
import com.voiceguard.client.data.model.SaveHistoryResponse
import com.voiceguard.client.data.model.SpeakerVerifyResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

class ApiException(
    override val message: String,
    val statusCode: Int? = null,
    val isAuthExpired: Boolean = false,
    val isQueueBusy: Boolean = false,
) : Exception(message)

/**
 * FastAPI REST & multipart client connecting Android directly to the existing VoiceGuard backend.
 *
 * Supports call cancellation on ViewModel/lifecycle cancel, Bearer JWT authorization,
 * structured error mapping (401 expired, 413 payload, 429/503 queue busy, 504 inference timeout),
 * and zero model weights inside the APK.
 */
class VoiceGuardApiClient(
    private val baseUrlProvider: () -> String,
    customClient: OkHttpClient? = null,
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        isLenient = true
    }

    private val client: OkHttpClient = customClient ?: OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(45, TimeUnit.SECONDS)
        .callTimeout(95, TimeUnit.SECONDS)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private fun baseUrl(): String = baseUrlProvider().trim().trimEnd('/')

    private fun audioMediaTypeForFile(file: File): okhttp3.MediaType {
        return when (file.extension.lowercase()) {
            "wav" -> "audio/wav"
            "webm" -> "audio/webm"
            "mp3" -> "audio/mpeg"
            "ogg", "oga", "opus" -> "audio/ogg"
            "m4a", "aac" -> "audio/mp4"
            "flac" -> "audio/flac"
            else -> "application/octet-stream"
        }.toMediaType()
    }

    suspend fun getHealth(): HealthResponse = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}/api/health")
            .get()
            .build()
        executeJson(req, HealthResponse.serializer())
    }

    suspend fun analyzeDetection(
        accessToken: String,
        audioFile: File,
        uploadFilename: String,
        analysisMode: String = "first_window",
    ): DetectionAnalyzeResponse = withContext(Dispatchers.IO) {
        val body = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart(
                "file",
                uploadFilename,
                audioFile.asRequestBody(audioMediaTypeForFile(audioFile)),
            )
            .build()

        val mode = if (analysisMode == "full_recording") "full_recording" else "first_window"
        val req = Request.Builder()
            .url("${baseUrl()}/api/detection/analyze?analysis_mode=$mode")
            .header("Authorization", "Bearer $accessToken")
            .post(body)
            .build()
        executeJson(req, DetectionAnalyzeResponse.serializer())
    }

    suspend fun verifySpeakers(
        accessToken: String,
        referenceFile: File,
        referenceFilename: String,
        comparisonFile: File,
        comparisonFilename: String,
    ): SpeakerVerifyResponse = withContext(Dispatchers.IO) {
        val body = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart(
                "file1",
                referenceFilename,
                referenceFile.asRequestBody(audioMediaTypeForFile(referenceFile)),
            )
            .addFormDataPart(
                "file2",
                comparisonFilename,
                comparisonFile.asRequestBody(audioMediaTypeForFile(comparisonFile)),
            )
            .build()

        val req = Request.Builder()
            .url("${baseUrl()}/api/speaker/verify")
            .header("Authorization", "Bearer $accessToken")
            .post(body)
            .build()
        executeJson(req, SpeakerVerifyResponse.serializer())
    }

    suspend fun analyzeCombined(
        accessToken: String,
        referenceFile: File,
        referenceFilename: String,
        suspectedFile: File,
        suspectedFilename: String,
        analysisMode: String = "first_window",
    ): CombinedAnalysisResponse = withContext(Dispatchers.IO) {
        val body = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart(
                "file1",
                referenceFilename,
                referenceFile.asRequestBody(audioMediaTypeForFile(referenceFile)),
            )
            .addFormDataPart(
                "file2",
                suspectedFilename,
                suspectedFile.asRequestBody(audioMediaTypeForFile(suspectedFile)),
            )
            .build()

        val mode = if (analysisMode == "full_recording") "full_recording" else "first_window"
        val req = Request.Builder()
            .url("${baseUrl()}/api/analysis/combined?analysis_mode=$mode")
            .header("Authorization", "Bearer $accessToken")
            .post(body)
            .build()
        executeJson(req, CombinedAnalysisResponse.serializer())
    }

    suspend fun getMyProfile(accessToken: String): ProfileResponse = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}/api/profiles/me")
            .header("Authorization", "Bearer $accessToken")
            .get()
            .build()
        executeJson(req, ProfileResponse.serializer())
    }

    suspend fun updateMyProfile(
        accessToken: String,
        fullName: String?,
        avatarUrl: String? = null,
    ): ProfileResponse = withContext(Dispatchers.IO) {
        val payload = json.encodeToString(
            ProfileUpdateRequest.serializer(),
            ProfileUpdateRequest(fullName = fullName, avatarUrl = avatarUrl),
        )
        val req = Request.Builder()
            .url("${baseUrl()}/api/profiles/me")
            .header("Authorization", "Bearer $accessToken")
            .patch(payload.toRequestBody(jsonMediaType))
            .build()
        executeJson(req, ProfileResponse.serializer())
    }

    suspend fun saveHistory(
        accessToken: String,
        receiptToken: String,
        measuredAcoustics: Map<String, Double>? = null,
    ): SaveHistoryResponse = withContext(Dispatchers.IO) {
        val payload = json.encodeToString(
            SaveHistoryRequest.serializer(),
            SaveHistoryRequest(receiptToken = receiptToken, measuredAcoustics = measuredAcoustics),
        )
        val req = Request.Builder()
            .url("${baseUrl()}/api/history")
            .header("Authorization", "Bearer $accessToken")
            .post(payload.toRequestBody(jsonMediaType))
            .build()
        executeJson(req, SaveHistoryResponse.serializer())
    }

    suspend fun listHistory(
        accessToken: String,
        analysisType: String? = null,
        limit: Int = 30,
        offset: Int = 0,
    ): HistoryListResponse = withContext(Dispatchers.IO) {
        val typeQuery = if (!analysisType.isNullOrBlank()) "&analysis_type=$analysisType" else ""
        val req = Request.Builder()
            .url("${baseUrl()}/api/history?limit=$limit&offset=$offset$typeQuery")
            .header("Authorization", "Bearer $accessToken")
            .get()
            .build()
        executeJson(req, HistoryListResponse.serializer())
    }

    suspend fun getHistoryItem(
        accessToken: String,
        analysisId: String,
    ): AnalysisHistoryItemResponse = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl()}/api/history/$analysisId")
            .header("Authorization", "Bearer $accessToken")
            .get()
            .build()
        executeJson(req, AnalysisHistoryItemResponse.serializer())
    }

    suspend fun deleteHistoryItem(accessToken: String, analysisId: String): Boolean =
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("${baseUrl()}/api/history/$analysisId")
                .header("Authorization", "Bearer $accessToken")
                .delete()
                .build()
            val (code, raw) = awaitCall(req)
            if (code in 200..299) return@withContext true
            throw mapHttpError(code, raw)
        }

    private suspend fun <T> executeJson(
        request: Request,
        serializer: kotlinx.serialization.KSerializer<T>,
    ): T {
        val (code, body) = awaitCall(request)
        if (code in 200..299) {
            return json.decodeFromString(serializer, body)
        }
        throw mapHttpError(code, body)
    }

    private suspend fun awaitCall(request: Request): Pair<Int, String> =
        suspendCancellableCoroutine { cont ->
            val call = client.newCall(request)
            cont.invokeOnCancellation {
                call.cancel()
            }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (cont.isCancelled) return
                    val msg = when (e) {
                        is SocketTimeoutException ->
                            "Backend inference timed out. Long recordings or busy CPU queues take longer; please retry."
                        is ConnectException, is UnknownHostException ->
                            "Cannot reach VoiceGuard backend at ${baseUrl()}. Verify FastAPI is running and URL is correct."
                        else -> "Network error: ${e.message ?: "connection interrupted"}"
                    }
                    cont.resumeWithException(ApiException(msg))
                }

                override fun onResponse(call: Call, response: Response) {
                    val bodyStr = response.use { res ->
                        res.body?.string().orEmpty()
                    }
                    if (!cont.isCancelled) {
                        cont.resume(response.code to bodyStr)
                    }
                }
            })
        }

    private fun mapHttpError(code: Int, rawBody: String): ApiException {
        val detail = runCatching {
            val obj = json.parseToJsonElement(rawBody) as? JsonObject
            obj?.get("detail")?.jsonPrimitive?.content
        }.getOrNull()

        return when (code) {
            401 -> ApiException(
                detail ?: "Your session expired. Please sign in again.",
                statusCode = 401,
                isAuthExpired = true,
            )
            413 -> ApiException(
                detail ?: "Uploaded audio exceeds the backend 15 MB limit.",
                statusCode = 413,
            )
            429, 503 -> ApiException(
                detail ?: "VoiceGuard inference queue or service is temporarily busy. Please try again shortly.",
                statusCode = code,
                isQueueBusy = true,
            )
            504 -> ApiException(
                detail ?: "Backend AI inference timed out while protecting CPU capacity.",
                statusCode = 504,
            )
            else -> ApiException(
                detail ?: "Backend request failed (HTTP $code).",
                statusCode = code,
            )
        }
    }
}
