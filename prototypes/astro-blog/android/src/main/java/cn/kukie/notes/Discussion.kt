package cn.kukie.notes

import android.content.Context
import android.os.Bundle
import android.util.Patterns
import android.widget.Toast
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

internal class CommentForm {
    var nick by mutableStateOf("")
    var mail by mutableStateOf("")
    val validMail get() = Patterns.EMAIL_ADDRESS.matcher(mail.trim()).matches()
    var website by mutableStateOf("")
    var message by mutableStateOf(TextFieldValue())
    var replyId by mutableStateOf<String?>(null)
    val photos = mutableStateListOf<String>()
    val uploaded = mutableMapOf<String, String>()

    fun removePhoto(source: String) {
        photos.remove(source)
        uploaded.remove(source)
    }

    fun clearMessage() {
        message = TextFieldValue()
        replyId = null
        photos.clear()
        uploaded.clear()
    }

    companion object {
        val saver = Saver<CommentForm, Bundle>(save = { form ->
            Bundle().apply {
                putString("nick", form.nick)
                putString("mail", form.mail)
                putString("website", form.website)
                putString("message", form.message.text)
                putString("reply", form.replyId)
                putStringArray("photos", form.photos.toTypedArray())
                putStringArray("uploaded", form.photos.map { form.uploaded[it] }.toTypedArray())
            }
        }, restore = { saved ->
            CommentForm().apply {
                nick = saved.getString("nick").orEmpty()
                mail = saved.getString("mail").orEmpty()
                website = saved.getString("website").orEmpty()
                val text = saved.getString("message").orEmpty()
                message = TextFieldValue(text, TextRange(text.length))
                replyId = saved.getString("reply")
                val urls = saved.getStringArray("uploaded")
                saved.getStringArray("photos")?.forEachIndexed { index, source ->
                    photos.add(source)
                    urls?.getOrNull(index)?.let { uploaded[source] = it }
                }
            }
        })
    }
}

// Keep in-flight work and the draft alive when the list scrolls the editor out of view.
@Composable
internal fun rememberDiscussion(book: Notebook, path: String, title: String): Discussion? {
    val settings = book.catalog?.comments ?: return null
    if (settings.endpoint.isBlank()) return null
    val scope = rememberCoroutineScope()
    val form = rememberSaveable(path, settings, saver = CommentForm.saver) { CommentForm() }
    val discussion = remember(path, settings) {
        Discussion(path, title, settings, book.discussion(settings.endpoint), form, scope)
    }
    discussion.challenge?.let { request -> key(request) { Captcha(request) } }
    return discussion
}

internal class CaptchaRequest(private val service: Twikoo, initial: Verification) {
    val answer = CompletableDeferred<String?>()
    var verification = initial
        private set

    suspend fun reload() {
        verification = checkNotNull(service.verification())
    }
}

internal class Discussion(
    val path: String,
    private val title: String,
    val settings: CommentSettings,
    private val service: Twikoo,
    val form: CommentForm,
    private val scope: CoroutineScope,
) {
    var options by mutableStateOf(CommentOptions())
        private set
    var page by mutableStateOf<CommentPage?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var loadError by mutableStateOf<String?>(null)
        private set
    private var lastCursor: Long? = null
    var status by mutableStateOf<String?>(null)
        private set
    var sendError by mutableStateOf<String?>(null)
        private set
    var challenge by mutableStateOf<CaptchaRequest?>(null)
        private set
    val reply get() = page?.items?.firstOrNull { it.id == form.replyId }

    fun load(cursor: Long? = null) {
        if (loading || status != null) return
        loading = true
        lastCursor = cursor
        loadError = null
        scope.launch {
            try {
                options = service.options()
                val next = service.list(path, cursor, options)
                val items = if (cursor == null) next.items else (page?.items.orEmpty() + next.items).distinctBy { it.id }
                page = next.copy(items = items, before = next.before?.takeUnless { it == cursor })
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (e: Exception) {
                loadError = (e as? CommentError)?.message ?: "评论加载失败，请检查网络后重试。"
            } finally {
                loading = false
            }
        }
    }

    fun retry() = load(lastCursor)

    fun send(context: Context, website: String) {
        if (loading || status != null) return
        val target = reply
        if (form.replyId != null && target == null) return
        status = "准备发送…"
        sendError = null
        scope.launch {
            try {
                if (form.photos.isNotEmpty() && !service.options().showImages) throw CommentError("博客暂未开放图片上传。")
                val images = form.photos.mapIndexed { index, source ->
                    status = "正在上传图片 ${index + 1} / ${form.photos.size}"
                    form.uploaded.getOrPut(source) { service.upload(prepareCommentPhoto(context, source)) }
                }
                val draft = Draft(form.nick.trim(), form.mail.trim(), form.message.text, target, website, images)
                status = "正在验证…"
                val request = service.verification()?.let { CaptchaRequest(service, it) }
                val proof = if (request == null) null else {
                    challenge = request
                    val value = request.answer.await() ?: return@launch
                    if (value.isBlank()) throw CommentError("验证未完成，请重试。")
                    value
                }
                challenge = null
                status = "正在发送…"
                service.submit(path, title, draft, request?.verification, proof)
                form.clearMessage()
                Toast.makeText(context, "评论已提交", Toast.LENGTH_SHORT).show()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (e: Exception) {
                sendError = (e as? CommentError)?.message ?: when {
                    status == "正在发送…" -> "未能确认提交结果，请刷新评论后再试。"
                    status == "正在验证…" -> "验证服务连接失败，请重试。"
                    else -> "图片上传失败，请检查网络或重新选择图片。"
                }
                return@launch
            } finally {
                challenge = null
                status = null
            }
            load()
        }
    }
}
