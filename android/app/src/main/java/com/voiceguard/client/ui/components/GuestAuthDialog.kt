package com.voiceguard.client.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.voiceguard.client.ui.theme.VoiceGuardTheme

/**
 * Mandatory authentication modal shown whenever a guest taps any protected AI,
 * recording, history, PDF, or profile feature.
 */
@Composable
fun GuestAuthDialog(
    onDismiss: () -> Unit,
    onCreateAccount: () -> Unit,
    onSignIn: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(24.dp))
                .background(
                    Brush.verticalGradient(
                        listOf(Color(0xF2063024), Color(0xF5041812))
                    )
                )
                .border(1.2.dp, colors.secondary.copy(alpha = 0.48f), RoundedCornerShape(24.dp))
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(54.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.primary.copy(alpha = 0.22f))
                    .border(1.dp, colors.secondary.copy(alpha = 0.5f), RoundedCornerShape(16.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Filled.Shield,
                    contentDescription = null,
                    tint = colors.brightAccent,
                    modifier = Modifier.size(28.dp),
                )
            }

            Text(
                text = "Unlock the Power of VoiceGuard",
                color = Color.White,
                fontSize = 21.sp,
                fontWeight = FontWeight.Bold,
            )

            Text(
                text = "Create your free account to analyze voices, verify speakers and access detailed AI-powered insights.",
                color = Color.White.copy(alpha = 0.85f),
                fontSize = 13.5.sp,
                lineHeight = 19.sp,
            )

            Spacer(modifier = Modifier.height(4.dp))

            Button(
                onClick = onCreateAccount,
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.primary,
                    contentColor = Color.White,
                ),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Text("Create Free Account", fontWeight = FontWeight.Bold, color = Color.White)
            }

            OutlinedButton(
                onClick = onSignIn,
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                border = androidx.compose.foundation.BorderStroke(
                    1.dp,
                    colors.secondary.copy(alpha = 0.5f),
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Text("Sign In", fontWeight = FontWeight.SemiBold, color = Color.White)
            }

            TextButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.CenterHorizontally),
            ) {
                Text("Continue Browsing as Guest", color = Color.White.copy(alpha = 0.75f), fontSize = 12.sp)
            }
        }
    }
}
