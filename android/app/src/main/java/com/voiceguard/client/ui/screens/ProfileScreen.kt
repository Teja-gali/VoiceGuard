package com.voiceguard.client.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.SettingsEthernet
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import com.voiceguard.client.viewmodel.MainUiState

@Composable
fun ProfileScreen(
    uiState: MainUiState,
    onUpdatePreferredName: (String) -> Unit,
    onToggleTheme: () -> Unit,
    onOpenBackendSettings: () -> Unit,
    onLogout: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    val user = uiState.user
    var preferredInput by remember(user?.preferredName, user?.displayName) {
        mutableStateOf(user?.preferredName?.ifBlank { user.displayName }.orEmpty())
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(20.dp))
                    .background(colors.cardSurface)
                    .border(1.dp, colors.cardBorder, RoundedCornerShape(20.dp))
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    val initial = (user?.displayName?.firstOrNull() ?: 'U').uppercaseChar()
                    Box(
                        modifier = Modifier
                            .size(56.dp)
                            .clip(CircleShape)
                            .background(Brush.linearGradient(listOf(colors.secondary, colors.darkAccent)))
                            .border(1.5.dp, colors.brightAccent.copy(alpha = 0.65f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(initial.toString(), color = Color.White, fontWeight = FontWeight.Black, fontSize = 22.sp)
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(user?.displayName ?: "Authenticated User", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 19.sp)
                        Text(user?.email.orEmpty(), color = Color.White.copy(alpha = 0.78f), fontSize = 12.5.sp)
                        Text("Provider: ${user?.provider ?: "email"}", color = colors.secondary, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }

                OutlinedTextField(
                    value = preferredInput,
                    onValueChange = { preferredInput = it },
                    singleLine = true,
                    label = { Text("Preferred Greeting Name (Homepage)", color = Color.White.copy(alpha = 0.8f)) },
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White,
                        focusedBorderColor = colors.primary,
                        unfocusedBorderColor = colors.cardBorder,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )

                Button(
                    onClick = { onUpdatePreferredName(preferredInput) },
                    enabled = !uiState.profileBusy && preferredInput.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
                    modifier = Modifier.fillMaxWidth().height(46.dp),
                ) {
                    Text(if (uiState.profileBusy) "Syncing to Supabase..." else "Save Profile Name", fontWeight = FontWeight.Bold)
                }

                uiState.profileMessage?.let {
                    Text(it, color = colors.brightAccent, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                }
                uiState.profileError?.let {
                    Text(it, color = colors.semanticDanger, fontSize = 12.5.sp)
                }
            }
        }

        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(colors.cardSurface)
                    .border(1.dp, colors.cardBorder, RoundedCornerShape(18.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("Appearance & Local Backend", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)

                OutlinedButton(
                    onClick = onToggleTheme,
                    modifier = Modifier.fillMaxWidth().height(46.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                    border = BorderStroke(1.dp, colors.secondary.copy(alpha = 0.5f)),
                ) {
                    Icon(if (colors.isDark) Icons.Filled.LightMode else Icons.Filled.DarkMode, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text(if (colors.isDark) "Switch to Light Mode (#FFE1C2)" else "Switch to Dark Mode")
                }

                OutlinedButton(
                    onClick = onOpenBackendSettings,
                    modifier = Modifier.fillMaxWidth().height(46.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                    border = BorderStroke(1.dp, colors.secondary.copy(alpha = 0.5f)),
                ) {
                    Icon(Icons.Filled.SettingsEthernet, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text("Backend URL: ${uiState.backendUrl}")
                }
            }
        }

        item {
            Button(
                onClick = onLogout,
                colors = ButtonDefaults.buttonColors(containerColor = colors.semanticDanger, contentColor = Color.White),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("Sign Out", fontWeight = FontWeight.Bold)
            }
        }
    }
}
