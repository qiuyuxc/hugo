package cn.kukie.notes

import android.graphics.Typeface
import android.text.Html
import android.text.style.StyleSpan
import android.text.style.URLSpan
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal val commentBlue: Color @Composable get() = if (colors.surface == Color.White) Color(0xff247ccd) else Color(0xff7fbeff)

@Composable
internal fun Comments(discussion: Discussion) {
    val compact = discussion.path.startsWith("/memos/")
    var enabled by rememberSaveable(discussion.settings) { mutableStateOf(!discussion.settings.requireConsent) }
    Column(Modifier.fillMaxWidth().background(colors.surface, if (compact) noteShape else RectangleShape)
        .padding(horizontal = if (compact) 16.dp else 0.dp, vertical = 16.dp)) {
        if (!compact) {
            HorizontalDivider(color = colors.outlineVariant)
            Text("留下一点想法", Modifier.padding(top = 20.dp, bottom = 16.dp), style = sectionStyle)
        }
        if (!enabled) {
            Text("允许连接 Twikoo 后即可查看和发表评论。")
            TextButton({ enabled = true }) { Text("允许并加载") }
        } else {
            LaunchedEffect(discussion) { if (discussion.page == null) discussion.load() }
            CommentThread(discussion)
        }
    }
}

@Composable
private fun ColumnScope.CommentThread(discussion: Discussion) {
    val editor = remember { BringIntoViewRequester() }
    val scope = rememberCoroutineScope()
    val page = discussion.page
    val busy = discussion.status != null
    Box(Modifier.bringIntoViewRequester(editor)) { CommentEditor(discussion) }
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("评论", style = titleStyle, fontWeight = FontWeight.SemiBold)
        if (page != null) Caption(page.count.toString(), Modifier.padding(start = 6.dp))
        Spacer(Modifier.weight(1f))
        if (discussion.loading) CircularProgressIndicator(Modifier.padding(12.dp).size(16.dp), strokeWidth = 2.dp)
        else IconButton({ discussion.load() }, enabled = !busy, modifier = Modifier.size(40.dp)) {
            Icon(Icons.Outlined.Refresh, "刷新评论", tint = commentBlue, modifier = Modifier.size(18.dp))
        }
    }
    if (page?.items?.isEmpty() == true) Caption("没有评论", Modifier.align(Alignment.CenterHorizontally).padding(vertical = 30.dp))
    page?.items?.forEach { item ->
        key(item.id) {
            CommentEntry(item, discussion.options.masterTag, !busy) {
                discussion.form.replyId = item.id
                scope.launch { editor.bringIntoView() }
            }
        }
    }
    val error = discussion.loadError
    when {
        error != null -> {
            Text(error, fontSize = 13.sp, color = colors.error)
            TextButton(discussion::retry, enabled = !busy) { Text("重新加载") }
        }
        page?.before != null && !discussion.loading -> TextButton({ discussion.load(page.before) },
            enabled = !busy, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text("更多评论") }
    }
}

@Composable
internal fun CommentAvatar(name: String, source: String? = null, small: Boolean = false) {
    val size = if (small) 28.dp else 38.dp
    val shape = if (source == null) CircleShape else RoundedCornerShape(6.dp)
    Box(Modifier.size(size).clip(shape), contentAlignment = Alignment.Center) {
        if (name.isBlank()) Icon(Icons.Filled.AccountCircle, null, Modifier.fillMaxSize(), tint = colors.onSurfaceVariant.copy(.45f))
        else Text(name.substring(0, name.offsetByCodePoints(0, 1)).uppercase(), Modifier.fillMaxSize()
            .background(colors.secondary.copy(.12f)).wrapContentSize(), color = colors.secondary,
            fontSize = if (small) 13.sp else 16.sp, fontWeight = FontWeight.Medium)
        if (source != null) AsyncImage(source, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
}

@Composable
private fun CommentEntry(item: Comment, masterTag: String, enabled: Boolean, reply: () -> Unit) {
    val nested = item.root != item.id
    val links = LocalUriHandler.current
    Row(Modifier.fillMaxWidth().padding(start = if (nested) 48.dp else 0.dp, top = 12.dp, bottom = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        CommentAvatar(item.author, item.avatar, nested)
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(item.author, Modifier.weight(1f, fill = false).clickable(enabled = item.website != null) {
                            item.website?.let { runCatching { links.openUri(it) } }
                        }, fontSize = if (nested) 13.sp else 14.sp, fontWeight = FontWeight.SemiBold,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (item.master) CommentTag(masterTag, Color(0xff4a9d5b))
                        if (item.pinned) CommentTag("置顶", Color(0xffe05b61))
                    }
                    Caption(item.time)
                }
                IconButton(reply, enabled = enabled, modifier = Modifier.size(40.dp)) {
                    Icon(Icons.AutoMirrored.Outlined.Reply, "回复 ${item.author}", Modifier.size(19.dp), tint = commentBlue)
                }
            }
            if (item.replyingTo.isNotBlank()) Text("回复 @${item.replyingTo}", color = commentBlue, fontSize = 12.sp)
            CommentBody(item.html)
            if (item.details.isNotEmpty()) Text(item.details, Modifier.padding(top = 4.dp), fontSize = 11.sp,
                color = colors.onSurfaceVariant, lineHeight = 16.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun CommentTag(text: String, color: Color) {
    val shape = RoundedCornerShape(4.dp)
    Text(text, Modifier.background(color.copy(.10f), shape).border(1.dp, color.copy(.32f), shape)
        .padding(horizontal = 5.dp, vertical = 1.dp), color = color, fontSize = 11.sp, lineHeight = 15.sp)
}

@Composable
internal fun CommentBody(html: String) {
    val accent = commentBlue
    val (text, images) = remember(html, accent) {
        val photos = mutableListOf<String>()
        val body = Html.fromHtml(html, Html.FROM_HTML_MODE_COMPACT, { source ->
            if (!source.isNullOrBlank()) SITE.toHttpUrl().resolve(source)?.takeIf { it.isHttps }?.let { photos += it.toString() }
            null
        }, null)
        val content = buildAnnotatedString {
            // Preserve span offsets while moving image placeholders into the photo strip.
            append(body.toString().replace('\uFFFC', ' '))
            for (span in body.getSpans(0, body.length, StyleSpan::class.java)) {
                val style = SpanStyle(
                    fontWeight = if (span.style and Typeface.BOLD != 0) FontWeight.Bold else null,
                    fontStyle = if (span.style and Typeface.ITALIC != 0) FontStyle.Italic else null,
                )
                addStyle(style, body.getSpanStart(span), body.getSpanEnd(span))
            }
            for (span in body.getSpans(0, body.length, URLSpan::class.java)) {
                val url = span.url?.toHttpUrlOrNull() ?: continue
                val link = LinkAnnotation.Url(url.toString(), TextLinkStyles(SpanStyle(color = accent)))
                addLink(link, body.getSpanStart(span), body.getSpanEnd(span))
            }
        }
        content.subSequence(0, content.text.trimEnd().length) to photos
    }
    if (text.isNotBlank()) SelectionContainer {
        Text(text, Modifier.padding(top = 4.dp), fontSize = 14.sp, lineHeight = 22.sp)
    }
    if (images.isNotEmpty()) {
        var expanded by rememberSaveable(html) { mutableIntStateOf(-1) }
        LazyRow(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            itemsIndexed(images) { index, url ->
                val size = if (images.size == 1) Modifier.fillParentMaxWidth().height(148.dp) else Modifier.size(100.dp)
                Artwork(url, size.clip(RoundedCornerShape(8.dp)).clickable { expanded = index }, "评论配图 ${index + 1}",
                    if (images.size == 1) ContentScale.Fit else ContentScale.Crop)
            }
        }
        if (expanded >= 0) PhotoViewer(images, expanded, "评论配图") { expanded = -1 }
    }
}
