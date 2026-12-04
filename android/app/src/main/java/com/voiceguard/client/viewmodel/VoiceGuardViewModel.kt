package com.voiceguard.client.viewmodel

import android.app.Application
import android.content.Intent
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.voiceguard.client.audio.AcousticAnalyzer
import com.voiceguard.client.audio.AudioPlayerController
import com.voiceguard.client.audio.LoadedAudioClip
import com.voiceguard.client.audio.RealTimeAudioPipeline
import com.voiceguard.client.audio.WavCodec
import com.voiceguard.client.data.local.SecureTokenStore
import com.voiceguard.client.data.local.ThemePreferences
import com.voiceguard.client.data.model.AnalysisHistoryItemResponse
import com.voiceguard.client.data.model.AuthUserDisplay
import com.voiceguard.client.data.model.CombinedAnalysisResponse
import com.voiceguard.client.data.model.DetectionAnalyzeResponse
import com.voiceguard.client.data.model.HistoryListResponse
import com.voiceguard.client.data.model.ProfileResponse
import com.voiceguard.client.data.model.SpeakerVerifyResponse
import com.voiceguard.client.data.model.ThemeSurface
import com.voiceguard.client.data.model.resolveDisplayUsername
import com.voiceguard.client.data.remote.ApiException
import com.voiceguard.client.data.remote.SupabaseAuthManager
import com.voiceguard.client.data.remote.VoiceGuardApiClient
import com.voiceguard.client.data.repository.VoiceGuardRepository
import com.voiceguard.client.pdf.PdfAudioRow
import com.voiceguard.client.pdf.PdfReportSpec
import com.voiceguard.client.pdf.VoiceGuardPdfGenerator
import io.github.jan.supabase.auth.status.SessionStatus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.Locale

data class EngineHealthUi(
    val label: String = "Checking...",
    val isHealthy: Boolean = true,
)

enum class AudioSlotRole { TARGET, REFERENCE }

data class MainUiState(
    val isAuthenticated: Boolean = false,
    val authLoading: Boolean = true,
    val authBusy: Boolean = false,
    val authError: String? = null,
    val authNotice: String? = null,
    val user: AuthUserDisplay? = null,
    val themeSurface: ThemeSurface = ThemeSurface.DARK,
    val backendUrl: String = "",
    val backendUrlError: String? = null,
    val engineHealth: EngineHealthUi = EngineHealthUi(),

    // Protected route gating
    val guestModalRoute: String? = null,
    val pendingPostAuthRoute: String? = null,

    // Audio workspace state
    val targetClip: LoadedAudioClip? = null,
    val referenceClip: LoadedAudioClip? = null,
    val recordingRole: AudioSlotRole? = null,
    val scanMode: String = "first_window", // first_window | full_recording
    val audioLoadError: String? = null,

    // AI inference results
    val isAnalyzing: Boolean = false,
    val analysisError: String? = null,
    val detectionResult: DetectionAnalyzeResponse? = null,
    val speakerResult: SpeakerVerifyResponse? = null,
    val combinedResult: CombinedAnalysisResponse? = null,
    val savingHistory: Boolean = false,
    val savedHistoryMessage: String? = null,

    // Shared Supabase history
    val historyLoading: Boolean = false,
    val historyError: String? = null,
    val historyResponse: HistoryListResponse? = null,
    val historyTypeFilter: String = "",
    val historySearchQuery: String = "",
    val selectedHistoryDetail: AnalysisHistoryItemResponse? = null,

    // Profile
    val profileBusy: Boolean = false,
    val profileMessage: String? = null,
    val profileError: String? = null,

    // Last generated PDF ready for Open / Share / Save As
    val lastGeneratedPdf: File? = null,
    val pdfError: String? = null,
)

class VoiceGuardViewModel(application: Application) : AndroidViewModel(application) {

    val themePreferences = ThemePreferences(application)
    private val tokenStore = SecureTokenStore(application)
    val authManager = SupabaseAuthManager(tokenStore)
    private val apiClient = VoiceGuardApiClient(baseUrlProvider = { themePreferences.backendBaseUrl.value })
    val repository = VoiceGuardRepository(authManager, apiClient)

    val audioPipeline = RealTimeAudioPipeline()
    val playerController = AudioPlayerController()

    private val _uiState = MutableStateFlow(
        MainUiState(
            themeSurface = themePreferences.themeSurface.value,
            backendUrl = themePreferences.backendBaseUrl.value,
        )
    )
    val uiState: StateFlow<MainUiState> = _uiState.asStateFlow()

    private var activeAnalysisJob: Job? = null
    private var activeRequestTokenId: Long = 0L
    private var syncedProfile: ProfileResponse? = null

    init {
        observeAuthState()
        refreshBackendHealth()
    }

    private fun observeAuthState() {
        viewModelScope.launch {
            authManager.sessionStatus.collect { status ->
                when (status) {
                    is SessionStatus.Authenticated -> {
                        val userInfo = status.session.user ?: authManager.currentUserOrNull()
                        _uiState.update {
                            it.copy(
                                isAuthenticated = true,
                                authLoading = false,
                                user = buildDisplayUser(userInfo, syncedProfile),
                            )
                        }
                        syncProfileFromBackend()
                        refreshHistory()
                    }
                    is SessionStatus.NotAuthenticated -> {
                        syncedProfile = null
                        clearPrivateWorkspaceData()
                        _uiState.update {
                            it.copy(
                                isAuthenticated = false,
                                authLoading = false,
                                user = null,
                                historyResponse = null,
                                selectedHistoryDetail = null,
                            )
                        }
                    }
                    else -> {
                        _uiState.update { it.copy(authLoading = true) }
                    }
                }
            }
        }
    }

    private fun buildDisplayUser(
        userInfo: io.github.jan.supabase.auth.user.UserInfo?,
        profile: ProfileResponse?,
    ): AuthUserDisplay? {
        if (userInfo == null) return null
        val (metaFull, googleName) = authManager.extractMetadataName(userInfo)
        val display = resolveDisplayUsername(
            profileFullName = profile?.fullName,
            metadataFullName = metaFull,
            googleName = googleName,
            email = userInfo.email,
        )
        return AuthUserDisplay(
            id = userInfo.id,
            email = userInfo.email.orEmpty(),
            displayName = display,
            preferredName = profile?.fullName.orEmpty(),
            avatarUrl = profile?.avatarUrl ?: authManager.extractAvatarUrl(userInfo),
            provider = profile?.provider ?: authManager.extractProvider(userInfo),
            createdAt = profile?.createdAt ?: userInfo.createdAt?.toString(),
        )
    }

    private fun syncProfileFromBackend() {
        viewModelScope.launch {
            runCatching { repository.fetchMyProfile() }
                .onSuccess { prof ->
                    syncedProfile = prof
                    _uiState.update {
                        it.copy(user = buildDisplayUser(authManager.currentUserOrNull(), prof))
                    }
                }
        }
    }

    fun handleDeeplink(intent: Intent?) {
        authManager.handleDeeplinkIntent(intent)
    }

    fun refreshBackendHealth() {
        viewModelScope.launch {
            _uiState.update { it.copy(engineHealth = EngineHealthUi("Checking...", true)) }
            repository.fetchHealth()
                .onSuccess { h ->
                    val device = (h.models?.device ?: "CPU").uppercase(Locale.US)
                    val label = when {
                        h.models?.ready == true -> "$device Ready"
                        h.status == "ok" -> "$device API Ready"
                        else -> "Engine Degraded"
                    }
                    _uiState.update {
                        it.copy(engineHealth = EngineHealthUi(label, isHealthy = h.status == "ok"))
                    }
                }
                .onFailure {
                    _uiState.update {
                        it.copy(engineHealth = EngineHealthUi("Backend Offline", isHealthy = false))
                    }
                }
        }
    }

    fun toggleTheme() {
        themePreferences.toggleThemeSurface()
        _uiState.update { it.copy(themeSurface = themePreferences.themeSurface.value) }
    }

    fun updateBackendUrl(rawUrl: String): Boolean {
        val res = themePreferences.setBackendBaseUrl(rawUrl)
        return res.fold(
            onSuccess = { clean ->
                _uiState.update { it.copy(backendUrl = clean, backendUrlError = null) }
                refreshBackendHealth()
                true
            },
            onFailure = { err ->
                _uiState.update { it.copy(backendUrlError = err.message) }
                false
            },
        )
    }

    fun resetBackendUrl() {
        themePreferences.resetBackendBaseUrl()
        _uiState.update {
            it.copy(backendUrl = themePreferences.backendBaseUrl.value, backendUrlError = null)
        }
        refreshBackendHealth()
    }

    // ---- Mandatory Auth Restrictions ----

    fun requestProtectedNavigation(route: String, onNavigate: (String) -> Unit) {
        if (_uiState.value.isAuthenticated) {
            onNavigate(route)
        } else {
            _uiState.update {
                it.copy(guestModalRoute = route, pendingPostAuthRoute = route)
            }
        }
    }

    fun dismissGuestModal() {
        _uiState.update { it.copy(guestModalRoute = null) }
    }

    fun consumePendingPostAuthRoute(): String {
        val pending = _uiState.value.pendingPostAuthRoute
        _uiState.update { it.copy(pendingPostAuthRoute = null, guestModalRoute = null) }
        return pending ?: "home"
    }

    // ---- Authentication Actions ----

    fun loginWithEmail(email: String, password: String, onSuccess: () -> Unit) {
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.signInWithEmail(email, password).fold(
                onSuccess = {
                    _uiState.update { it.copy(authBusy = false, guestModalRoute = null) }
                    onSuccess()
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(
                            authBusy = false,
                            authError = authManager.formatAuthError(err, "Sign in failed."),
                        )
                    }
                },
            )
        }
    }

    fun registerWithEmail(fullName: String, email: String, password: String, onSuccess: () -> Unit) {
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.registerWithEmail(fullName, email, password).fold(
                onSuccess = {
                    _uiState.update { it.copy(authBusy = false, guestModalRoute = null) }
                    onSuccess()
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(
                            authBusy = false,
                            authError = authManager.formatAuthError(err, "Registration failed."),
                        )
                    }
                },
            )
        }
    }

    fun continueWithGoogle() {
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.signInWithGoogle().onFailure { err ->
                _uiState.update {
                    it.copy(
                        authBusy = false,
                        authError = authManager.formatAuthError(err, "Google sign-in failed."),
                    )
                }
            }
        }
    }

    fun sendResetOtp(email: String, onSent: () -> Unit) {
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.requestPasswordResetOtp(email).fold(
                onSuccess = {
                    _uiState.update {
                        it.copy(authBusy = false, authNotice = "Verification OTP / reset link sent to $email.")
                    }
                    onSent()
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(authBusy = false, authError = authManager.formatAuthError(err, "Failed to send OTP."))
                    }
                },
            )
        }
    }

    fun verifyResetOtpAndSetPassword(
        email: String,
        otp: String,
        newPassword: String,
        onDone: () -> Unit,
    ) {
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.verifyPasswordResetOtp(email, otp).fold(
                onSuccess = {
                    authManager.updatePassword(newPassword).fold(
                        onSuccess = {
                            _uiState.update {
                                it.copy(authBusy = false, authNotice = "Password updated successfully.")
                            }
                            onDone()
                        },
                        onFailure = { err ->
                            _uiState.update {
                                it.copy(authBusy = false, authError = authManager.formatAuthError(err, "Password update failed."))
                            }
                        },
                    )
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(authBusy = false, authError = authManager.formatAuthError(err, "OTP verification failed."))
                    }
                },
            )
        }
    }

    fun clearAuthMessages() {
        _uiState.update { it.copy(authError = null, authNotice = null) }
    }

    fun logout(onDone: () -> Unit) {
        viewModelScope.launch {
            cancelAnalysis()
            audioPipeline.cancel()
            playerController.stopAndRelease()
            clearPrivateWorkspaceData()
            authManager.signOut()
            syncedProfile = null
            _uiState.update {
                it.copy(
                    isAuthenticated = false,
                    user = null,
                    pendingPostAuthRoute = null,
                    guestModalRoute = null,
                    historyResponse = null,
                    selectedHistoryDetail = null,
                )
            }
            onDone()
        }
    }

    private fun clearPrivateWorkspaceData() {
        _uiState.update {
            it.copy(
                targetClip = null,
                referenceClip = null,
                recordingRole = null,
                detectionResult = null,
                speakerResult = null,
                combinedResult = null,
                savedHistoryMessage = null,
                analysisError = null,
                lastGeneratedPdf = null,
            )
        }
        // Clean cached temporary recordings/uploads on account change or sign out
        runCatching {
            File(getApplication<Application>().cacheDir, "audio_recordings").deleteRecursively()
            File(getApplication<Application>().cacheDir, "audio_uploads").deleteRecursively()
        }
    }

    // ---- Audio Capture, Upload & Playback ----

    fun loadClipFromUri(uri: Uri, role: AudioSlotRole) {
        if (!_uiState.value.isAuthenticated) return
        viewModelScope.launch {
            _uiState.update { it.copy(audioLoadError = null) }
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val (copiedFile, displayName) = WavCodec.copyUriToCacheFile(
                        getApplication(),
                        uri,
                        role.name.lowercase(Locale.US),
                    ) ?: error("Unable to open selected audio stream.")

                    val ext = displayName.substringAfterLast('.', "wav").lowercase(Locale.US)
                    val decoded = WavCodec.decodeAudioFileForVisuals(copiedFile)
                    val sr = decoded?.first ?: 16000
                    val samples = decoded?.second ?: FloatArray(0)
                    val durationSec = if (samples.isNotEmpty()) samples.size.toDouble() / sr else 0.0
                    val acoustics = AcousticAnalyzer.analyze(samples, sr, durationSec)

                    LoadedAudioClip(
                        id = "${role.name}_${System.currentTimeMillis()}",
                        file = copiedFile,
                        displayName = displayName,
                        formatExtension = ext,
                        sizeBytes = copiedFile.length(),
                        sampleRateHz = sr,
                        durationSec = durationSec,
                        samples = samples,
                        acoustics = acoustics,
                    )
                }
            }
            result.fold(
                onSuccess = { clip -> assignClipToSlot(clip, role) },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(audioLoadError = err.message ?: "Failed to load selected audio file.")
                    }
                },
            )
        }
    }

    fun startMicRecording(role: AudioSlotRole) {
        if (!_uiState.value.isAuthenticated) return
        playerController.stopAndRelease()
        _uiState.update { it.copy(audioLoadError = null, recordingRole = role) }
        audioPipeline.start(
            onAutoStoppedMaxDuration = {
                stopMicRecording()
            },
            onError = { msg ->
                _uiState.update { it.copy(recordingRole = null, audioLoadError = msg) }
            },
        )
    }

    fun stopMicRecording() {
        val role = _uiState.value.recordingRole ?: return
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) {
                audioPipeline.stopToWavFile(getApplication(), role.name.lowercase(Locale.US))
            }
            _uiState.update { it.copy(recordingRole = null) }
            res.fold(
                onSuccess = { clip -> assignClipToSlot(clip, role) },
                onFailure = { err ->
                    _uiState.update { it.copy(audioLoadError = err.message) }
                },
            )
        }
    }

    fun cancelMicRecording() {
        audioPipeline.cancel()
        _uiState.update { it.copy(recordingRole = null) }
    }

    fun removeClip(role: AudioSlotRole) {
        val current = if (role == AudioSlotRole.TARGET) _uiState.value.targetClip else _uiState.value.referenceClip
        if (current != null && playerController.playingClipId.value == current.id) {
            playerController.stopAndRelease()
        }
        _uiState.update {
            if (role == AudioSlotRole.TARGET) {
                it.copy(
                    targetClip = null,
                    detectionResult = null,
                    speakerResult = null,
                    combinedResult = null,
                    savedHistoryMessage = null,
                )
            } else {
                it.copy(
                    referenceClip = null,
                    speakerResult = null,
                    combinedResult = null,
                    savedHistoryMessage = null,
                )
            }
        }
    }

    private fun assignClipToSlot(clip: LoadedAudioClip, role: AudioSlotRole) {
        _uiState.update {
            if (role == AudioSlotRole.TARGET) {
                it.copy(
                    targetClip = clip,
                    detectionResult = null,
                    speakerResult = null,
                    combinedResult = null,
                    analysisError = null,
                    savedHistoryMessage = null,
                )
            } else {
                it.copy(
                    referenceClip = clip,
                    speakerResult = null,
                    combinedResult = null,
                    analysisError = null,
                    savedHistoryMessage = null,
                )
            }
        }
    }

    fun togglePlayback(clip: LoadedAudioClip) {
        playerController.togglePlayPause(clip) { msg ->
            _uiState.update { it.copy(audioLoadError = msg) }
        }
    }

    fun setScanMode(mode: String) {
        val clean = if (mode == "full_recording") "full_recording" else "first_window"
        _uiState.update { it.copy(scanMode = clean) }
    }

    // ---- AI Inference Actions ----

    fun runDetectionAnalysis() {
        val clip = _uiState.value.targetClip ?: return
        launchGuardedAnalysis { reqId ->
            val res = repository.analyzeDetection(clip.file, clip.displayName, _uiState.value.scanMode)
            if (activeRequestTokenId == reqId) {
                _uiState.update {
                    it.copy(
                        isAnalyzing = false,
                        detectionResult = res,
                        speakerResult = null,
                        combinedResult = null,
                        savedHistoryMessage = null,
                    )
                }
            }
        }
    }

    fun runSpeakerVerification() {
        val refClip = _uiState.value.referenceClip ?: return
        val testClip = _uiState.value.targetClip ?: return
        launchGuardedAnalysis { reqId ->
            val res = repository.verifySpeakers(
                refClip.file,
                refClip.displayName,
                testClip.file,
                testClip.displayName,
            )
            if (activeRequestTokenId == reqId) {
                _uiState.update {
                    it.copy(
                        isAnalyzing = false,
                        detectionResult = null,
                        speakerResult = res,
                        combinedResult = null,
                        savedHistoryMessage = null,
                    )
                }
            }
        }
    }

    fun runCombinedAnalysis() {
        val refClip = _uiState.value.referenceClip ?: return
        val suspClip = _uiState.value.targetClip ?: return
        launchGuardedAnalysis { reqId ->
            val res = repository.analyzeCombined(
                refClip.file,
                refClip.displayName,
                suspClip.file,
                suspClip.displayName,
                _uiState.value.scanMode,
            )
            if (activeRequestTokenId == reqId) {
                _uiState.update {
                    it.copy(
                        isAnalyzing = false,
                        detectionResult = null,
                        speakerResult = null,
                        combinedResult = res,
                        savedHistoryMessage = null,
                    )
                }
            }
        }
    }

    fun resetAnalysisResults() {
        cancelAnalysis()
        _uiState.update {
            it.copy(
                detectionResult = null,
                speakerResult = null,
                combinedResult = null,
                analysisError = null,
                savedHistoryMessage = null,
            )
        }
    }

    fun cancelAnalysis() {
        activeRequestTokenId += 1L
        activeAnalysisJob?.cancel()
        activeAnalysisJob = null
        _uiState.update { it.copy(isAnalyzing = false) }
    }

    private fun launchGuardedAnalysis(block: suspend (Long) -> Unit) {
        if (!_uiState.value.isAuthenticated) return
        activeAnalysisJob?.cancel()
        val reqId = ++activeRequestTokenId
        _uiState.update { it.copy(isAnalyzing = true, analysisError = null, savedHistoryMessage = null) }
        activeAnalysisJob = viewModelScope.launch {
            try {
                block(reqId)
            } catch (apiErr: ApiException) {
                if (activeRequestTokenId == reqId) {
                    _uiState.update { it.copy(isAnalyzing = false, analysisError = apiErr.message) }
                }
            } catch (err: Exception) {
                if (activeRequestTokenId == reqId && err !is kotlinx.coroutines.CancellationException) {
                    _uiState.update {
                        it.copy(isAnalyzing = false, analysisError = err.message ?: "Analysis failed.")
                    }
                }
            }
        }
    }

    // ---- Shared History & Profile ----

    fun saveCurrentResultToHistory() {
        val st = _uiState.value
        val receipt = st.detectionResult?.receiptToken
            ?: st.speakerResult?.receiptToken
            ?: st.combinedResult?.receiptToken
            ?: return

        viewModelScope.launch {
            _uiState.update { it.copy(savingHistory = true, savedHistoryMessage = null) }
            runCatching {
                repository.saveHistory(receipt, st.targetClip?.acoustics?.toMeasuredMap())
            }.fold(
                onSuccess = { saved ->
                    _uiState.update {
                        it.copy(
                            savingHistory = false,
                            savedHistoryMessage = if (saved.created) {
                                "Saved to shared Supabase History."
                            } else {
                                "Already saved in your Supabase History."
                            },
                        )
                    }
                    refreshHistory()
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(
                            savingHistory = false,
                            savedHistoryMessage = "Could not save history: ${err.message}",
                        )
                    }
                },
            )
        }
    }

    fun refreshHistory() {
        if (!_uiState.value.isAuthenticated) return
        viewModelScope.launch {
            _uiState.update { it.copy(historyLoading = true, historyError = null) }
            val typeArg = _uiState.value.historyTypeFilter.takeIf { it.isNotBlank() }
            runCatching { repository.listHistory(analysisType = typeArg) }.fold(
                onSuccess = { res ->
                    _uiState.update { it.copy(historyLoading = false, historyResponse = res) }
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(historyLoading = false, historyError = err.message ?: "Failed to load history.")
                    }
                },
            )
        }
    }

    fun setHistoryFilter(typeFilter: String) {
        _uiState.update { it.copy(historyTypeFilter = typeFilter) }
        refreshHistory()
    }

    fun setHistorySearch(query: String) {
        _uiState.update { it.copy(historySearchQuery = query) }
    }

    fun loadHistoryDetail(recordId: String) {
        if (!_uiState.value.isAuthenticated) return
        viewModelScope.launch {
            _uiState.update { it.copy(historyLoading = true, historyError = null) }
            runCatching { repository.getHistoryItem(recordId) }.fold(
                onSuccess = { item ->
                    _uiState.update { it.copy(historyLoading = false, selectedHistoryDetail = item) }
                },
                onFailure = { err ->
                    _uiState.update { it.copy(historyLoading = false, historyError = err.message) }
                },
            )
        }
    }

    fun deleteHistoryItem(recordId: String, onDeleted: (() -> Unit)? = null) {
        viewModelScope.launch {
            _uiState.update { it.copy(historyLoading = true, historyError = null) }
            runCatching { repository.deleteHistoryItem(recordId) }.fold(
                onSuccess = {
                    _uiState.update { it.copy(historyLoading = false, selectedHistoryDetail = null) }
                    refreshHistory()
                    onDeleted?.invoke()
                },
                onFailure = { err ->
                    _uiState.update { it.copy(historyLoading = false, historyError = err.message) }
                },
            )
        }
    }

    fun updatePreferredName(newName: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(profileBusy = true, profileMessage = null, profileError = null) }
            runCatching { repository.updateMyProfile(newName.trim(), _uiState.value.user?.avatarUrl) }.fold(
                onSuccess = { updated ->
                    syncedProfile = updated
                    _uiState.update {
                        it.copy(
                            profileBusy = false,
                            profileMessage = "Profile synced to Supabase PostgreSQL.",
                            user = buildDisplayUser(authManager.currentUserOrNull(), updated),
                        )
                    }
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(profileBusy = false, profileError = err.message ?: "Profile update failed.")
                    }
                },
            )
        }
    }

    // ---- PDF Generation (Detection, Speaker, Combined, History) ----

    fun generateDetectionPdf(onReady: (File) -> Unit) {
        val res = _uiState.value.detectionResult ?: return
        val clip = _uiState.value.targetClip
        val st = _uiState.value
        val spec = PdfReportSpec(
            analysisTypeLabel = "Detection (${res.analysisMode})",
            reportTitle = "AI Voice Deepfake Detection Report",
            username = st.user?.displayName ?: "Authenticated User",
            isAuthenticated = st.isAuthenticated,
            audioRows = listOf(
                PdfAudioRow(
                    role = "Target",
                    filename = res.audioMetadata.filename ?: clip?.displayName ?: "audio.wav",
                    format = res.audioMetadata.sourceFormat,
                    duration = String.format(Locale.US, "%.2fs", res.audioMetadata.durationSec),
                    sampleRate = "${res.audioMetadata.originalSampleRate} -> ${res.audioMetadata.processedSampleRate} Hz",
                    channels = "${res.audioMetadata.originalChannels} ch -> Mono",
                    analyzedWindow = "${String.format(Locale.US, "%.2fs", res.analyzedDurationSec)} (${(res.coverageRatio * 100).toInt()}%, ${res.windowCount} win)",
                    fileSize = clip?.let { "${String.format(Locale.US, "%.1f KB", it.sizeBytes / 1024.0)}" } ?: "N/A",
                )
            ),
            predictionRows = listOf(
                "AASIST Prediction" to res.result.uppercase(Locale.US),
                "Rule-Based Risk" to (res.ruleBasedRisk?.label ?: res.result),
                "Bonafide / Spoof Logits" to "${String.format(Locale.US, "%.4f", res.rawScore)} / ${String.format(Locale.US, "%.4f", res.spoofLogit)} (margin ${String.format(Locale.US, "%.4f", res.logitMargin)})",
                "Scan Coverage" to "${res.analysisMode} · ${res.windowCount} window(s) · ${(res.coverageRatio * 100).toInt()}%",
                "Processing Duration" to "${res.processingTimeMs.toInt()} ms",
            ),
            qualityRows = buildQualityPdfRows(res.audioQuality, "Target"),
            whyBullets = res.whyThisResult,
            acoustics = clip?.acoustics,
            waveformBitmap = clip?.acoustics?.let { AcousticAnalyzer.renderWaveformBitmap(it.waveform64, st.isAuthenticated) },
            spectrogramBitmap = clip?.acoustics?.let { AcousticAnalyzer.renderSpectrogramBitmap(it.spectrogramSlices, it.spectrogramBands, st.isAuthenticated) },
            modelNotes = "Model: ${res.model.name} (${res.model.version}) on ${res.model.device.uppercase(Locale.US)} · Pipeline: ${res.model.pipelineVersion}",
            limitations = res.limitations,
        )
        exportPdfSpec(spec, onReady)
    }

    fun generateSpeakerPdf(onReady: (File) -> Unit) {
        val res = _uiState.value.speakerResult ?: return
        val st = _uiState.value
        val spec = PdfReportSpec(
            analysisTypeLabel = "Speaker Verification",
            reportTitle = "ECAPA-TDNN Speaker Verification Report",
            username = st.user?.displayName ?: "Authenticated User",
            isAuthenticated = st.isAuthenticated,
            audioRows = listOf(
                PdfAudioRow(
                    role = "Reference",
                    filename = res.audio1Metadata.filename ?: st.referenceClip?.displayName ?: "reference.wav",
                    format = res.audio1Metadata.sourceFormat,
                    duration = String.format(Locale.US, "%.2fs", res.audio1Metadata.durationSec),
                    sampleRate = "${res.audio1Metadata.originalSampleRate} -> ${res.audio1Metadata.processedSampleRate} Hz",
                    channels = "${res.audio1Metadata.originalChannels} ch -> Mono",
                    analyzedWindow = "Full Length",
                    fileSize = st.referenceClip?.let { String.format(Locale.US, "%.1f KB", it.sizeBytes / 1024.0) } ?: "N/A",
                ),
                PdfAudioRow(
                    role = "Comparison",
                    filename = res.audio2Metadata.filename ?: st.targetClip?.displayName ?: "comparison.wav",
                    format = res.audio2Metadata.sourceFormat,
                    duration = String.format(Locale.US, "%.2fs", res.audio2Metadata.durationSec),
                    sampleRate = "${res.audio2Metadata.originalSampleRate} -> ${res.audio2Metadata.processedSampleRate} Hz",
                    channels = "${res.audio2Metadata.originalChannels} ch -> Mono",
                    analyzedWindow = "Full Length",
                    fileSize = st.targetClip?.let { String.format(Locale.US, "%.1f KB", it.sizeBytes / 1024.0) } ?: "N/A",
                ),
            ),
            predictionRows = listOf(
                "Speaker Prediction" to res.result.uppercase(Locale.US),
                "Cosine Similarity" to String.format(Locale.US, "%.4f (raw embedding similarity)", res.cosineSimilarity),
                "Decision Threshold" to String.format(Locale.US, "%.2f", res.threshold),
                "Reliability Status" to res.reliabilityStatus,
                "Processing Duration" to "${res.processingTimeMs.toInt()} ms",
            ),
            qualityRows = buildQualityPdfRows(res.audio1Quality, "Reference") + buildQualityPdfRows(res.audio2Quality, "Comparison"),
            whyBullets = res.whyThisResult,
            acoustics = st.targetClip?.acoustics,
            waveformBitmap = st.targetClip?.acoustics?.let { AcousticAnalyzer.renderWaveformBitmap(it.waveform64, st.isAuthenticated) },
            spectrogramBitmap = null,
            modelNotes = "Model: ${res.model.name} (${res.embeddingDimension}-D, ${res.model.version}) on ${res.model.device.uppercase(Locale.US)}",
            limitations = res.limitations,
        )
        exportPdfSpec(spec, onReady)
    }

    fun generateCombinedPdf(onReady: (File) -> Unit) {
        val res = _uiState.value.combinedResult ?: return
        val st = _uiState.value
        val spec = PdfReportSpec(
            analysisTypeLabel = "Combined AASIST + ECAPA",
            reportTitle = "Combined Deepfake & Speaker Verification Report",
            username = st.user?.displayName ?: "Authenticated User",
            isAuthenticated = st.isAuthenticated,
            audioRows = listOf(
                PdfAudioRow(
                    role = "Reference (file1)",
                    filename = res.audio1Metadata.filename ?: st.referenceClip?.displayName ?: "ref.wav",
                    format = res.audio1Metadata.sourceFormat,
                    duration = String.format(Locale.US, "%.2fs", res.audio1Metadata.totalDurationSec),
                    sampleRate = "${res.audio1Metadata.originalSampleRate} -> 16000 Hz",
                    channels = "${res.audio1Metadata.originalChannels} ch -> Mono",
                    analyzedWindow = "${String.format(Locale.US, "%.2fs", res.audio1Metadata.aasistAnalyzedDurationSec)} (${(res.audio1Metadata.coverageRatio * 100).toInt()}%)",
                    fileSize = st.referenceClip?.let { String.format(Locale.US, "%.1f KB", it.sizeBytes / 1024.0) } ?: "N/A",
                ),
                PdfAudioRow(
                    role = "Target (file2)",
                    filename = res.audio2Metadata.filename ?: st.targetClip?.displayName ?: "target.wav",
                    format = res.audio2Metadata.sourceFormat,
                    duration = String.format(Locale.US, "%.2fs", res.audio2Metadata.totalDurationSec),
                    sampleRate = "${res.audio2Metadata.originalSampleRate} -> 16000 Hz",
                    channels = "${res.audio2Metadata.originalChannels} ch -> Mono",
                    analyzedWindow = "${String.format(Locale.US, "%.2fs", res.audio2Metadata.aasistAnalyzedDurationSec)} (${(res.audio2Metadata.coverageRatio * 100).toInt()}%)",
                    fileSize = st.targetClip?.let { String.format(Locale.US, "%.1f KB", it.sizeBytes / 1024.0) } ?: "N/A",
                ),
            ),
            predictionRows = listOf(
                "Combined Assessment" to "${res.combinedAssessment} (Risk: ${res.riskLevel.uppercase(Locale.US)})",
                "Reference AASIST" to "${res.referenceAuthenticity.result.uppercase(Locale.US)} (${String.format(Locale.US, "%.4f", res.referenceAuthenticity.rawScore)})",
                "Suspected AASIST" to "${res.suspectedAuthenticity.result.uppercase(Locale.US)} (${String.format(Locale.US, "%.4f", res.suspectedAuthenticity.rawScore)})",
                "ECAPA Speaker" to "${res.speakerVerification.result} · Cosine ${String.format(Locale.US, "%.4f", res.speakerVerification.cosineSimilarity)} vs ${String.format(Locale.US, "%.2f", res.speakerVerification.threshold)}",
                "Total CPU Time" to "${res.processingTimesMs.totalMs.toInt()} ms",
            ),
            qualityRows = buildQualityPdfRows(res.audio1Quality, "Reference") + buildQualityPdfRows(res.audio2Quality, "Suspected"),
            whyBullets = res.whyThisResult,
            acoustics = st.targetClip?.acoustics,
            waveformBitmap = st.targetClip?.acoustics?.let { AcousticAnalyzer.renderWaveformBitmap(it.waveform64, st.isAuthenticated) },
            spectrogramBitmap = st.targetClip?.acoustics?.let { AcousticAnalyzer.renderSpectrogramBitmap(it.spectrogramSlices, it.spectrogramBands, st.isAuthenticated) },
            modelNotes = "Models: AASIST (ASVspoof2019-LA) + ECAPA-TDNN (VoxCeleb 192-D)",
            limitations = res.limitations,
        )
        exportPdfSpec(spec, onReady)
    }

    fun generateHistoryPdf(item: AnalysisHistoryItemResponse, onReady: (File) -> Unit) {
        val st = _uiState.value
        val scoresList = item.rawScores.entries.map { (k, v) ->
            val fmt = (v as? JsonPrimitive)?.doubleOrNull?.let { String.format(Locale.US, "%.4f", it) }
                ?: v.jsonPrimitive.contentOrNull ?: v.toString()
            k to fmt
        }
        val spec = PdfReportSpec(
            analysisTypeLabel = item.analysisType,
            reportTitle = "Saved Historical Voice Analysis Report",
            reportId = "VG-${item.id.take(8).uppercase(Locale.US)}",
            username = st.user?.displayName ?: "Authenticated User",
            isAuthenticated = st.isAuthenticated,
            analyzedAtIsoUtc = item.createdAt,
            audioRows = emptyList(),
            predictionRows = listOf(
                "Authoritative Result" to item.analysisResult.uppercase(Locale.US),
                "Rule-Based Risk" to (item.riskAssessment ?: "N/A"),
                "Processing Time" to "${item.processingTimeMs.toInt()} ms",
            ) + scoresList,
            qualityRows = emptyList(),
            whyBullets = listOf(
                "Persisted cloud history record fetched directly from authenticated Supabase PostgreSQL storage.",
                "Raw audio bytes and embeddings are intentionally omitted from persistent database storage.",
            ),
            acoustics = null,
            waveformBitmap = null,
            spectrogramBitmap = null,
            modelNotes = item.modelVersions.entries.joinToString(" · ") { "${it.key}: ${it.value}" },
            limitations = "Raw audio signals and waveform plots are never saved to cloud history for user privacy.",
            visualUnavailableReason = "Historical Supabase records do not store raw audio waveforms or spectrograms by privacy design.",
        )
        exportPdfSpec(spec, onReady)
    }

    private fun exportPdfSpec(spec: PdfReportSpec, onReady: (File) -> Unit) {
        viewModelScope.launch {
            val res = withContext(Dispatchers.IO) {
                VoiceGuardPdfGenerator.generatePdfFile(getApplication(), spec)
            }
            res.fold(
                onSuccess = { pdfFile ->
                    _uiState.update { it.copy(lastGeneratedPdf = pdfFile, pdfError = null) }
                    onReady(pdfFile)
                },
                onFailure = { err ->
                    _uiState.update { it.copy(pdfError = err.message ?: "Failed to generate PDF.") }
                },
            )
        }
    }

    private fun buildQualityPdfRows(q: com.voiceguard.client.data.model.AudioQualityDto?, prefix: String): List<Pair<String, String>> {
        if (q == null) return emptyList()
        return buildList {
            add("$prefix Quality Grade" to "${q.overallQuality.uppercase(Locale.US)} — ${q.reliabilityImpact}")
            add("$prefix Active Speech" to "${String.format(Locale.US, "%.2fs", q.activeSpeechSec)} / ${String.format(Locale.US, "%.2fs", q.durationSec)} (${(q.speechActivityRatio * 100).toInt()}%)")
            add("$prefix SNR & Clipping" to "SNR: ${q.estimatedSnrDb?.let { String.format(Locale.US, "%.1f dB", it) } ?: "N/A"} · Clipped: ${q.clippedSamples}")
            q.warnings.forEach { w ->
                add("$prefix [${w.code}]" to w.message)
            }
        }
    }

    override fun onCleared() {
        super.onCleared()
        activeAnalysisJob?.cancel()
        audioPipeline.cancel()
        playerController.stopAndRelease()
    }
}
