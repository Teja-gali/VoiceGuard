package com.voiceguard.client.data.repository

import com.voiceguard.client.data.model.AnalysisHistoryItemResponse
import com.voiceguard.client.data.model.CombinedAnalysisResponse
import com.voiceguard.client.data.model.DetectionAnalyzeResponse
import com.voiceguard.client.data.model.HealthResponse
import com.voiceguard.client.data.model.HistoryListResponse
import com.voiceguard.client.data.model.ProfileResponse
import com.voiceguard.client.data.model.SaveHistoryResponse
import com.voiceguard.client.data.model.SpeakerVerifyResponse
import com.voiceguard.client.data.remote.ApiException
import com.voiceguard.client.data.remote.SupabaseAuthManager
import com.voiceguard.client.data.remote.VoiceGuardApiClient
import java.io.File

/**
 * Mediates authenticated FastAPI requests with automatic access-token refresh retry on 401.
 */
class VoiceGuardRepository(
    private val authManager: SupabaseAuthManager,
    private val apiClient: VoiceGuardApiClient,
) {

    suspend fun fetchHealth(): Result<HealthResponse> = runCatching {
        apiClient.getHealth()
    }

    private suspend fun <T> withValidToken(block: suspend (String) -> T): T {
        val token = authManager.currentAccessTokenOrNull()
            ?: authManager.refreshSessionIfPossible()
            ?: throw ApiException(
                "Authentication is required. Please sign in to continue.",
                statusCode = 401,
                isAuthExpired = true,
            )

        return try {
            block(token)
        } catch (err: ApiException) {
            if (err.isAuthExpired) {
                val refreshed = authManager.refreshSessionIfPossible()
                    ?: throw ApiException(
                        "Your session expired and could not be refreshed. Please sign in again.",
                        statusCode = 401,
                        isAuthExpired = true,
                    )
                block(refreshed)
            } else {
                throw err
            }
        }
    }

    suspend fun analyzeDetection(
        audioFile: File,
        uploadFilename: String,
        analysisMode: String,
    ): DetectionAnalyzeResponse = withValidToken { token ->
        apiClient.analyzeDetection(token, audioFile, uploadFilename, analysisMode)
    }

    suspend fun verifySpeakers(
        referenceFile: File,
        referenceFilename: String,
        comparisonFile: File,
        comparisonFilename: String,
    ): SpeakerVerifyResponse = withValidToken { token ->
        apiClient.verifySpeakers(
            token,
            referenceFile,
            referenceFilename,
            comparisonFile,
            comparisonFilename,
        )
    }

    suspend fun analyzeCombined(
        referenceFile: File,
        referenceFilename: String,
        suspectedFile: File,
        suspectedFilename: String,
        analysisMode: String,
    ): CombinedAnalysisResponse = withValidToken { token ->
        apiClient.analyzeCombined(
            token,
            referenceFile,
            referenceFilename,
            suspectedFile,
            suspectedFilename,
            analysisMode,
        )
    }

    suspend fun fetchMyProfile(): ProfileResponse = withValidToken { token ->
        apiClient.getMyProfile(token)
    }

    suspend fun updateMyProfile(fullName: String?, avatarUrl: String? = null): ProfileResponse =
        withValidToken { token ->
            val updated = apiClient.updateMyProfile(token, fullName, avatarUrl)
            authManager.syncAuthMetadataName(updated.fullName)
            updated
        }

    suspend fun saveHistory(
        receiptToken: String,
        measuredAcoustics: Map<String, Double>?,
    ): SaveHistoryResponse = withValidToken { token ->
        apiClient.saveHistory(token, receiptToken, measuredAcoustics)
    }

    suspend fun listHistory(
        analysisType: String? = null,
        limit: Int = 30,
        offset: Int = 0,
    ): HistoryListResponse = withValidToken { token ->
        apiClient.listHistory(token, analysisType, limit, offset)
    }

    suspend fun getHistoryItem(analysisId: String): AnalysisHistoryItemResponse =
        withValidToken { token ->
            apiClient.getHistoryItem(token, analysisId)
        }

    suspend fun deleteHistoryItem(analysisId: String): Boolean = withValidToken { token ->
        apiClient.deleteHistoryItem(token, analysisId)
    }
}
