package cn.kukie.notes

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.pm.PackageInfoCompat
import java.io.File
import java.io.IOException
import java.io.Serializable
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray

private const val REPOSITORY = "qiuyuxc/hugo"
private const val RELEASES = "https://api.github.com/repos/$REPOSITORY/releases?per_page=30"
private val apkName = Regex("""Kukie-Notes-(\d+\.\d+\.\d+)\.apk""")
private val digestFormat = Regex("sha256:[a-f0-9]{64}")

internal data class Release(val version: String, val notes: String, val url: String, val size: Long,
                            val digest: String) : Serializable {
    val fileName get() = "Kukie-Notes-$version.apk"
}

private fun compareVersions(left: String, right: String): Int {
    val a = left.split('.')
    val b = right.split('.')
    for (i in a.indices) {
        val order = a[i].toInt().compareTo(b[i].toInt())
        if (order != 0) return order
    }
    return 0
}

// This repository also hosts the blog. Only stable releases with the Android asset are eligible.
internal fun findUpdate(json: String, current: String): Release? {
    val releases = JSONArray(json).objects().filterNot { it.optBoolean("draft") || it.optBoolean("prerelease") }
    var latest: Release? = null
    for (release in releases) {
        for (asset in release.getJSONArray("assets").objects()) {
            val name = asset.getString("name")
            val version = apkName.matchEntire(name)?.groupValues?.get(1) ?: continue
            if (compareVersions(version, latest?.version ?: current) <= 0) continue
            val url = asset.getString("browser_download_url")
            val digest = asset.getString("digest")
            val size = asset.getLong("size")
            require(url.startsWith("https://github.com/$REPOSITORY/releases/download/") && url.endsWith("/$name"))
            require(size > 0 && digest.matches(digestFormat))
            latest = Release(version, (release.opt("body") as? String).orEmpty().trim().take(4000), url, size, digest)
        }
    }
    return latest
}

internal class ReleaseStore(private val directory: File, client: OkHttpClient) {
    private val http = client.newBuilder().followSslRedirects(false).readTimeout(30, TimeUnit.SECONDS).build()
    val apk get() = File(directory, "Kukie-Notes.apk")

    fun checkForUpdate(): Release? {
        val request = Request.Builder().url(RELEASES).header("Accept", "application/vnd.github+json").build()
        return http.newCall(request).execute().use { response ->
            check(response.isSuccessful)
            findUpdate(checkNotNull(response.body).string(), BuildConfig.VERSION_NAME)
        }
    }

    private fun matches(file: File, release: Release): Boolean {
        if (!file.isFile || file.length() != release.size) return false
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().buffered().use { source ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = source.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("", prefix = "sha256:") { "%02x".format(it) } == release.digest
    }

    suspend fun prepare(release: Release, progress: (Long) -> Unit, verify: (File) -> Unit) {
        if (matches(apk, release)) {
            progress(release.size)
            verify(apk)
            return
        }
        check(directory.isDirectory || directory.mkdirs())
        val partial = File(directory, "download.part.apk")
        try {
            val request = Request.Builder().url(release.url).build()
            http.newCall(request).execute().use { response ->
                check(response.isSuccessful)
                val input = checkNotNull(response.body).byteStream()
                partial.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var received = 0L
                    var lastProgress = 0L
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val count = input.read(buffer)
                        if (count < 0) break
                        received += count
                        if (received > release.size) throw InvalidApk()
                        output.write(buffer, 0, count)
                        val now = System.nanoTime()
                        if (now - lastProgress > 100_000_000L || received == release.size) {
                            progress(received)
                            lastProgress = now
                        }
                    }
                }
            }
            if (!matches(partial, release)) throw InvalidApk()
            verify(partial)
            check(partial.renameTo(apk))
        } finally {
            partial.delete()
        }
    }
}

internal class InvalidApk : IOException()

@Suppress("DEPRECATION")
internal fun Context.verifyUpdate(file: File, release: Release) {
    val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    val installed = packageManager.getPackageInfo(packageName, flags)
    val update = packageManager.getPackageArchiveInfo(file.path, flags) ?: throw InvalidApk()
    fun PackageInfo.signers() = if (Build.VERSION.SDK_INT >= 28) signingInfo?.apkContentsSigners.orEmpty().toSet()
        else signatures.orEmpty().toSet()
    val trusted = installed.signers()
    if (update.packageName != packageName || update.versionName != release.version ||
        PackageInfoCompat.getLongVersionCode(update) <= PackageInfoCompat.getLongVersionCode(installed) ||
        trusted.isEmpty() || update.signers() != trusted) throw InvalidApk()
}
