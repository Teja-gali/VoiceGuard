package com.voiceguard.client.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.voiceguard.client.ui.components.VoiceGuardLogo
import com.voiceguard.client.ui.theme.VoiceGuardTheme
import com.voiceguard.client.viewmodel.MainUiState

@Composable
fun LoginScreen(
    uiState: MainUiState,
    onBack: () -> Unit,
    onLogin: (String, String) -> Unit,
    onGoogleSignIn: () -> Unit,
    onNavigateRegister: () -> Unit,
    onNavigateForgotPassword: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }

    AuthScaffold(title = "Welcome Back", subtitle = "Sign in with your shared VoiceGuard Supabase account", onBack = onBack) {
        AuthField(value = email, onValueChange = { email = it }, label = "Email Address")
        AuthPasswordField(
            value = password,
            onValueChange = { password = it },
            label = "Password",
            show = showPassword,
            onToggleShow = { showPassword = !showPassword },
        )

        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = onNavigateForgotPassword) {
                Text("Forgot Password?", color = colors.secondary, fontSize = 12.5.sp)
            }
        }

        AuthFeedbackBanner(error = uiState.authError, notice = uiState.authNotice)

        Button(
            onClick = { onLogin(email, password) },
            enabled = !uiState.authBusy && email.isNotBlank() && password.isNotBlank(),
            colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().height(48.dp),
        ) {
            if (uiState.authBusy) {
                CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                Spacer(Modifier.width(8.dp))
            }
            Text("Sign In", fontWeight = FontWeight.Bold)
        }

        OutlinedButton(
            onClick = onGoogleSignIn,
            enabled = !uiState.authBusy,
            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
            border = BorderStroke(1.dp, colors.secondary.copy(alpha = 0.5f)),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().height(48.dp),
        ) {
            Text("Continue with Google", fontWeight = FontWeight.SemiBold)
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("New to VoiceGuard? ", color = Color.White.copy(alpha = 0.78f), fontSize = 12.5.sp)
            TextButton(onClick = onNavigateRegister) {
                Text("Create Account", color = colors.brightAccent, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
            }
        }
    }
}

@Composable
fun RegisterScreen(
    uiState: MainUiState,
    onBack: () -> Unit,
    onRegister: (String, String, String) -> Unit,
    onGoogleSignIn: () -> Unit,
    onNavigateLogin: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    var fullName by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var localError by remember { mutableStateOf<String?>(null) }

    AuthScaffold(title = "Create Account", subtitle = "Unlock AI detection, speaker verification, history & PDF reports", onBack = onBack) {
        AuthField(value = fullName, onValueChange = { fullName = it }, label = "Full Name (Greeting Display)")
        AuthField(value = email, onValueChange = { email = it }, label = "Email Address")
        AuthPasswordField(
            value = password,
            onValueChange = { password = it },
            label = "Password (min 8 chars)",
            show = showPassword,
            onToggleShow = { showPassword = !showPassword },
        )
        AuthPasswordField(
            value = confirmPassword,
            onValueChange = { confirmPassword = it },
            label = "Confirm Password",
            show = showPassword,
            onToggleShow = { showPassword = !showPassword },
        )

        AuthFeedbackBanner(error = localError ?: uiState.authError, notice = uiState.authNotice)

        Button(
            onClick = {
                localError = when {
                    fullName.isBlank() -> "Please enter your name."
                    !email.contains("@") -> "Please enter a valid email address."
                    password.length < 8 -> "Password must be at least 8 characters."
                    password != confirmPassword -> "Passwords do not match."
                    else -> null
                }
                if (localError == null) {
                    onRegister(fullName, email, password)
                }
            },
            enabled = !uiState.authBusy,
            colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().height(48.dp),
        ) {
            if (uiState.authBusy) {
                CircularProgressIndicator(color = Color.White, modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                Spacer(Modifier.width(8.dp))
            }
            Text("Create Free Account", fontWeight = FontWeight.Bold)
        }

        OutlinedButton(
            onClick = onGoogleSignIn,
            enabled = !uiState.authBusy,
            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
            border = BorderStroke(1.dp, colors.secondary.copy(alpha = 0.5f)),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().height(48.dp),
        ) {
            Text("Continue with Google", fontWeight = FontWeight.SemiBold)
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Already registered? ", color = Color.White.copy(alpha = 0.78f), fontSize = 12.5.sp)
            TextButton(onClick = onNavigateLogin) {
                Text("Sign In", color = colors.brightAccent, fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
            }
        }
    }
}

@Composable
fun ForgotResetPasswordScreen(
    uiState: MainUiState,
    onBack: () -> Unit,
    onSendOtp: (String, onSent: () -> Unit) -> Unit,
    onVerifyOtpAndReset: (String, String, String, onDone: () -> Unit) -> Unit,
    onDoneNavigateLogin: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    var step by remember { mutableStateOf(1) }
    var email by remember { mutableStateOf("") }
    var otpCode by remember { mutableStateOf("") }
    var newPassword by remember { mutableStateOf("") }
    var showPwd by remember { mutableStateOf(false) }

    AuthScaffold(
        title = if (step == 1) "Forgot Password" else "Verify OTP & Reset",
        subtitle = if (step == 1) "Request a password recovery OTP sent to your Supabase account email" else "Enter the email OTP code and choose your new password",
        onBack = onBack,
    ) {
        AuthField(value = email, onValueChange = { email = it }, label = "Registered Email")

        if (step == 2) {
            AuthField(value = otpCode, onValueChange = { otpCode = it }, label = "6-Digit Email OTP Code")
            AuthPasswordField(
                value = newPassword,
                onValueChange = { newPassword = it },
                label = "New Password",
                show = showPwd,
                onToggleShow = { showPwd = !showPwd },
            )
        }

        AuthFeedbackBanner(error = uiState.authError, notice = uiState.authNotice)

        if (step == 1) {
            Button(
                onClick = { onSendOtp(email) { step = 2 } },
                enabled = !uiState.authBusy && email.contains("@"),
                colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                Text("Send Recovery OTP", fontWeight = FontWeight.Bold)
            }
            TextButton(onClick = { step = 2 }, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                Text("Already received OTP code?", color = colors.secondary, fontSize = 12.5.sp)
            }
        } else {
            Button(
                onClick = {
                    onVerifyOtpAndReset(email, otpCode, newPassword) {
                        onDoneNavigateLogin()
                    }
                },
                enabled = !uiState.authBusy && otpCode.isNotBlank() && newPassword.length >= 8,
                colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = Color.White),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                Text("Verify OTP & Update Password", fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun AuthScaffold(
    title: String,
    subtitle: String,
    onBack: () -> Unit,
    content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(18.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        TextButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
            Spacer(Modifier.width(6.dp))
            Text("Back", color = Color.White)
        }
        Spacer(Modifier.height(6.dp))
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(22.dp))
                .background(colors.cardSurface)
                .border(1.dp, colors.cardBorder, RoundedCornerShape(22.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                VoiceGuardLogo(size = 38.dp)
                Text("VOICEGUARD", color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp, letterSpacing = 1.6.sp)
            }
            Text(title, color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Bold)
            Text(subtitle, color = Color.White.copy(alpha = 0.8f), fontSize = 13.sp)
            content()
        }
    }
}

@Composable
private fun AuthField(value: String, onValueChange: (String) -> Unit, label: String) {
    val colors = VoiceGuardTheme.colors
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        label = { Text(label, color = Color.White.copy(alpha = 0.8f)) },
        colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = Color.White,
            unfocusedTextColor = Color.White,
            focusedBorderColor = colors.primary,
            unfocusedBorderColor = colors.cardBorder,
            cursorColor = colors.primary,
        ),
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun AuthPasswordField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    show: Boolean,
    onToggleShow: () -> Unit,
) {
    val colors = VoiceGuardTheme.colors
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        label = { Text(label, color = Color.White.copy(alpha = 0.8f)) },
        visualTransformation = if (show) VisualTransformation.None else PasswordVisualTransformation(),
        trailingIcon = {
            IconButton(onClick = onToggleShow) {
                Icon(
                    imageVector = if (show) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
                    contentDescription = if (show) "Hide password" else "Show password",
                    tint = Color.White.copy(alpha = 0.8f),
                )
            }
        },
        colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = Color.White,
            unfocusedTextColor = Color.White,
            focusedBorderColor = colors.primary,
            unfocusedBorderColor = colors.cardBorder,
            cursorColor = colors.primary,
        ),
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun AuthFeedbackBanner(error: String?, notice: String?) {
    val colors = VoiceGuardTheme.colors
    if (!error.isNullOrBlank()) {
        Text(
            text = error,
            color = Color.White,
            fontSize = 12.5.sp,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(colors.semanticDanger.copy(alpha = 0.25f))
                .border(1.dp, colors.semanticDanger.copy(alpha = 0.55f), RoundedCornerShape(10.dp))
                .padding(10.dp),
        )
    }
    if (!notice.isNullOrBlank()) {
        Text(
            text = notice,
            color = Color.White,
            fontSize = 12.5.sp,
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(colors.primary.copy(alpha = 0.22f))
                .border(1.dp, colors.secondary.copy(alpha = 0.55f), RoundedCornerShape(10.dp))
                .padding(10.dp),
        )
    }
}
