package cn.kukie.notes

import android.content.ActivityNotFoundException
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val fieldShape = RoundedCornerShape(5.dp)
private val emoji = listOf("😀", "😂", "😊", "🥰", "😎", "🤔", "😅", "😭", "🙈", "👍", "👏", "🙏", "❤️", "🎉", "🌹", "✨")

@Composable
internal fun CommentEditor(discussion: Discussion) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val form = discussion.form
    val options = discussion.options
    val busy = discussion.status != null
    val reply = discussion.reply
    var showEmoji by rememberSaveable { mutableStateOf(false) }
    var preview by rememberSaveable { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(PickMultipleVisualMedia()) { uris ->
        for (uri in uris) {
            val source = uri.toString()
            if (uri.scheme == "content" && source !in form.photos) form.photos.add(source)
        }
    }
    val website = remember(form.website) { commentWebsite(form.website) }
    val message = form.message.text
    val hasContent = message.isNotBlank() || form.photos.isNotEmpty()
    val tooLong = options.limit > 0 && message.length > options.limit
    val canSend = !busy && !discussion.loading && hasContent && !tooLong && form.nick.isNotBlank() &&
        form.validMail && website != null && (form.replyId == null || reply != null)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CommentAvatar(form.nick.trim())
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (form.replyId != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(if (reply != null) "回复 @${reply.author}" else if (discussion.loading) "正在加载回复对象…" else "回复对象已不在当前列表中",
                        Modifier.weight(1f), color = commentBlue, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    IconButton({ form.replyId = null }, Modifier.size(34.dp), enabled = !busy) {
                        Icon(Icons.Outlined.Close, "取消回复", Modifier.size(17.dp))
                    }
                }
            }
            MetaField("昵称", form.nick, !busy, KeyboardType.Text) { form.nick = it }
            MetaField("邮箱", form.mail, !busy, KeyboardType.Email) { form.mail = it }
            MetaField("网址", form.website, !busy, KeyboardType.Uri, required = false) { form.website = it }
            CommentInput(form, options, !busy, tooLong)
            if (!preview && form.photos.isNotEmpty()) SelectedPhotos(form, !busy)
            BoxWithConstraints(Modifier.fillMaxWidth()) {
                val roomForHelp = maxWidth >= 244.dp
                val links = LocalUriHandler.current
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    if (options.showEmoji) IconButton({
                        focus.clearFocus()
                        showEmoji = !showEmoji
                    }, Modifier.size(36.dp), enabled = !busy) {
                        Icon(Icons.Outlined.SentimentSatisfiedAlt, "表情", Modifier.size(22.dp),
                            tint = if (showEmoji) commentBlue else colors.onSurface)
                    }
                    if (options.showImages) IconButton({
                        focus.clearFocus()
                        showEmoji = false
                        try {
                            picker.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
                        } catch (_: ActivityNotFoundException) {
                            Toast.makeText(context, "设备上没有可用的图片选择器", Toast.LENGTH_SHORT).show()
                        }
                    }, Modifier.size(36.dp), enabled = !busy) {
                        Icon(Icons.Outlined.Image, "添加图片", Modifier.size(22.dp))
                    }
                    Spacer(Modifier.weight(1f))
                    if (roomForHelp) IconButton({
                        runCatching { links.openUri("https://guides.github.com/features/mastering-markdown/") }
                    }, Modifier.size(36.dp)) {
                        Icon(Icons.Outlined.Code, "Markdown 语法帮助", Modifier.size(19.dp), tint = colors.onSurfaceVariant)
                    }
                    EditorButton(if (preview) "编辑" else "预览", enabled = !busy && (preview || hasContent)) {
                        focus.clearFocus()
                        showEmoji = false
                        preview = !preview
                    }
                    Spacer(Modifier.width(8.dp))
                    EditorButton("发送", enabled = canSend, primary = true) {
                        focus.clearFocus()
                        showEmoji = false
                        preview = false
                        discussion.send(context, website.orEmpty())
                    }
                }
            }
            if (showEmoji && options.showEmoji && !busy) {
                FlowRow(Modifier.fillMaxWidth().clip(fieldShape).background(colors.background).padding(4.dp)) {
                    for (symbol in emoji) {
                        Text(symbol, Modifier.size(36.dp).clip(CircleShape).clickable {
                            val current = form.message
                            val selection = current.selection
                            val text = current.text.replaceRange(selection.min, selection.max, symbol)
                            form.message = TextFieldValue(text, TextRange(selection.min + symbol.length))
                        }.wrapContentSize(), fontSize = 19.sp)
                    }
                }
            }
            if (preview) Column(Modifier.fillMaxWidth().border(1.dp, colors.outlineVariant, fieldShape).padding(10.dp)) {
                if (message.isNotBlank()) CommentBody(remember(message) { renderComment(message) })
                if (form.photos.isNotEmpty()) SelectedPhotos(form, editable = false)
            }
            discussion.status?.let { status ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                    Caption(status)
                }
            }
            val error = when {
                form.mail.isNotBlank() && !form.validMail -> "请填写有效的邮箱地址。"
                website == null -> "请检查网址，例如 https://www.kukie.cn。"
                tooLong -> "评论内容超过 ${options.limit} 字。"
                else -> discussion.sendError
            }
            if (error != null) Text(error, fontSize = 12.sp, lineHeight = 18.sp, color = colors.error)
        }
    }
}

@Composable
private fun MetaField(label: String, text: String, enabled: Boolean, type: KeyboardType,
                      required: Boolean = true, update: (String) -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val line = if (focused) commentBlue else colors.outlineVariant
    BasicTextField(text, update, enabled = enabled, singleLine = true, interactionSource = interaction,
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
        textStyle = LocalTextStyle.current.copy(color = colors.onSurface, fontSize = 13.sp),
        keyboardOptions = KeyboardOptions(keyboardType = type, imeAction = ImeAction.Next),
        cursorBrush = SolidColor(commentBlue), decorationBox = { field ->
            Row(Modifier.clip(fieldShape).border(1.dp, line, fieldShape).height(IntrinsicSize.Min),
                verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(62.dp).heightIn(min = 36.dp).fillMaxHeight().background(colors.background),
                    contentAlignment = Alignment.Center) {
                    Text(label, fontSize = 13.sp, color = colors.onSurfaceVariant)
                }
                VerticalDivider(color = colors.outlineVariant)
                Box(Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 6.dp)) {
                    if (text.isEmpty()) Text(if (required) "必填" else "选填", fontSize = 13.sp,
                        color = colors.onSurfaceVariant.copy(.7f))
                    field()
                }
            }
        })
}

@Composable
private fun CommentInput(form: CommentForm, options: CommentOptions, enabled: Boolean, tooLong: Boolean) {
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val line = if (focused) commentBlue else colors.outlineVariant
    BasicTextField(form.message, { form.message = it }, enabled = enabled, interactionSource = interaction,
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = "评论内容" }, minLines = 3, maxLines = 8,
        textStyle = LocalTextStyle.current.copy(color = colors.onSurface, fontSize = 14.sp, lineHeight = 21.sp),
        cursorBrush = SolidColor(commentBlue), decorationBox = { field ->
            Column(Modifier.border(1.dp, line, fieldShape).padding(start = 12.dp, end = 10.dp, top = 7.dp, bottom = 4.dp)) {
                Box(Modifier.fillMaxWidth()) {
                    if (form.message.text.isEmpty() && options.placeholder.isNotBlank()) {
                        Text(options.placeholder, color = colors.onSurfaceVariant.copy(.7f), fontSize = 13.sp)
                    }
                    field()
                }
                if (options.limit > 0) Text("${form.message.text.length}/${options.limit}",
                    Modifier.align(Alignment.End), color = if (tooLong) colors.error else colors.onSurfaceVariant,
                    fontSize = 11.sp, lineHeight = 16.sp)
            }
        })
}

@Composable
private fun EditorButton(label: String, enabled: Boolean, primary: Boolean = false, click: () -> Unit) {
    val background = when {
        !primary -> colors.surface
        enabled -> commentBlue
        else -> commentBlue.copy(.22f)
    }
    val foreground = when {
        primary && enabled -> colors.surface
        primary -> commentBlue
        enabled -> colors.onSurface
        else -> colors.onSurfaceVariant
    }
    Box(Modifier.clip(fieldShape).clickable(enabled = enabled, role = Role.Button, onClick = click)
        .padding(vertical = 5.dp).background(background, fieldShape)
        .border(1.dp, if (primary) Color.Transparent else colors.outlineVariant, fieldShape)
        .sizeIn(minWidth = 58.dp, minHeight = 34.dp).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
        Text(label, color = foreground, fontSize = 13.sp, maxLines = 1)
    }
}

@Composable
private fun SelectedPhotos(form: CommentForm, editable: Boolean) {
    var expanded by rememberSaveable { mutableIntStateOf(-1) }
    LazyRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        itemsIndexed(form.photos, key = { _, source -> source }) { index, source ->
            Box {
                Artwork(source, Modifier.size(78.dp).clip(fieldShape).clickable { expanded = index }, "已选图片 ${index + 1}")
                if (editable) IconButton({ form.removePhoto(source) }, Modifier.align(Alignment.TopEnd).size(32.dp)) {
                    Icon(Icons.Outlined.Close, "移除图片 ${index + 1}", Modifier.background(Color.Black.copy(.65f), CircleShape)
                        .padding(3.dp).size(15.dp), tint = Color.White)
                }
            }
        }
    }
    if (expanded >= 0) PhotoViewer(form.photos, expanded, "已选图片") { expanded = -1 }
}
