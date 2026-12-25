package cn.kukie.notes

import java.security.MessageDigest
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class UpdateTest {
    @get:Rule val temporary = TemporaryFolder()
    private val content = ByteArray(200_000) { it.toByte() }
    private val digest = MessageDigest.getInstance("SHA-256").digest(content).joinToString("") { "%02x".format(it) }
    private fun release(version: String, preview: Boolean = false) = """{
        "prerelease": $preview, "body":"更新说明", "assets":[{
        "name":"Kukie-Notes-$version.apk", "size":${content.size}, "digest":"sha256:$digest",
        "browser_download_url":"https://github.com/qiuyuxc/hugo/releases/download/v$version/Kukie-Notes-$version.apk"}]}
    """

    @Test fun onlyHigherStableAndroidReleasesAreOfferedInNumericOrder() {
        val response = """[${release("0.9.0")},${release("1.0.0", true)},${release("0.10.0")},
            {"draft":true}, {"assets":[{"name":"notes.zip"}]}]"""
        assertEquals("0.10.0", findUpdate(response, "0.8.0")?.version)
        assertNull(findUpdate(response, "0.10.0"))
        assertNull(findUpdate("[]", "0.4.0"))
        assertThrows(IllegalArgumentException::class.java) { findUpdate(response.replace("github.com", "example.org"), "0.4.0") }
    }

    @Test fun partialCorruptOrUntrustedFilesNeverReplaceTheLastVerifiedPackage() = runBlocking {
        var payload = content
        var calls = 0
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            calls++
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
                .code(200).message("OK").body(payload.toResponseBody()).build()
        }.build()
        val store = ReleaseStore(temporary.root, client)
        val update = findUpdate("[${release("1.0.0")} ]", "0.4.0")!!
        store.apk.writeText("previous")
        for (bad in listOf(content.take(10).toByteArray(), ByteArray(content.size), content + 1)) {
            payload = bad
            val result = runCatching { store.prepare(update, {}) { fail("Should reject before signing check") } }
            assertTrue(result.exceptionOrNull() is InvalidApk)
            assertEquals("previous", store.apk.readText())
        }
        payload = content
        val rejected = runCatching { store.prepare(update, {}) { throw InvalidApk() } }
        assertTrue(rejected.exceptionOrNull() is InvalidApk)
        assertEquals("previous", store.apk.readText())
        val progress = mutableListOf<Long>()
        store.prepare(update, { progress += it }) { assertArrayEquals(content, it.readBytes()) }
        assertEquals(update.size, progress.last())
        assertArrayEquals(content, store.apk.readBytes())
        val downloaded = calls
        store.prepare(update, {}) { assertEquals(store.apk, it) }
        assertEquals(downloaded, calls)
        assertEquals(listOf(store.apk), temporary.root.listFiles()!!.toList())
    }

    @Test fun permissionIsCheckedAgainOnReturnWithoutReopeningSettings() {
        assertEquals(InstallAction.Install, installAction(allowed = true, returned = false))
        assertEquals(InstallAction.OpenSettings, installAction(allowed = false, returned = false))
        assertEquals(InstallAction.Install, installAction(allowed = true, returned = true))
        assertEquals(InstallAction.Manual, installAction(allowed = false, returned = true))
    }
}
