package com.voiceguard.client.data.remote

import android.content.Intent
import com.voiceguard.client.BuildConfig
import com.voiceguard.client.data.local.SecureTokenStore
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.ExternalAuthAction
import io.github.jan.supabase.auth.FlowType
import io.github.jan.supabase.auth.OtpType
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.handleDeeplinks
import io.github.jan.supabase.auth.providers.Google
import io.github.jan.supabase.auth.providers.builtin.Email
import io.github.jan.supabase.auth.status.SessionStatus
import io.github.jan.supabase.auth.user.UserInfo
import io.github.jan.supabase.createSupabaseClient
import io.ktor.client.engine.okhttp.OkHttp
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Shared Supabase authentication client connecting Android to the exact VoiceGuard
 * Supabase project with Keystore-encrypted SessionManager, PKCE Google OAuth,
 * email login/registration, and OTP password recovery.
 *
 * Uses ONLY public client configuration (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`).
 * Zero database passwords or service_role keys are embedded.
 */
class SupabaseAuthManager(
    private val tokenStore: SecureTokenStore,
) {
    val client: SupabaseClient = createSupabaseClient(
        supabaseUrl = BuildConfig.SUPABASE_URL,
        supabaseKey = BuildConfig.SUPABASE_PUBLISHABLE_KEY,
    ) {
        httpEngine = OkHttp.create()
        install(Auth) {
            sessionManager = tokenStore
            flowType = FlowType.PKCE
            scheme = BuildConfig.OAUTH_REDIRECT_SCHEME
            host = BuildConfig.OAUTH_REDIRECT_HOST
            defaultExternalAuthAction = ExternalAuthAction.CustomTabs()
            autoLoadFromStorage = true
            alwaysAutoRefresh = true
        }
    }

    val sessionStatus: StateFlow<SessionStatus>
        get() = client.auth.sessionStatus

    fun handleDeeplinkIntent(intent: Intent?) {
        if (intent != null) {
            runCatching { client.handleDeeplinks(intent) }
        }
    }

    fun currentAccessTokenOrNull(): String? = client.auth.currentAccessTokenOrNull()

    fun currentUserOrNull(): UserInfo? = client.auth.currentUserOrNull()

    suspend fun refreshSessionIfPossible(): String? {
        runCatching {
            client.auth.refreshCurrentSession()
        }
        return client.auth.currentAccessTokenOrNull()
    }

    suspend fun signInWithEmail(email: String, password: String): Result<Unit> = runCatching {
        client.auth.signInWith(Email) {
            this.email = email.trim()
            this.password = password
        }
    }

    suspend fun registerWithEmail(fullName: String, email: String, password: String): Result<Unit> =
        runCatching {
            val cleanName = fullName.trim()
            client.auth.signUpWith(Email) {
                this.email = email.trim()
                this.password = password
                data = buildJsonObject {
                    put("full_name", JsonPrimitive(cleanName))
                }
            }
        }

    suspend fun signInWithGoogle(): Result<Unit> = runCatching {
        client.auth.signInWith(Google)
    }

    suspend fun requestPasswordResetOtp(email: String): Result<Unit> = runCatching {
        client.auth.resetPasswordForEmail(
            email = email.trim(),
            redirectUrl = "${BuildConfig.OAUTH_REDIRECT_SCHEME}://${BuildConfig.OAUTH_REDIRECT_HOST}",
        )
    }

    suspend fun verifyPasswordResetOtp(email: String, otpToken: String): Result<Unit> = runCatching {
        client.auth.verifyEmailOtp(
            type = OtpType.Email.RECOVERY,
            email = email.trim(),
            token = otpToken.replace("\\s+".toRegex(), "").trim(),
        )
    }

    suspend fun updatePassword(newPassword: String): Result<Unit> = runCatching {
        client.auth.updateUser {
            password = newPassword
        }
    }

    suspend fun syncAuthMetadataName(fullName: String?) {
        runCatching {
            client.auth.updateUser {
                data = buildJsonObject {
                    put("full_name", JsonPrimitive(fullName.orEmpty()))
                }
            }
        }
    }

    suspend fun signOut() {
        runCatching { client.auth.signOut() }
        tokenStore.deleteSession()
    }

    fun extractMetadataName(user: UserInfo?): Pair<String?, String?> {
        val meta = user?.userMetadata ?: return null to null
        val fullName = runCatching { meta["full_name"]?.jsonPrimitive?.content }.getOrNull()
        val googleName = runCatching { meta["name"]?.jsonPrimitive?.content }.getOrNull()
        return fullName to googleName
    }

    fun extractAvatarUrl(user: UserInfo?): String? {
        val meta = user?.userMetadata ?: return null
        return runCatching {
            meta["avatar_url"]?.jsonPrimitive?.content ?: meta["picture"]?.jsonPrimitive?.content
        }.getOrNull()
    }

    fun extractProvider(user: UserInfo?): String {
        val appMeta = user?.appMetadata ?: return "email"
        return runCatching { appMeta["provider"]?.jsonPrimitive?.content }.getOrNull() ?: "email"
    }

    fun formatAuthError(err: Throwable, fallback: String): String {
        val msg = err.message.orEmpty()
        val lower = msg.lowercase()
        return when {
            "invalid login credentials" in lower -> "Invalid email or password."
            "email not confirmed" in lower ->
                "Account email is unconfirmed in Supabase. Disable Confirm Email in Supabase Auth settings for immediate login."
            "already registered" in lower ->
                "An account with this email already exists. Sign in or reset your password."
            "otp" in lower || ("token" in lower && ("expired" in lower || "invalid" in lower)) ->
                "Invalid or expired OTP code. Please verify or request a new code."
            "network" in lower || "failed to connect" in lower || "unable to resolve host" in lower ->
                "Unable to reach Supabase authentication. Check internet access and try again."
            msg.isNotBlank() -> msg
            else -> fallback
        }
    }
}
