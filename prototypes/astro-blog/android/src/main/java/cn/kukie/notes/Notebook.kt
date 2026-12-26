package cn.kukie.notes

import android.app.Application
import android.util.AtomicFile
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.commonmark.node.AbstractVisitor
import org.commonmark.node.Image
import org.commonmark.node.Node
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

val SITE = BuildConfig.SITE_URL.trimEnd('/')
const val MEMOS = "https://memo.kukie.cn"
private const val INDEX = "api/posts.json"

data class Post(
    val path: String, val title: String, val date: String, val categories: List<String>,
    val tags: List<String>, val description: String, val featured: Boolean, val cover: String,
    val minutes: Int, val words: Int, val detail: String, val revision: String,
) {
    val category get() = categories.firstOrNull() ?: "随记"
    fun matches(query: String) = query.isBlank() ||
        (listOf(title, description) + tags + categories).any { it.contains(query.trim(), ignoreCase = true) }
}

data class CommentSettings(val endpoint: String, val requireConsent: Boolean)
data class Catalog(val posts: List<Post>, val about: String, val comments: CommentSettings?)
data class Article(val body: String, val outdated: Boolean = false)
data class MemoFile(val label: String, val url: String)
data class Memo(
    val name: String, val time: String, val blocks: List<Node>, val images: List<String>,
    val files: List<MemoFile>, val references: List<String>,
) {
    val path = "/memos/?id=${name.substringAfter('/')}"
    val preview = blocks.joinToString("\n") { it.plain().trim() }.trim()
}
data class Timeline(val memos: List<Memo>, val next: String)

private fun JSONArray.strings() = List(length()) { getString(it) }
internal fun JSONArray.objects() = List(length()) { getJSONObject(it) }

internal fun parseCatalog(data: String): Catalog {
    val root = JSONObject(data)
    require(root.getInt("version") == 1)
    val posts = root.getJSONArray("posts").objects().map { item ->
        with(item) {
            Post(
                getString("path"), getString("title"), getString("date"),
                getJSONArray("categories").strings(), getJSONArray("tags").strings(),
                getString("description"), getBoolean("featured"), getString("cover"),
                getInt("minutes"), getInt("words"), getString("detail"), getString("revision"),
            ).also {
                require(it.path.startsWith("/posts/") && it.path.endsWith('/'))
                require(it.detail == "/api${it.path.dropLast(1)}.json")
                require(it.revision.matches(Regex("[0-9a-f]{64}")))
            }
        }
    }
    require(posts.distinctBy { it.path }.size == posts.size)
    val comments = root.optJSONObject("comments")?.let {
        CommentSettings(it.getString("endpoint"), it.getBoolean("requireConsent"))
    }
    return Catalog(posts, root.getString("about"), comments)
}

private fun String.digest() = MessageDigest.getInstance("SHA-256").digest(toByteArray(Charsets.UTF_8))
    .joinToString("") { "%02x".format(it) }

internal fun Post.parseArticle(data: String): Article {
    val json = JSONObject(data)
    require(json.getString("path") == path)
    val body = json.getString("body")
    return Article(body, body.digest() != revision)
}

internal val displayTime = DateTimeFormatter.ofPattern("yyyy.MM.dd  HH:mm").withZone(ZoneId.systemDefault())
private val memoName = Regex("memos/[a-zA-Z0-9_-]+")

private fun parseMemo(item: JSONObject): Memo {
    val name = item.getString("name")
    val blocks = parseBlocks(item.optString("content"))
    val origin = MEMOS.toHttpUrl()
    val attachments = item.optJSONArray("attachments")?.objects().orEmpty()
    val resources = attachments.associate { attachment ->
        val resource = attachment.getString("name")
        val url = attachment.optString("externalLink").ifBlank {
            "$MEMOS/file/$resource".toHttpUrl().newBuilder().addPathSegment(attachment.getString("filename")).build().toString()
        }
        resource to origin.resolve(url)?.toString()
    }
    val images = linkedSetOf<String>()
    val files = mutableListOf<MemoFile>()
    val inline = mutableListOf<Image>()
    val collect = object : AbstractVisitor() {
        override fun visit(image: Image) { inline += image }
    }
    blocks.forEach { it.accept(collect) }
    for (image in inline) {
        origin.resolve(image.destination)?.let { url ->
            // Inline Memos URLs may omit the filename or predate an external storage URL.
            val resource = url.pathSegments.drop(1).take(2).joinToString("/")
            val resolved = if (url.toString().startsWith("$MEMOS/file/attachments/")) resources[resource] else null
            images += resolved ?: url.toString()
        }
        image.unlink()
    }
    for (attachment in attachments) {
        val url = resources[attachment.getString("name")] ?: continue
        if (attachment.optString("type").startsWith("image/")) images += url
        else if (url !in images) files += MemoFile(attachment.getString("filename"), url)
    }
    val references = item.optJSONArray("relations")?.objects().orEmpty().filter {
        it.optString("type") == "REFERENCE" && it.optJSONObject("memo")?.optString("name", name) in listOf(null, name)
    }.mapNotNull { it.optJSONObject("relatedMemo")?.optString("name") }
        .filter { it != name && it.matches(memoName) }.distinct()
    return Memo(name, displayTime.format(Instant.parse(item.getString("createTime"))),
        blocks.filterNot { it is org.commonmark.node.Paragraph && it.firstChild == null }, images.toList(), files, references)
}

internal fun parseTimeline(data: String): Timeline {
    val json = JSONObject(data)
    val memos = json.getJSONArray("memos").objects().filter {
        it.optString("creator") == "users/kukie" && it.optString("visibility") == "PUBLIC" &&
            it.optString("state") == "NORMAL" && it.optString("parent").isEmpty() &&
            it.optString("name").matches(memoName)
    }.map(::parseMemo)
    val next = json.opt("nextPageToken") as? String
    return Timeline(memos.distinctBy { it.name }, next.orEmpty().trim())
}

internal fun Timeline.append(page: Timeline, usedTokens: Set<String>): Timeline {
    val items = (memos + page.memos).distinctBy { it.name }
    val cursor = page.next.takeUnless { it == next || it in usedTokens }.orEmpty()
    return Timeline(items, cursor)
}

private class HttpFailure(val status: Int) : IOException()

private class Repository(private val app: Application) {
    val client = OkHttpClient()
    private val indexFile = AtomicFile(File(app.filesDir, "posts.json"))

    private fun fetch(url: String): String {
        val request = Request.Builder().url(url).header("Accept", "application/json").build()
        return client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw HttpFailure(response.code)
            checkNotNull(response.body).string()
        }
    }

    private fun AtomicFile.save(data: String) {
        val stream = startWrite()
        try {
            stream.write(data.toByteArray())
            finishWrite(stream)
        } catch (error: Exception) {
            failWrite(stream)
            throw error
        }
    }

    private fun asset(path: String) = app.assets.open(path).bufferedReader().use { it.readText() }

    private val bundledSettings by lazy { parseCatalog(asset(INDEX)).comments }

    private fun readCatalog(data: String): Catalog {
        val catalog = parseCatalog(data)
        return if (catalog.comments == null) catalog.copy(comments = bundledSettings) else catalog
    }

    fun localCatalog() = runCatching { readCatalog(indexFile.readFully().decodeToString()) }
        .getOrElse { parseCatalog(asset(INDEX)) }

    fun refresh(): Catalog {
        val data = fetch("$SITE/$INDEX")
        return readCatalog(data).also { indexFile.save(data) }
    }

    fun status() = parseStatus(fetch("$SITE/api/status"))

    fun article(post: Post, forceRefresh: Boolean = false): Article {
        val file = AtomicFile(File(app.filesDir, "post-${post.path.digest()}.json"))
        fun download(): Article {
            val data = fetch(SITE + post.detail)
            val article = post.parseArticle(data)
            // The list and body can briefly come from different CDN deployments.
            check(!article.outdated)
            synchronized(this) { file.save(data) }
            return article
        }
        if (forceRefresh) return download()
        val cached = runCatching {
            val data = synchronized(this) { file.readFully() }
            post.parseArticle(data.decodeToString())
        }.getOrNull()
        if (cached != null && !cached.outdated) return cached
        val bundled = runCatching { post.parseArticle(asset(post.detail.drop(1))) }.getOrNull()
        if (bundled != null && !bundled.outdated) return bundled
        return try {
            download()
        } catch (error: Exception) {
            cached ?: bundled ?: throw error
        }
    }

    fun timeline(token: String, name: String? = null): Timeline {
        var filter = "creator == \"users/kukie\" && visibility == \"PUBLIC\" && parent == null"
        if (name != null) {
            require(name.matches(memoName))
            filter += " && name in [\"$name\"]"
        }
        val url = "$MEMOS/api/memos".toHttpUrl().newBuilder()
            .addQueryParameter("filter", filter)
            .addQueryParameter("state", "NORMAL")
            .addQueryParameter("orderBy", "create_time desc")
            .addQueryParameter("pageSize", if (name == null) "12" else "1")
        if (token.isNotEmpty()) url.addQueryParameter("pageToken", token)
        return parseTimeline(fetch(url.build().toString()))
    }
}

enum class ThemeMode(val label: String) { System("跟随系统"), Light("浅色"), Dark("深色") }

class Notebook(app: Application, savedState: SavedStateHandle) : AndroidViewModel(app) {
    private val repo = Repository(app)
    internal val feedback = FeedbackService(repo.client)
    internal val updates = AppUpdates(app, repo.client, viewModelScope, savedState)
    private val usedMemoTokens = mutableSetOf<String>()
    private val prefs = app.getSharedPreferences("notebook", 0)
    var catalog by mutableStateOf<Catalog?>(null)
        private set
    var refreshing by mutableStateOf(false)
        private set
    var refreshError by mutableStateOf<String?>(null)
        private set
    var timeline by mutableStateOf<Timeline?>(null)
        private set
    var loadingMemos by mutableStateOf(false)
        private set
    var refreshingMemos by mutableStateOf(false)
        private set
    var failedMemoPage by mutableStateOf<Boolean?>(null)
        private set
    var bookmarks by mutableStateOf(prefs.getStringSet("bookmarks", emptySet()).orEmpty())
        private set
    var theme by mutableStateOf(ThemeMode.valueOf(prefs.getString("theme", "System")!!))
        private set
    var fontSize by mutableIntStateOf(prefs.getInt("font", 15).coerceIn(13, 24))
        private set
    var useWenKai by mutableStateOf(prefs.getBoolean("wenKai", false))
        private set

    init { refresh() }

    fun refresh() {
        if (refreshing) return
        refreshing = true
        refreshError = null
        viewModelScope.launch {
            try {
                if (catalog == null) catalog = withContext(Dispatchers.IO) { repo.localCatalog() }
                catalog = withContext(Dispatchers.IO) { repo.refresh() }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                val reason = when (error) {
                    is HttpFailure -> if (error.status == 404) "找不到线上文章列表（404）" else "文章服务暂时不可用（${error.status}）"
                    is JSONException, is IllegalArgumentException -> "文章列表格式异常"
                    else -> "文章同步失败"
                }
                refreshError = "$reason，正在显示本地文章。稍后可下拉重试。"
            } finally {
                refreshing = false
            }
        }
    }

    suspend fun article(post: Post, forceRefresh: Boolean = false) = withContext(Dispatchers.IO) {
        repo.article(post, forceRefresh)
    }

    internal suspend fun status() = withContext(Dispatchers.IO) { repo.status() }

    fun discussion(endpoint: String) = Twikoo(endpoint, repo.client)

    suspend fun memo(name: String) = withContext(Dispatchers.IO) {
        repo.timeline("", name).memos.firstOrNull { it.name == name }
    }

    fun loadMemos(more: Boolean = false, refresh: Boolean = false) {
        if (loadingMemos) return
        val previous = timeline.takeIf { more }
        val token = previous?.next.orEmpty()
        if (more && token.isEmpty()) return
        loadingMemos = true
        refreshingMemos = refresh
        failedMemoPage = null
        viewModelScope.launch {
            try {
                timeline = withContext(Dispatchers.IO) {
                    val page = repo.timeline(token)
                    previous?.append(page, usedMemoTokens) ?: page
                }
                if (more) usedMemoTokens.add(token) else usedMemoTokens.clear()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failedMemoPage = more
            } finally {
                loadingMemos = false
                refreshingMemos = false
            }
        }
    }

    fun toggle(post: Post) {
        bookmarks = if (post.path in bookmarks) bookmarks - post.path else bookmarks + post.path
        prefs.edit { putStringSet("bookmarks", bookmarks) }
    }

    fun changeTheme(mode: ThemeMode) {
        theme = mode
        prefs.edit { putString("theme", mode.name) }
    }

    fun resize(size: Int) {
        fontSize = size.coerceIn(13, 24)
        prefs.edit { putInt("font", fontSize) }
    }

    fun changeTypeface(enabled: Boolean) {
        useWenKai = enabled
        prefs.edit { putBoolean("wenKai", enabled) }
    }

    fun position(post: Post) = prefs.getInt("position:${post.path}", 0)

    fun savePosition(post: Post, index: Int) {
        prefs.edit { putInt("position:${post.path}", index) }
    }
}
