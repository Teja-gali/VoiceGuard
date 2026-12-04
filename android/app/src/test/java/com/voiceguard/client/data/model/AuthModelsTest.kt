package com.voiceguard.client.data.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class AuthModelsTest {

    @Test
    fun `resolveDisplayUsername follows strict 4-tier priority and never leaks email`() {
        assertEquals(
            "Preferred Name",
            resolveDisplayUsername(
                profileFullName = "Preferred Name",
                metadataFullName = "Meta Name",
                googleName = "Google Name",
                email = "user@example.com",
            ),
        )

        assertEquals(
            "Meta Name",
            resolveDisplayUsername(
                profileFullName = "   ",
                metadataFullName = "Meta Name",
                googleName = "Google Name",
                email = "user@example.com",
            ),
        )

        assertEquals(
            "Google Name",
            resolveDisplayUsername(
                profileFullName = null,
                metadataFullName = "",
                googleName = "Google Name",
                email = "user@example.com",
            ),
        )

        val fallback = resolveDisplayUsername(
            profileFullName = null,
            metadataFullName = null,
            googleName = null,
            email = "galiv.research@university.edu",
        )
        assertEquals("galiv.research", fallback)
        assertFalse(fallback.contains("@"))

        assertEquals(
            "User",
            resolveDisplayUsername(
                profileFullName = null,
                metadataFullName = null,
                googleName = null,
                email = null,
            ),
        )
    }
}
