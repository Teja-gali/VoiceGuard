package com.voiceguard.client

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import com.voiceguard.client.ui.navigation.VoiceGuardAppRoot
import com.voiceguard.client.viewmodel.VoiceGuardViewModel

/**
 * Main single-activity entrypoint for VoiceGuard Android.
 * Handles edge-to-edge theming and Supabase PKCE OAuth/recovery deep-link callbacks.
 */
class MainActivity : ComponentActivity() {

    private val viewModel: VoiceGuardViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        viewModel.handleDeeplink(intent)
        setContent {
            VoiceGuardAppRoot(viewModel = viewModel)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        viewModel.handleDeeplink(intent)
    }

    override fun onStop() {
        super.onStop()
        viewModel.playerController.pause()
        viewModel.audioPipeline.cancel()
    }
}
