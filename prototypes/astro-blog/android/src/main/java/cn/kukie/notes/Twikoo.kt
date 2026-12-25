package cn.kukie.notes

import java.io.IOException
import java.time.Instant
import java.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.commonmark.renderer.html.HtmlRenderer
import org.json.JSONObject

data class Comment(
    val id: String, val root: String, val author: String, val html: String, val time: String,
    val replyingTo: String, val master: Boolean, val pinned: Boolean, val avatar: String?,
    val website: String?, val details: String,
)
data class CommentPage(val items: List<Comment>, val before: Long?, val count: Int)
data class CommentOptions(
    val limit: Int = 500, val showImages: Boolean = true, val showEmoji: Boolean = true,
    val masterTag: String = "博主", val avatarHost: String = "weavatar.com", val placeholder: String = "",
)
data class Draft(
    val nick: String, val mail: String, val text: String, val reply: Comment?,
    val website: String = "", val images: List<String> = emptyList(),
) {
    val markdown get() = (listOf(text) + images.map { "![图片](<$it>)" }).filter { it.isNotBlank() }.joinToString("\n\n")
}
data class Verification(val ticket: String, val widget: JSONObject)
class CommentError(message: String) : IOException(message)
internal const val MAX_PHOTO_BYTES = 10 * 1024 * 1024
internal data class CommentPhoto(val bytes: ByteArray, val gif: Boolean = false)

private val renderer = HtmlRenderer.builder().escapeHtml(true).sanitizeUrls(true).build()
internal fun renderComment(markdown: String): String = renderer.render(parser.parse(markdown))

private fun JSONObject.text(key: String) = if (isNull(key)) "" else optString(key).trim()

internal fun commentWebsite(input: String): String? {
    val text = input.trim()
    if (text.isEmpty()) return ""
    val url = if ("://" in text) text else "https://$text"
    return url.toHttpUrlOrNull()?.takeIf { it.username.isEmpty() && it.password.isEmpty() }?.toString()
}

private fun JSONObject.toComment(options: CommentOptions, root: String = getString("id")): Comment {
    val author = text("nick").ifBlank { "访客" }
    val avatar = text("avatar").toHttpUrlOrNull()?.takeIf { it.isHttps }
    val hash = text("mailMd5")
    val fallback = if (hash.isBlank()) null else "https://${options.avatarHost}/avatar/".toHttpUrlOrNull()
        ?.newBuilder()?.addPathSegment(hash)?.addQueryParameter("d", "initials")?.addQueryParameter("name", author)?.build()
    val extras = listOf("ipRegion", "os", "browser").map { text(it) }.filter { it.isNotEmpty() }
    return Comment(
        getString("id"), root, author, getString("comment"), displayTime.format(Instant.ofEpochMilli(getLong("created"))),
        text("ruser"), optBoolean("master"), optBoolean("top"), (avatar ?: fallback)?.toString(),
        commentWebsite(text("link"))?.takeIf { it.isNotEmpty() }, extras.joinToString("  ·  "),
    )
}

internal fun parseComments(result: JSONObject, options: CommentOptions = CommentOptions()): CommentPage {
    val threads = result.getJSONArray("data").objects()
    val comments = threads.flatMap { thread ->
        val parent = thread.toComment(options)
        val replies = thread.optJSONArray("replies")?.objects().orEmpty().map { it.toComment(options, parent.id) }
        listOf(parent) + replies
    }
    val before = if (result.optBoolean("more")) {
        threads.filterNot { it.optBoolean("top") }.minOfOrNull { it.getLong("created") }
    } else null
    return CommentPage(comments, before, result.optInt("count", threads.size))
}

class Twikoo(private val endpoint: String, client: OkHttpClient) {
    private val http = client.newBuilder().retryOnConnectionFailure(false).followRedirects(false).build()
    private var visitor: String? = null
    private var config: JSONObject? = null

    private suspend fun call(event: String, data: JSONObject = JSONObject()) = withContext(Dispatchers.IO) {
        data.put("event", event).put("envId", endpoint).put("accessToken", visitor ?: JSONObject.NULL)
        val request = Request.Builder().url(endpoint)
            .post(data.toString().toRequestBody("application/json; charset=utf-8".toMediaType())).build()
        http.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw CommentError("评论服务暂时不可用（${response.code}）")
            val json = JSONObject(checkNotNull(response.body).string())
            if (!json.isNull("accessToken")) visitor = json.getString("accessToken")
            val result = json.optJSONObject("result") ?: json
            if (result.optInt("code") != 0 || result.text("message").isNotEmpty() && !result.has("id")) {
                throw CommentError(result.text("message").ifBlank { result.text("err").ifBlank { "评论请求失败" } })
            }
            result
        }
    }

    private suspend fun configuration(): JSONObject = config ?: call("GET_CONFIG").getJSONObject("config").also { config = it }

    suspend fun options(): CommentOptions {
        val settings = configuration()
        return CommentOptions(
            limit = settings.optInt("LIMIT_LENGTH", 500),
            showImages = settings.text("IMAGE_CDN").isNotBlank() && settings.text("IMAGE_CDN") != "none",
            showEmoji = settings.optBoolean("SHOW_EMOTION"),
            masterTag = settings.text("MASTER_TAG").ifBlank { "博主" },
            avatarHost = settings.text("GRAVATAR_CDN").ifBlank { "weavatar.com" },
            placeholder = settings.text("COMMENT_PLACEHOLDER").replace("<br>", "\n"),
        )
    }

    suspend fun list(path: String, before: Long?, options: CommentOptions = CommentOptions()): CommentPage {
        val query = JSONObject().put("url", path).put("sort", "newest").put("keyword", "").put("before", before)
        return parseComments(call("COMMENT_GET", query), options)
    }

    internal suspend fun upload(photo: CommentPhoto): String = withContext(Dispatchers.IO) {
        if (photo.bytes.isEmpty()) throw CommentError("无法读取图片，请重新选择。")
        if (photo.bytes.size > MAX_PHOTO_BYTES) throw CommentError("单张图片不能超过 10 MB。")
        val format = if (photo.gif) "gif" else "webp"
        val encoded = Base64.getEncoder().encodeToString(photo.bytes)
        val payload = JSONObject().put("fileName", "image.$format").put("photo", "data:image/$format;base64,$encoded")
        val result = call("UPLOAD_IMAGE", payload)
        val url = result.optJSONObject("data")?.text("url")?.toHttpUrlOrNull()
        if (url == null || !url.isHttps) throw CommentError("图片上传失败，请重试。")
        url.toString()
    }

    suspend fun verification(): Verification? {
        val config = configuration()
        val provider = config.optString("CAPTCHA_PROVIDER")
        if (provider.isBlank() || provider.equals("none", true)) return null
        if (provider != "Aliyun") throw CommentError("当前验证方式需要在博客完成，请打开网页评论区。")
        val challenge = call("ALIYUN_CAPTCHA_CHALLENGE")
        val widget = JSONObject()
            .put("region", config.optString("ALIYUN_CAPTCHA_REGION", "cn"))
            .put("prefix", config.getString("ALIYUN_CAPTCHA_PREFIX"))
            .put("scene", config.getString("ALIYUN_CAPTCHA_SCENE_ID"))
            .put("encrypted", challenge.optString("encryptedSceneId"))
        return Verification(challenge.getString("ticket"), widget)
    }

    suspend fun submit(path: String, title: String, draft: Draft, challenge: Verification?, proof: String?) {
        val markdown = draft.markdown
        val data = JSONObject().put("url", path).put("href", SITE + path).put("title", title)
            .put("nick", draft.nick).put("mail", draft.mail).put("link", draft.website).put("ua", "Kukie Notes (Android)")
            .put("markdown", markdown).put("comment", renderComment(markdown))
            .put("pid", draft.reply?.id.orEmpty()).put("rid", draft.reply?.root.orEmpty())
        if (challenge != null) {
            require(!proof.isNullOrBlank())
            data.put("aliyunCaptchaTicket", challenge.ticket).put("aliyunCaptchaVerifyParam", proof)
        }
        if (call("COMMENT_SUBMIT", data).optString("id").isBlank()) throw CommentError("评论提交失败，请重试。")
    }
}
