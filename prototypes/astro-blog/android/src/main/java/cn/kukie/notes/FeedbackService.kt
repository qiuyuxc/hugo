package cn.kukie.notes

import java.io.IOException
import java.io.Serializable
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

internal val feedbackTypes = linkedMapOf("article" to "文章勘误", "bug" to "网站故障", "suggestion" to "建议", "other" to "其他")
internal val receiptFormat = Regex("FB-[0-9A-F]{12}")
private val contactEmail = Regex("""[^\s@]+@[^\s@]+""")
private val endpoint = "$SITE/api/feedback"

private fun blogPage(input: String): Boolean {
    if (input.isEmpty()) return true
    val url = if (input.startsWith('/') && !input.startsWith("//")) SITE.toHttpUrl().resolve(input)
        else input.toHttpUrlOrNull()
    return url != null && url.username.isEmpty() && url.password.isEmpty() && url.toString().startsWith("$SITE/")
}

internal data class FeedbackDraft(
    val page: String = "",
    val type: String = if (page.isNotEmpty()) "article" else "",
    val message: String = "",
    val contact: String = "",
    val notifyByEmail: Boolean = false,
) : Serializable {
    fun error(): String? = when {
        type !in feedbackTypes -> "请选择反馈类型。"
        message.isBlank() -> "请填写问题描述。"
        message.length > 2000 -> "问题描述最多 2000 字。"
        page.length > 500 || !blogPage(page.trim()) -> "请填写博客内的页面地址。"
        contact.length > 120 -> "联系方式最多 120 字。"
        notifyByEmail && !contactEmail.matches(contact.trim()) -> "接收进度提醒需要填写邮箱地址。"
        else -> null
    }
}

internal class FeedbackError(message: String) : IOException(message)
internal data class FeedbackEvent(val title: String, val date: String, val reply: String)
internal data class FeedbackTicket(val status: String, val message: String, val events: List<FeedbackEvent>)

private fun JSONObject.statusLabel() = when (optString("status")) {
    "received" -> "已收到"
    "in_progress" -> "处理中"
    "resolved" -> "已解决"
    "closed" -> "已关闭"
    else -> "未知状态"
}

internal class FeedbackService(client: OkHttpClient) {
    private val http = client.newBuilder().retryOnConnectionFailure(false).followRedirects(false)
        .readTimeout(20, TimeUnit.SECONDS).callTimeout(22, TimeUnit.SECONDS).build()

    private suspend fun request(url: String, data: JSONObject? = null, key: String? = null) = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(url).header("Origin", SITE)
        if (key != null) request.header("Idempotency-Key", key)
        if (data != null) request.post(data.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
        http.newCall(request.build()).execute().use { response ->
            val result = JSONObject(checkNotNull(response.body).string())
            if (!response.isSuccessful || data != null && !result.optBoolean("ok")) {
                val fallback = if (response.code == 429) "操作过于频繁，请稍后再试。" else "反馈服务暂时不可用，请稍后重试。"
                throw FeedbackError(result.optString("error").ifBlank { fallback })
            }
            result
        }
    }

    suspend fun verification(lookup: Boolean): JSONObject? {
        val config = request(endpoint)
        val api = config.get("endpoint") as String
        if (api.isEmpty() && !lookup) return null
        val url = api.toHttpUrl()
        val script = config.optString("widgetURL").ifBlank { url.resolve("/assets/widget.js").toString() }.toHttpUrl()
        // The verification widget runs in a WebView with the blog's origin.
        for (resource in listOf(url, script)) {
            require(resource.isHttps && resource.host == "cap.kukie.cn" && resource.port == 443)
            require(resource.username.isEmpty() && resource.password.isEmpty())
        }
        require(script.encodedPath == "/assets/widget.js")
        return JSONObject().put("endpoint", url.toString()).put("widgetURL", script.toString())
    }

    suspend fun submit(draft: FeedbackDraft, key: String, token: String): String {
        draft.error()?.let { throw FeedbackError(it) }
        val data = JSONObject().put("type", draft.type).put("message", draft.message.trim())
            .put("page", draft.page.trim()).put("contact", draft.contact.trim())
            .put("notifyByEmail", draft.notifyByEmail).put("capToken", token)
        val number = request(endpoint, data, key).getJSONObject("receipt").getString("number")
        check(receiptFormat.matches(number))
        return number
    }

    suspend fun lookup(number: String, token: String): FeedbackTicket {
        require(receiptFormat.matches(number) && token.isNotBlank())
        val data = JSONObject().put("number", number).put("capToken", token)
        val ticket = request("$endpoint/lookup", data).getJSONObject("ticket")
        check(ticket.getString("number") == number)
        val events = ticket.getJSONArray("timeline").objects().mapNotNull { event ->
            val kind = event.optString("kind")
            val title = when (kind) {
                "received" -> "系统已收到"
                "status" -> "状态更新 · ${event.statusLabel()}"
                "reply" -> "博主回复"
                else -> return@mapNotNull null
            }
            val date = runCatching { displayTime.format(Instant.parse(event.getString("createdAt"))) }.getOrDefault("")
            FeedbackEvent(title, date, if (kind == "reply") event.optString("message") else "")
        }
        return FeedbackTicket(ticket.statusLabel(), ticket.optString("message"), events)
    }
}
