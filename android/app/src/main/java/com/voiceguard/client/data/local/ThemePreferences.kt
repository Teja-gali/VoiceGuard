package com.voiceguard.client.data.local

import android.content.Context
import com.voiceguard.client.BuildConfig
import com.voiceguard.client.data.model.ThemeSurface
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Lightweight preferences manager persisting user theme selection (Dark / Light)
 * and local debug backend base URL across app restarts.
 */
class ThemePreferences(context: Context) {

    private val prefs = context.getSharedPreferences("voiceguard_ui_prefs", Context.MODE_PRIVATE)

    private val _themeSurface = MutableStateFlow(loadThemeSurface())
    val themeSurface: StateFlow<ThemeSurface> = _themeSurface.asStateFlow()

    private val _backendBaseUrl = MutableStateFlow(loadBackendBaseUrl())
    val backendBaseUrl: StateFlow<String> = _backendBaseUrl.asStateFlow()

    private fun loadThemeSurface(): ThemeSurface {
        val raw = prefs.getString(KEY_THEME_SURFACE, ThemeSurface.DARK.name)
        return if (raw == ThemeSurface.LIGHT.name) ThemeSurface.LIGHT else ThemeSurface.DARK
    }

    private fun loadBackendBaseUrl(): String {
        val raw = prefs.getString(KEY_BACKEND_URL, null)?.trim()
        return sanitizeBackendUrl(raw ?: BuildConfig.DEFAULT_API_BASE_URL)
    }

    fun setThemeSurface(surface: ThemeSurface) {
        _themeSurface.value = surface
        prefs.edit().putString(KEY_THEME_SURFACE, surface.name).apply()
    }

    fun toggleThemeSurface() {
        setThemeSurface(
            if (_themeSurface.value == ThemeSurface.DARK) ThemeSurface.LIGHT else ThemeSurface.DARK
        )
    }

    fun setBackendBaseUrl(url: String): Result<String> {
        val clean = sanitizeBackendUrl(url)
        if (!BuildConfig.ALLOW_DEBUG_HTTP && !clean.startsWith("https://")) {
            return Result.failure(
                IllegalArgumentException("Release builds require an HTTPS backend URL.")
            )
        }
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            return Result.failure(
                IllegalArgumentException("Backend URL must start with http:// (debug only) or https://.")
            )
        }
        _backendBaseUrl.value = clean
        prefs.edit().putString(KEY_BACKEND_URL, clean).apply()
        return Result.success(clean)
    }

    fun resetBackendBaseUrl() {
        val def = sanitizeBackendUrl(BuildConfig.DEFAULT_API_BASE_URL)
        _backendBaseUrl.value = def
        prefs.edit().remove(KEY_BACKEND_URL).apply()
    }

    private fun sanitizeBackendUrl(raw: String): String {
        return raw.trim().trimEnd('/')
    }

    companion object {
        private const val KEY_THEME_SURFACE = "theme_surface"
        private const val KEY_BACKEND_URL = "backend_base_url"
    }
}
