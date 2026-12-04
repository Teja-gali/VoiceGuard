package com.voiceguard.client.ui.navigation

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Analytics
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.voiceguard.client.data.model.FeatureKind
import com.voiceguard.client.pdf.VoiceGuardPdfGenerator
import com.voiceguard.client.ui.components.AudioWaveBackground
import com.voiceguard.client.ui.components.BackendUrlDialog
import com.voiceguard.client.ui.components.GuestAuthDialog
import com.voiceguard.client.ui.components.PdfActionDialog
import com.voiceguard.client.ui.screens.FeatureWorkspaceScreen
import com.voiceguard.client.ui.screens.ForgotResetPasswordScreen
import com.voiceguard.client.ui.screens.HistoryDetailScreen
import com.voiceguard.client.ui.screens.HistoryScreen
import com.voiceguard.client.ui.screens.HomeScreen
import com.voiceguard.client.ui.screens.LoginScreen
import com.voiceguard.client.ui.screens.ProfileScreen
import com.voiceguard.client.ui.screens.QuickAnalysisScreen
import com.voiceguard.client.ui.screens.RegisterScreen
import com.voiceguard.client.ui.screens.WelcomeScreen
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import com.voiceguard.client.viewmodel.AudioSlotRole
import com.voiceguard.client.viewmodel.VoiceGuardViewModel
import java.io.File

@Composable
fun VoiceGuardAppRoot(viewModel: VoiceGuardViewModel) {
    val uiState by viewModel.uiState.collectAsState()
    val reactiveEnergy by viewModel.playerController.reactiveEnergy.collectAsState()
    val reactiveBands by viewModel.playerController.reactiveBands.collectAsState()
    val playingClipId by viewModel.playerController.playingClipId.collectAsState()
    val isPlaying by viewModel.playerController.isPlaying.collectAsState()
    val posMs by viewModel.playerController.positionMs.collectAsState()
    val durMs by viewModel.playerController.durationMs.collectAsState()
    val recElapsedMs by viewModel.audioPipeline.elapsedMs.collectAsState()
    val liveMicAmp by viewModel.audioPipeline.liveAmplitude.collectAsState()

    val context = LocalContext.current
    val navController = rememberNavController()
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route ?: "welcome"

    var pendingPickRole by remember { mutableStateOf(AudioSlotRole.TARGET) }
    var pendingRecordRole by remember { mutableStateOf<AudioSlotRole?>(null) }
    var showBackendDialog by remember { mutableStateOf(false) }
    var activePdfForDialog by remember { mutableStateOf<File?>(null) }

    val audioPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            viewModel.loadClipFromUri(uri, pendingPickRole)
        }
    }

    val micPermLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val role = pendingRecordRole
        pendingRecordRole = null
        if (granted && role != null) {
            viewModel.startMicRecording(role)
        } else if (!granted) {
            Toast.makeText(context, "Microphone permission is required for recording speech.", Toast.LENGTH_SHORT).show()
        }
    }

    val savePdfSafLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri: Uri? ->
        val src = activePdfForDialog ?: return@rememberLauncherForActivityResult
        if (uri != null && src.exists()) {
            runCatching {
                context.contentResolver.openOutputStream(uri)?.use { out ->
                    src.inputStream().use { input -> input.copyTo(out) }
                }
                Toast.makeText(context, "PDF report saved cleanly.", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                Toast.makeText(context, "Failed saving PDF: ${err.message}", Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun requestAudioPick(role: AudioSlotRole) {
        pendingPickRole = role
        audioPicker.launch(arrayOf("audio/*"))
    }

    fun requestMicStart(role: AudioSlotRole) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            viewModel.startMicRecording(role)
        } else {
            pendingRecordRole = role
            micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    fun exportActivePdf() {
        when {
            uiState.combinedResult != null -> viewModel.generateCombinedPdf { activePdfForDialog = it }
            uiState.speakerResult != null -> viewModel.generateSpeakerPdf { activePdfForDialog = it }
            uiState.detectionResult != null -> viewModel.generateDetectionPdf { activePdfForDialog = it }
        }
    }

    fun navigateProtected(route: String) {
        viewModel.requestProtectedNavigation(route) { approved ->
            navController.navigate(approved) {
                launchSingleTop = true
            }
        }
    }

    // Automatic intended-route redirect once session becomes Authenticated
    LaunchedEffect(uiState.isAuthenticated) {
        if (uiState.isAuthenticated && currentRoute in setOf("login", "register", "forgot_password")) {
            val dest = viewModel.consumePendingPostAuthRoute()
            navController.navigate(dest) {
                popUpTo("home") { inclusive = false }
                launchSingleTop = true
            }
        }
    }

    VoiceGuardTheme(
        isAuthenticated = uiState.isAuthenticated,
        surface = uiState.themeSurface,
    ) {
        val colors = VoiceGuardTheme.colors
        val showBottomBar = currentRoute in setOf("home", "quick_analysis", "history", "profile") ||
            currentRoute.startsWith("feature/") || currentRoute.startsWith("history_detail/")

        Box(modifier = Modifier.fillMaxSize()) {
            // Animated ambient + playback-reactive background waves in BOTH Light and Dark modes
            if (currentRoute != "welcome") {
                AudioWaveBackground(
                    reactiveEnergy = reactiveEnergy,
                    reactiveBands = reactiveBands,
                )
            }

            Scaffold(
                containerColor = Color.Transparent,
                bottomBar = {
                    if (showBottomBar) {
                        NavigationBar(
                            containerColor = colors.navBarSurface,
                            contentColor = Color.White,
                        ) {
                            val itemColors = NavigationBarItemDefaults.colors(
                                selectedIconColor = colors.brightAccent,
                                selectedTextColor = Color.White,
                                indicatorColor = colors.primary.copy(alpha = 0.25f),
                                unselectedIconColor = Color.White.copy(alpha = 0.7f),
                                unselectedTextColor = Color.White.copy(alpha = 0.7f),
                            )
                            NavigationBarItem(
                                selected = currentRoute == "home",
                                onClick = {
                                    navController.navigate("home") {
                                        popUpTo("home") { inclusive = true }
                                        launchSingleTop = true
                                    }
                                },
                                icon = { Icon(Icons.Filled.Home, contentDescription = "Home") },
                                label = { Text("Home") },
                                colors = itemColors,
                            )
                            NavigationBarItem(
                                selected = currentRoute == "quick_analysis",
                                onClick = { navigateProtected("quick_analysis") },
                                icon = { Icon(Icons.Filled.Analytics, contentDescription = "Analyze") },
                                label = { Text("Analyze") },
                                colors = itemColors,
                            )
                            NavigationBarItem(
                                selected = currentRoute == "history" || currentRoute.startsWith("history_detail"),
                                onClick = { navigateProtected("history") },
                                icon = { Icon(Icons.Filled.History, contentDescription = "History") },
                                label = { Text("History") },
                                colors = itemColors,
                            )
                            NavigationBarItem(
                                selected = currentRoute == "profile",
                                onClick = { navigateProtected("profile") },
                                icon = { Icon(Icons.Filled.Person, contentDescription = "Profile") },
                                label = { Text("Profile") },
                                colors = itemColors,
                            )
                        }
                    }
                },
            ) { innerPadding ->
                NavHost(
                    navController = navController,
                    startDestination = "welcome",
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(innerPadding),
                ) {
                    composable("welcome") {
                        WelcomeScreen(
                            onFinished = {
                                navController.navigate("home") {
                                    popUpTo("welcome") { inclusive = true }
                                }
                            }
                        )
                    }

                    composable("home") {
                        HomeScreen(
                            uiState = uiState,
                            onToggleTheme = viewModel::toggleTheme,
                            onOpenBackendSettings = { showBackendDialog = true },
                            onOpenLogin = {
                                viewModel.clearAuthMessages()
                                navController.navigate("login")
                            },
                            onOpenRegister = {
                                viewModel.clearAuthMessages()
                                navController.navigate("register")
                            },
                            onOpenQuickAnalysis = { navigateProtected("quick_analysis") },
                            onOpenFeature = { feature -> navigateProtected(feature.route) },
                        )
                    }

                    composable("login") {
                        LoginScreen(
                            uiState = uiState,
                            onBack = { navController.popBackStack() },
                            onLogin = { email, pass ->
                                viewModel.loginWithEmail(email, pass) {
                                    val dest = viewModel.consumePendingPostAuthRoute()
                                    navController.navigate(dest) {
                                        popUpTo("home") { inclusive = false }
                                        launchSingleTop = true
                                    }
                                }
                            },
                            onGoogleSignIn = viewModel::continueWithGoogle,
                            onNavigateRegister = {
                                viewModel.clearAuthMessages()
                                navController.navigate("register")
                            },
                            onNavigateForgotPassword = {
                                viewModel.clearAuthMessages()
                                navController.navigate("forgot_password")
                            },
                        )
                    }

                    composable("register") {
                        RegisterScreen(
                            uiState = uiState,
                            onBack = { navController.popBackStack() },
                            onRegister = { name, email, pass ->
                                viewModel.registerWithEmail(name, email, pass) {
                                    val dest = viewModel.consumePendingPostAuthRoute()
                                    navController.navigate(dest) {
                                        popUpTo("home") { inclusive = false }
                                        launchSingleTop = true
                                    }
                                }
                            },
                            onGoogleSignIn = viewModel::continueWithGoogle,
                            onNavigateLogin = {
                                viewModel.clearAuthMessages()
                                navController.navigate("login")
                            },
                        )
                    }

                    composable("forgot_password") {
                        ForgotResetPasswordScreen(
                            uiState = uiState,
                            onBack = { navController.popBackStack() },
                            onSendOtp = viewModel::sendResetOtp,
                            onVerifyOtpAndReset = viewModel::verifyResetOtpAndSetPassword,
                            onDoneNavigateLogin = {
                                navController.navigate("login") {
                                    popUpTo("login") { inclusive = true }
                                }
                            },
                        )
                    }

                    composable("quick_analysis") {
                        if (uiState.isAuthenticated) {
                            QuickAnalysisScreen(
                                uiState = uiState,
                                recordingElapsedMs = recElapsedMs,
                                liveAmplitude = liveMicAmp,
                                playingClipId = playingClipId,
                                isPlaying = isPlaying,
                                playbackPosMs = posMs,
                                playbackDurMs = durMs,
                                onUploadClick = ::requestAudioPick,
                                onStartRecord = ::requestMicStart,
                                onStopRecord = viewModel::stopMicRecording,
                                onCancelRecord = viewModel::cancelMicRecording,
                                onTogglePlay = viewModel::togglePlayback,
                                onSeekFraction = viewModel.playerController::seekToFraction,
                                onRemoveClip = viewModel::removeClip,
                                onSetScanMode = viewModel::setScanMode,
                                onRunDetection = viewModel::runDetectionAnalysis,
                                onRunSpeakerVerify = viewModel::runSpeakerVerification,
                                onRunCombined = viewModel::runCombinedAnalysis,
                                onCancelAnalysis = viewModel::cancelAnalysis,
                                onResetResults = viewModel::resetAnalysisResults,
                                onSaveHistory = viewModel::saveCurrentResultToHistory,
                                onExportPdf = ::exportActivePdf,
                            )
                        }
                    }

                    FeatureKind.entries.forEach { featureKind ->
                        composable(featureKind.route) {
                            if (uiState.isAuthenticated) {
                                FeatureWorkspaceScreen(
                                    feature = featureKind,
                                    uiState = uiState,
                                    recordingElapsedMs = recElapsedMs,
                                    liveAmplitude = liveMicAmp,
                                    playingClipId = playingClipId,
                                    isPlaying = isPlaying,
                                    playbackPosMs = posMs,
                                    playbackDurMs = durMs,
                                    onBack = { navController.popBackStack() },
                                    onUploadClick = ::requestAudioPick,
                                    onStartRecord = ::requestMicStart,
                                    onStopRecord = viewModel::stopMicRecording,
                                    onCancelRecord = viewModel::cancelMicRecording,
                                    onTogglePlay = viewModel::togglePlayback,
                                    onSeekFraction = viewModel.playerController::seekToFraction,
                                    onRemoveClip = viewModel::removeClip,
                                    onSetScanMode = viewModel::setScanMode,
                                    onRunDetection = viewModel::runDetectionAnalysis,
                                    onRunSpeakerVerify = viewModel::runSpeakerVerification,
                                    onRunCombined = viewModel::runCombinedAnalysis,
                                    onCancelAnalysis = viewModel::cancelAnalysis,
                                    onResetResults = viewModel::resetAnalysisResults,
                                    onSaveHistory = viewModel::saveCurrentResultToHistory,
                                    onExportPdf = ::exportActivePdf,
                                )
                            }
                        }
                    }

                    composable("history") {
                        if (uiState.isAuthenticated) {
                            HistoryScreen(
                                uiState = uiState,
                                onRefresh = viewModel::refreshHistory,
                                onSetFilter = viewModel::setHistoryFilter,
                                onSearchChange = viewModel::setHistorySearch,
                                onOpenDetail = { id ->
                                    viewModel.loadHistoryDetail(id)
                                    navController.navigate("history_detail/$id")
                                },
                                onExportItemPdf = { row ->
                                    viewModel.generateHistoryPdf(row) { activePdfForDialog = it }
                                },
                                onDeleteItem = { id -> viewModel.deleteHistoryItem(id) },
                            )
                        }
                    }

                    composable("history_detail/{recordId}") { backStackEntry ->
                        if (uiState.isAuthenticated) {
                            val recordId = backStackEntry.arguments?.getString("recordId").orEmpty()
                            LaunchedEffect(recordId) {
                                if (recordId.isNotBlank() && uiState.selectedHistoryDetail?.id != recordId) {
                                    viewModel.loadHistoryDetail(recordId)
                                }
                            }
                            HistoryDetailScreen(
                                item = uiState.selectedHistoryDetail,
                                loading = uiState.historyLoading,
                                onBack = { navController.popBackStack() },
                                onExportPdf = { row ->
                                    viewModel.generateHistoryPdf(row) { activePdfForDialog = it }
                                },
                                onDelete = { id ->
                                    viewModel.deleteHistoryItem(id) { navController.popBackStack() }
                                },
                            )
                        }
                    }

                    composable("profile") {
                        if (uiState.isAuthenticated) {
                            ProfileScreen(
                                uiState = uiState,
                                onUpdatePreferredName = viewModel::updatePreferredName,
                                onToggleTheme = viewModel::toggleTheme,
                                onOpenBackendSettings = { showBackendDialog = true },
                                onLogout = {
                                    viewModel.logout {
                                        navController.navigate("home") {
                                            popUpTo("home") { inclusive = true }
                                        }
                                    }
                                },
                            )
                        }
                    }
                }
            }

            if (uiState.guestModalRoute != null) {
                GuestAuthDialog(
                    onDismiss = viewModel::dismissGuestModal,
                    onCreateAccount = {
                        viewModel.dismissGuestModal()
                        viewModel.clearAuthMessages()
                        navController.navigate("register")
                    },
                    onSignIn = {
                        viewModel.dismissGuestModal()
                        viewModel.clearAuthMessages()
                        navController.navigate("login")
                    },
                )
            }

            if (showBackendDialog) {
                BackendUrlDialog(
                    currentUrl = uiState.backendUrl,
                    errorMessage = uiState.backendUrlError,
                    onSave = { url ->
                        if (viewModel.updateBackendUrl(url)) {
                            showBackendDialog = false
                        }
                    },
                    onResetDefault = viewModel::resetBackendUrl,
                    onDismiss = { showBackendDialog = false },
                )
            }

            activePdfForDialog?.let { pdfFile ->
                PdfActionDialog(
                    pdfFile = pdfFile,
                    onOpenPdf = {
                        runCatching {
                            context.startActivity(VoiceGuardPdfGenerator.buildOpenPdfIntent(context, pdfFile))
                        }.onFailure {
                            Toast.makeText(context, "No PDF viewer installed; use Save or Share PDF.", Toast.LENGTH_SHORT).show()
                        }
                    },
                    onSharePdf = {
                        val intent = Intent.createChooser(
                            VoiceGuardPdfGenerator.buildSharePdfIntent(context, pdfFile, "Analysis Report"),
                            "Share VoiceGuard PDF Report",
                        )
                        context.startActivity(intent)
                    },
                    onSavePdfCopy = {
                        savePdfSafLauncher.launch(pdfFile.name)
                    },
                    onDismiss = { activePdfForDialog = null },
                )
            }
        }
    }
}
