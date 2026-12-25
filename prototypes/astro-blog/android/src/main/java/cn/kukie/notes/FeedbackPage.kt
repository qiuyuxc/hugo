package cn.kukie.notes

import android.content.ClipData
import android.content.ClipboardManager
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.OpenInBrowser
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
internal fun FeedbackPage(service: FeedbackService, articlePath: String?, back: () -> Unit) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val links = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val initial = remember(articlePath) { FeedbackDraft(articlePath.orEmpty()) }
    var draft by rememberSaveable { mutableStateOf(initial) }
    var attemptKey by rememberSaveable { mutableStateOf<String?>(null) }
    var receipt by rememberSaveable { mutableStateOf<String?>(null) }
    var lookup by rememberSaveable { mutableStateOf(false) }
    var number by rememberSaveable { mutableStateOf("") }
    var ticket by remember { mutableStateOf<FeedbackTicket?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var verifying by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    val enabled = !verifying && !sending

    fun switchPage() {
        focus.clearFocus()
        lookup = !lookup
        error = null
        ticket = null
    }
    fun submit() {
        if (!enabled) return
        focus.clearFocus()
        error = if (lookup) {
            number = number.trim().uppercase()
            if (receiptFormat.matches(number)) null else "请检查反馈编号。"
        } else draft.error()
        if (error == null) verifying = true
    }
    if (verifying) {
        CaptchaDialog("feedback-cap.html", null, reload = { service.verification(lookup) }) { token ->
            if (!verifying) return@CaptchaDialog
            verifying = false
            if (token == null) return@CaptchaDialog
            sending = true
            scope.launch {
                try {
                    if (lookup) {
                        ticket = service.lookup(number, token)
                    } else {
                        // Reuse the submission key after timeouts, even with a new Cap proof.
                        val key = attemptKey ?: UUID.randomUUID().toString().also { attemptKey = it }
                        number = service.submit(draft, key, token)
                        receipt = number
                        draft = initial
                        attemptKey = null
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    error = (failure as? FeedbackError)?.message ?: if (lookup) "查询失败，请稍后重试。"
                        else "未能确认提交结果，内容已保留，请重试。"
                } finally {
                    sending = false
                }
            }
        }
    }
    BackHandler(sending || lookup) { if (enabled) switchPage() }
    Column(Modifier.fillMaxSize().imePadding()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically) {
            IconButton({ if (lookup) switchPage() else back() }, enabled = enabled) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, "返回")
            }
            Text(if (lookup) "反馈进度" else "问题反馈", Modifier.weight(1f), style = sectionStyle)
            if (!lookup && receipt == null) TextButton(::switchPage, enabled = enabled) { Text("查进度") }
            IconButton({
                val url = if (lookup) "$SITE/feedback/lookup/" else feedbackUrl(articlePath)
                runCatching { links.openUri(url) }.onFailure { Toast.makeText(context, "无法打开链接", Toast.LENGTH_SHORT).show() }
            }, enabled = enabled) { Icon(Icons.Outlined.OpenInBrowser, "打开网页版") }
        }
        key(lookup, receipt) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                val received = receipt
                if (!lookup && received != null) {
                    FeedbackReceipt(received, lookup = { number = received; switchPage() }, again = { receipt = null })
                    return@Column
                }
                Surface(shape = noteShape, color = colors.surface) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (lookup) {
                            OutlinedTextField(number, {
                                number = it
                                ticket = null
                                error = null
                            }, Modifier.fillMaxWidth(), enabled = enabled, singleLine = true,
                                label = { Text("反馈编号") }, placeholder = { Text("FB-XXXXXXXXXXXX") })
                        } else {
                            FeedbackEditor(draft, enabled) {
                                if (draft != it) attemptKey = null
                                draft = it
                                error = null
                            }
                        }
                        error?.let { Text(it, color = colors.error) }
                        Button(::submit, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = enabled) {
                            if (sending) {
                                CircularProgressIndicator(Modifier.size(16.dp), color = LocalContentColor.current, strokeWidth = 2.dp)
                                Spacer(Modifier.width(8.dp))
                            }
                            Text(if (lookup) "查询进度" else "提交反馈")
                        }
                    }
                }
                ticket?.let { FeedbackHistory(it) }
            }
        }
    }
}

@Composable
private fun FeedbackEditor(draft: FeedbackDraft, enabled: Boolean, update: (FeedbackDraft) -> Unit) {
    Text("反馈类型", style = titleStyle)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        feedbackTypes.forEach { (value, label) ->
            FilterChip(draft.type == value, { update(draft.copy(type = value)) }, { Text(label) }, enabled = enabled,
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = colors.primary, selectedLabelColor = colors.onPrimary))
        }
    }
    OutlinedTextField(draft.message, { update(draft.copy(message = it)) }, Modifier.fillMaxWidth(),
        enabled = enabled, minLines = 4, maxLines = 9, label = { Text("问题描述") },
        placeholder = { Text("指出有问题的位置，或描述复现步骤。") }, isError = draft.message.length > 2000,
        supportingText = { Text("${draft.message.length} / 2000") })
    OutlinedTextField(draft.page, { update(draft.copy(page = it)) }, Modifier.fillMaxWidth(),
        enabled = enabled, singleLine = true, label = { Text("相关页面（选填）") }, placeholder = { Text("/posts/…/") },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
    OutlinedTextField(draft.contact, { update(draft.copy(contact = it)) }, Modifier.fillMaxWidth(),
        enabled = enabled, singleLine = true, label = { Text(if (draft.notifyByEmail) "邮箱地址" else "联系方式（选填）") },
        keyboardOptions = KeyboardOptions(keyboardType = if (draft.notifyByEmail) KeyboardType.Email else KeyboardType.Text))
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(draft.notifyByEmail, enabled, Role.Checkbox) {
        update(draft.copy(notifyByEmail = it))
    }, horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(draft.notifyByEmail, null, enabled = enabled)
        Text("用邮箱接收进度提醒")
    }
}

@Composable
private fun FeedbackReceipt(number: String, lookup: () -> Unit, again: () -> Unit) {
    val context = LocalContext.current
    Surface(shape = noteShape, color = colors.surface) {
        Column(Modifier.fillMaxWidth().padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(Icons.Outlined.CheckCircle, null, Modifier.size(44.dp), tint = colors.secondary)
            Text("反馈已收到", style = sectionStyle)
            Caption("保存反馈编号，之后可以用它查询进度。")
            TextButton({
                context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("反馈编号", number))
                Toast.makeText(context, "反馈编号已复制", Toast.LENGTH_SHORT).show()
            }) {
                Text(number, style = titleStyle)
                Spacer(Modifier.width(8.dp))
                Icon(Icons.Outlined.ContentCopy, "复制编号", Modifier.size(18.dp))
            }
            Button(lookup, Modifier.fillMaxWidth()) { Text("查进度") }
            TextButton(again) { Text("继续反馈") }
        }
    }
}

@Composable
private fun FeedbackHistory(ticket: FeedbackTicket) {
    Surface(shape = noteShape, color = colors.surface) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(ticket.status, style = sectionStyle, color = colors.secondary)
            if (ticket.message.isNotBlank()) Text(ticket.message)
            ticket.events.forEach { event ->
                HorizontalDivider(color = colors.outlineVariant)
                Text(event.title, style = titleStyle)
                if (event.date.isNotBlank()) Caption(event.date)
                if (event.reply.isNotBlank()) Text(event.reply)
            }
        }
    }
}
