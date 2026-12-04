package com.voiceguard.client.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class HealthModelsStatus(
    @SerialName("aasist_loaded") val aasistLoaded: Boolean = false,
    @SerialName("ecapa_loaded") val ecapaLoaded: Boolean = false,
    val device: String = "CPU",
    val ready: Boolean = false,
)

@Serializable
data class HealthDatabaseStatus(
    val configured: Boolean = false,
    val status: String = "unknown",
)

@Serializable
data class HealthResponse(
    val status: String = "unknown",
    val service: String = "VoiceGuard Backend",
    val version: String = "1.0.0",
    val database: HealthDatabaseStatus? = null,
    val models: HealthModelsStatus? = null,
)

@Serializable
data class QualityWarningDto(
    val code: String,
    val severity: String,
    val message: String,
)

@Serializable
data class AudioQualityDto(
    @SerialName("overall_quality") val overallQuality: String,
    @SerialName("reliability_impact") val reliabilityImpact: String = "",
    @SerialName("duration_sec") val durationSec: Double = 0.0,
    @SerialName("active_speech_sec") val activeSpeechSec: Double = 0.0,
    @SerialName("speech_activity_ratio") val speechActivityRatio: Double = 0.0,
    @SerialName("rms_energy") val rmsEnergy: Double = 0.0,
    @SerialName("rms_dbfs") val rmsDbfs: Double = -60.0,
    @SerialName("peak_amplitude") val peakAmplitude: Double = 0.0,
    @SerialName("clipping_ratio") val clippingRatio: Double = 0.0,
    @SerialName("clipped_samples") val clippedSamples: Int = 0,
    @SerialName("estimated_snr_db") val estimatedSnrDb: Double? = null,
    @SerialName("is_silent") val isSilent: Boolean = false,
    @SerialName("has_insufficient_speech") val hasInsufficientSpeech: Boolean = false,
    @SerialName("has_low_energy") val hasLowEnergy: Boolean = false,
    @SerialName("has_excessive_clipping") val hasExcessiveClipping: Boolean = false,
    @SerialName("has_high_noise") val hasHighNoise: Boolean = false,
    @SerialName("is_short_duration") val isShortDuration: Boolean = false,
    val warnings: List<QualityWarningDto> = emptyList(),
    @SerialName("quality_note") val qualityNote: String = "",
)

@Serializable
data class WindowScoreDto(
    @SerialName("window_index") val windowIndex: Int,
    @SerialName("start_sec") val startSec: Double,
    @SerialName("end_sec") val endSec: Double,
    @SerialName("valid_samples") val validSamples: Int,
    @SerialName("valid_fraction") val validFraction: Double,
    @SerialName("was_padded") val wasPadded: Boolean = false,
    @SerialName("raw_score") val rawScore: Double,
    @SerialName("spoof_logit") val spoofLogit: Double,
    @SerialName("logit_margin") val logitMargin: Double,
    val result: String,
)

@Serializable
data class DetectionModelInfoDto(
    val name: String = "AASIST",
    val version: String = "ASVspoof2019-LA",
    @SerialName("checkpoint_revision") val checkpointRevision: String = "",
    val device: String = "cpu",
    @SerialName("input_window_samples") val inputWindowSamples: Int = 64600,
    @SerialName("pipeline_version") val pipelineVersion: String = "phase12-v1",
)

@Serializable
data class DetectionAudioMetadataDto(
    val filename: String? = null,
    @SerialName("source_format") val sourceFormat: String = "wav",
    @SerialName("original_sample_rate") val originalSampleRate: Int = 16000,
    @SerialName("processed_sample_rate") val processedSampleRate: Int = 16000,
    @SerialName("original_channels") val originalChannels: Int = 1,
    @SerialName("original_samples") val originalSamples: Int = 0,
    @SerialName("duration_sec") val durationSec: Double = 0.0,
    @SerialName("was_padded") val wasPadded: Boolean = false,
    @SerialName("was_trimmed") val wasTrimmed: Boolean = false,
    @SerialName("analyzed_samples") val analyzedSamples: Int = 0,
    @SerialName("analyzed_duration_sec") val analyzedDurationSec: Double = 0.0,
    @SerialName("coverage_ratio") val coverageRatio: Double = 1.0,
    @SerialName("window_count") val windowCount: Int = 1,
)

@Serializable
data class RuleBasedRiskDto(
    val level: String = "low",
    val label: String = "",
    val basis: String = "",
)

@Serializable
data class DetectionAnalyzeResponse(
    val result: String,
    @SerialName("raw_score") val rawScore: Double,
    @SerialName("spoof_logit") val spoofLogit: Double,
    @SerialName("logit_margin") val logitMargin: Double,
    @SerialName("score_interpretation") val scoreInterpretation: String = "",
    @SerialName("processing_time_ms") val processingTimeMs: Double = 0.0,
    @SerialName("analysis_mode") val analysisMode: String = "first_window",
    @SerialName("aggregation_method") val aggregationMethod: String = "first_window",
    @SerialName("window_count") val windowCount: Int = 1,
    @SerialName("analyzed_duration_sec") val analyzedDurationSec: Double = 0.0,
    @SerialName("coverage_ratio") val coverageRatio: Double = 1.0,
    @SerialName("window_scores") val windowScores: List<WindowScoreDto> = emptyList(),
    @SerialName("is_inconclusive") val isInconclusive: Boolean = false,
    @SerialName("rule_based_risk") val ruleBasedRisk: RuleBasedRiskDto? = null,
    @SerialName("audio_quality") val audioQuality: AudioQualityDto? = null,
    @SerialName("why_this_result") val whyThisResult: List<String> = emptyList(),
    val model: DetectionModelInfoDto = DetectionModelInfoDto(),
    @SerialName("audio_metadata") val audioMetadata: DetectionAudioMetadataDto = DetectionAudioMetadataDto(),
    val limitations: String = "",
    @SerialName("receipt_token") val receiptToken: String? = null,
)

@Serializable
data class SpeakerModelInfoDto(
    val name: String = "ECAPA-TDNN",
    val version: String = "VoxCeleb",
    @SerialName("checkpoint_revision") val checkpointRevision: String = "",
    val device: String = "cpu",
    val license: String = "Apache-2.0",
    @SerialName("pipeline_version") val pipelineVersion: String = "phase12-v1",
)

@Serializable
data class SpeakerAudioMetadataDto(
    val filename: String? = null,
    @SerialName("source_format") val sourceFormat: String = "wav",
    @SerialName("original_sample_rate") val originalSampleRate: Int = 16000,
    @SerialName("processed_sample_rate") val processedSampleRate: Int = 16000,
    @SerialName("original_channels") val originalChannels: Int = 1,
    val samples: Int = 0,
    @SerialName("duration_sec") val durationSec: Double = 0.0,
    @SerialName("rms_energy") val rmsEnergy: Double = 0.0,
)

@Serializable
data class SpeakerVerifyResponse(
    val result: String,
    val verified: Boolean,
    @SerialName("cosine_similarity") val cosineSimilarity: Double,
    val threshold: Double = 0.25,
    @SerialName("score_interpretation") val scoreInterpretation: String = "",
    @SerialName("embedding_dimension") val embeddingDimension: Int = 192,
    @SerialName("processing_time_ms") val processingTimeMs: Double = 0.0,
    @SerialName("reliability_status") val reliabilityStatus: String = "reliable",
    @SerialName("is_inconclusive") val isInconclusive: Boolean = false,
    @SerialName("quality_warnings") val qualityWarnings: List<QualityWarningDto> = emptyList(),
    @SerialName("audio1_quality") val audio1Quality: AudioQualityDto? = null,
    @SerialName("audio2_quality") val audio2Quality: AudioQualityDto? = null,
    @SerialName("why_this_result") val whyThisResult: List<String> = emptyList(),
    val model: SpeakerModelInfoDto = SpeakerModelInfoDto(),
    @SerialName("audio1_metadata") val audio1Metadata: SpeakerAudioMetadataDto = SpeakerAudioMetadataDto(),
    @SerialName("audio2_metadata") val audio2Metadata: SpeakerAudioMetadataDto = SpeakerAudioMetadataDto(),
    val limitations: String = "",
    @SerialName("receipt_token") val receiptToken: String? = null,
)

@Serializable
data class CombinedAuthenticityDto(
    val result: String,
    @SerialName("raw_score") val rawScore: Double,
    @SerialName("spoof_logit") val spoofLogit: Double,
    @SerialName("logit_margin") val logitMargin: Double,
    @SerialName("score_interpretation") val scoreInterpretation: String = "",
    @SerialName("processing_time_ms") val processingTimeMs: Double = 0.0,
    @SerialName("analysis_mode") val analysisMode: String = "first_window",
    @SerialName("aggregation_method") val aggregationMethod: String = "first_window",
    @SerialName("window_count") val windowCount: Int = 1,
    @SerialName("coverage_ratio") val coverageRatio: Double = 1.0,
    @SerialName("aasist_analyzed_samples") val aasistAnalyzedSamples: Int = 0,
    @SerialName("aasist_analyzed_duration_sec") val aasistAnalyzedDurationSec: Double = 0.0,
    @SerialName("was_padded") val wasPadded: Boolean = false,
    @SerialName("was_trimmed") val wasTrimmed: Boolean = false,
    @SerialName("window_note") val windowNote: String = "",
    @SerialName("is_inconclusive") val isInconclusive: Boolean = false,
    @SerialName("window_scores") val windowScores: List<WindowScoreDto> = emptyList(),
)

@Serializable
data class CombinedSpeakerDto(
    val result: String,
    val verified: Boolean,
    @SerialName("cosine_similarity") val cosineSimilarity: Double,
    val threshold: Double = 0.25,
    @SerialName("score_interpretation") val scoreInterpretation: String = "",
    @SerialName("embedding_dimension") val embeddingDimension: Int = 192,
    @SerialName("processing_time_ms") val processingTimeMs: Double = 0.0,
    @SerialName("reliability_status") val reliabilityStatus: String = "reliable",
    @SerialName("is_inconclusive") val isInconclusive: Boolean = false,
)

@Serializable
data class CombinedProcessingTimesDto(
    @SerialName("reference_aasist_ms") val referenceAasistMs: Double = 0.0,
    @SerialName("suspected_aasist_ms") val suspectedAasistMs: Double = 0.0,
    @SerialName("ecapa_verification_ms") val ecapaVerificationMs: Double = 0.0,
    @SerialName("total_ms") val totalMs: Double = 0.0,
)

@Serializable
data class CombinedAudioMetadataDto(
    val filename: String? = null,
    @SerialName("source_format") val sourceFormat: String = "wav",
    @SerialName("original_sample_rate") val originalSampleRate: Int = 16000,
    @SerialName("processed_sample_rate") val processedSampleRate: Int = 16000,
    @SerialName("original_channels") val originalChannels: Int = 1,
    @SerialName("total_samples") val totalSamples: Int = 0,
    @SerialName("total_duration_sec") val totalDurationSec: Double = 0.0,
    @SerialName("aasist_analyzed_samples") val aasistAnalyzedSamples: Int = 0,
    @SerialName("aasist_analyzed_duration_sec") val aasistAnalyzedDurationSec: Double = 0.0,
    @SerialName("coverage_ratio") val coverageRatio: Double = 1.0,
    @SerialName("window_count") val windowCount: Int = 1,
    @SerialName("was_padded") val wasPadded: Boolean = false,
    @SerialName("was_trimmed") val wasTrimmed: Boolean = false,
    @SerialName("rms_energy") val rmsEnergy: Double = 0.0,
)

@Serializable
data class CombinedAnalysisResponse(
    @SerialName("reference_authenticity") val referenceAuthenticity: CombinedAuthenticityDto,
    @SerialName("suspected_authenticity") val suspectedAuthenticity: CombinedAuthenticityDto,
    @SerialName("speaker_verification") val speakerVerification: CombinedSpeakerDto,
    @SerialName("reference_reliable") val referenceReliable: Boolean,
    @SerialName("reference_reliability_warning") val referenceReliabilityWarning: String? = null,
    @SerialName("identity_conclusion_trusted") val identityConclusionTrusted: Boolean,
    @SerialName("is_inconclusive") val isInconclusive: Boolean = false,
    @SerialName("reliability_status") val reliabilityStatus: String = "reliable",
    @SerialName("quality_warnings") val qualityWarnings: List<QualityWarningDto> = emptyList(),
    @SerialName("audio1_quality") val audio1Quality: AudioQualityDto? = null,
    @SerialName("audio2_quality") val audio2Quality: AudioQualityDto? = null,
    @SerialName("assessment_code") val assessmentCode: String,
    @SerialName("risk_level") val riskLevel: String,
    @SerialName("combined_assessment") val combinedAssessment: String,
    val explanation: String = "",
    @SerialName("why_this_result") val whyThisResult: List<String> = emptyList(),
    @SerialName("assessment_basis") val assessmentBasis: String = "",
    @SerialName("processing_times_ms") val processingTimesMs: CombinedProcessingTimesDto = CombinedProcessingTimesDto(),
    @SerialName("audio1_metadata") val audio1Metadata: CombinedAudioMetadataDto = CombinedAudioMetadataDto(),
    @SerialName("audio2_metadata") val audio2Metadata: CombinedAudioMetadataDto = CombinedAudioMetadataDto(),
    val limitations: String = "",
    @SerialName("receipt_token") val receiptToken: String? = null,
)

@Serializable
data class ProfileResponse(
    val id: String,
    val email: String? = null,
    @SerialName("full_name") val fullName: String? = null,
    @SerialName("avatar_url") val avatarUrl: String? = null,
    val provider: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("updated_at") val updatedAt: String? = null,
)

@Serializable
data class ProfileUpdateRequest(
    @SerialName("full_name") val fullName: String? = null,
    @SerialName("avatar_url") val avatarUrl: String? = null,
)

@Serializable
data class SaveHistoryRequest(
    @SerialName("receipt_token") val receiptToken: String,
    @SerialName("measured_acoustics") val measuredAcoustics: Map<String, Double>? = null,
)

@Serializable
data class AnalysisHistoryItemResponse(
    val id: String,
    @SerialName("user_id") val userId: String,
    @SerialName("analysis_type") val analysisType: String,
    @SerialName("analysis_result") val analysisResult: String,
    @SerialName("risk_assessment") val riskAssessment: String? = null,
    @SerialName("audio_metadata") val audioMetadata: Map<String, JsonElement> = emptyMap(),
    @SerialName("raw_scores") val rawScores: Map<String, JsonElement> = emptyMap(),
    @SerialName("model_versions") val modelVersions: Map<String, JsonElement> = emptyMap(),
    @SerialName("processing_time_ms") val processingTimeMs: Double = 0.0,
    @SerialName("detailed_result") val detailedResult: Map<String, JsonElement> = emptyMap(),
    @SerialName("created_at") val createdAt: String = "",
)

@Serializable
data class SaveHistoryResponse(
    val created: Boolean,
    val item: AnalysisHistoryItemResponse,
)

@Serializable
data class HistoryListResponse(
    val items: List<AnalysisHistoryItemResponse> = emptyList(),
    @SerialName("total_returned") val totalReturned: Int = 0,
    @SerialName("total_saved") val totalSaved: Int = 0,
    @SerialName("spoof_flagged_count") val spoofFlaggedCount: Int = 0,
    @SerialName("genuine_count") val genuineCount: Int = 0,
    @SerialName("combined_count") val combinedCount: Int = 0,
    @SerialName("speaker_verification_count") val speakerVerificationCount: Int = 0,
)
