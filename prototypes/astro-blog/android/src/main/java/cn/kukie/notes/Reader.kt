package cn.kukie.notes

import android.content.Intent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Feedback
import androidx.compose.material.icons.outlined.MonitorHeart
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material.icons.outlined.TextFields
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.commonmark.node.Heading
import org.commonmark.node.Node

private data class Document(val blocks: List<Node>, val outdated: Boolean)

internal fun feedbackUrl(articlePath: String? = null): String {
    val url = "$SITE/feedback/".toHttpUrl().newBuilder()
    if (articlePath != null) {
        url.addQueryParameter("type", "article")
        url.addQueryParameter("page", articlePath)
    }
    return url.build().toString()
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Reader(post: Post, book: Notebook, back: () -> Unit, open: (Post) -> Unit, feedback: () -> Unit, appearance: () -> Unit) {
    val context = LocalContext.current
    var showContents by rememberSaveable { mutableStateOf(false) }
    var attempt by remember(post.revision) { mutableIntStateOf(0) }
    var failure by remember { mutableStateOf(false) }
    var refreshFailed by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var document by remember(post.revision) { mutableStateOf<Document?>(null) }
    val refresh: () -> Unit = {
        if (!loading) {
            loading = true
            attempt++
        }
    }
    LaunchedEffect(post.revision, attempt) {
        val generation = attempt
        loading = true
        failure = false
        refreshFailed = false
        try {
            val article = book.article(post, forceRefresh = attempt > 0)
            document = withContext(Dispatchers.Default) { Document(parseBlocks(article.body), article.outdated) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (document == null) failure = true else refreshFailed = true
        } finally {
            if (generation == attempt) loading = false
        }
    }
    val blocks = document?.blocks.orEmpty()
    val discussion = rememberDiscussion(book, post.path, post.title)
    val discussionIndex = blocks.size + 2 // Article header and footer surround the body.
    val headings = remember(blocks) { blocks.withIndex().filter { it.value is Heading } }
    val list = rememberLazyListState(initialFirstVisibleItemIndex = book.position(post))
    val scope = rememberCoroutineScope()
    val scrolled by remember { derivedStateOf { list.firstVisibleItemIndex > 0 } }
    val links = linkHandler(SITE + post.path, book.catalog?.posts.orEmpty(), open)
    if (document != null) {
        DisposableEffect(post.path) {
            onDispose { book.savePosition(post, list.firstVisibleItemIndex) }
        }
    }
    Column(Modifier.fillMaxSize().background(colors.surface)) {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Action(Icons.AutoMirrored.Outlined.ArrowBack, "返回", back)
            Text(if (scrolled) post.title else "kukie.", Modifier.weight(1f).clip(CircleShape).clickable {
                scope.launch { list.animateScrollToItem(0) }
            }.padding(4.dp), style = titleStyle, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (headings.isNotEmpty()) Action(Icons.AutoMirrored.Outlined.List, "目录") { showContents = true }
            if (document != null && discussion != null) Action(Icons.Outlined.ChatBubbleOutline, "查看评论") {
                scope.launch { list.animateScrollToItem(discussionIndex) }
            }
            Action(Icons.Outlined.TextFields, "外观与阅读", appearance)
            Bookmark(post, book)
            Action(Icons.Outlined.Share, "分享文章") {
                val intent = Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT, "${post.title}\n$SITE${post.path}")
                context.startActivity(Intent.createChooser(intent, "分享文章"))
            }
        }
        if (failure) {
            EmptyNotice("暂时无法加载正文", "重试", refresh)
            return@Column
        }
        if (document == null) {
            LinearProgressIndicator(Modifier.fillMaxWidth())
            return@Column
        }
        LinearProgressIndicator(progress = {
            if (!list.canScrollForward && list.layoutInfo.totalItemsCount > 0) 1f
            else (list.firstVisibleItemIndex.toFloat() / (blocks.size + 1)).coerceAtMost(1f)
        }, modifier = Modifier.fillMaxWidth().height(2.dp), trackColor = colors.surfaceVariant)
        if (refreshFailed || document?.outdated == true) {
            val message = if (refreshFailed) "正文刷新失败，正在显示已缓存内容，点此重试" else "正在阅读旧版正文，点此重试更新"
            Text(message, Modifier.fillMaxWidth().background(colors.surfaceVariant)
                .clickable(onClick = refresh).padding(12.dp), fontSize = 14.sp)
        }
        RefreshBox(loading, onRefresh = refresh) {
            LazyColumn(state = list, contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 44.dp),
                verticalArrangement = Arrangement.spacedBy(13.dp)) {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (post.cover.isNotBlank()) Artwork(post.cover,
                            Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(noteShape))
                        Text(post.title, style = sectionStyle, fontSize = 21.sp, lineHeight = 30.sp)
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Tag(post.category)
                            Caption("${post.date} · ${post.words} 字 · ${post.minutes} 分钟")
                        }
                        HorizontalDivider()
                    }
                }
                items(blocks) { block ->
                    ProvideTextStyle(LocalTextStyle.current.copy(fontFamily = if (book.useWenKai) wenKai else FontFamily.SansSerif)) {
                        BlockContent(block, book.fontSize, links)
                    }
                }
                item(key = "article-end") {
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
                        if (post.tags.isNotEmpty()) {
                            Caption(post.tags.joinToString("   ") { "#$it" }, Modifier.fillMaxWidth())
                        }
                        TextButton(onClick = feedback) {
                            Icon(Icons.Outlined.Feedback, null, Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("反馈本文问题")
                        }
                    }
                }
                if (discussion != null) item(key = "comments") { Comments(discussion) }
            }
        }
    }
    if (showContents && headings.isNotEmpty()) {
        ModalBottomSheet(onDismissRequest = { showContents = false }, containerColor = colors.surface) {
            LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp)) {
                item { Text("文章目录", style = sectionStyle, modifier = Modifier.padding(bottom = 12.dp)) }
                items(headings) { (index, heading) ->
                    val indent = ((heading as Heading).level - 2).coerceAtLeast(0) * 14
                    Text(heading.plain(), Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable {
                        showContents = false
                        scope.launch { list.scrollToItem(index + 1) }
                    }.padding(start = indent.dp, top = 12.dp, bottom = 12.dp), fontSize = 14.sp)
                }
            }
        }
    }
}

@Composable
fun About(about: String, back: () -> Unit, open: (Post) -> Unit, posts: List<Post>,
          status: () -> Unit, feedback: () -> Unit, checkUpdate: () -> Unit) {
    val links = linkHandler("$SITE/about/", posts, open)
    val blocks = remember(about) { parseBlocks(about) }
    Column {
        Row(Modifier.height(60.dp).padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Action(Icons.AutoMirrored.Outlined.ArrowBack, "返回", back)
            Text("关于", style = sectionStyle)
        }
        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            item {
                Column(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Image(painterResource(R.drawable.avatar), null, Modifier.size(90.dp).clip(CircleShape))
                    Spacer(Modifier.height(12.dp))
                    Text("Kukie 的个人笔记", style = sectionStyle)
                }
            }
            item {
                Column(Modifier.fillMaxWidth().clip(noteShape).background(colors.surface)) {
                    ListItem(headlineContent = { Text("服务状态") }, modifier = Modifier.clickable(onClick = status),
                        leadingContent = { Icon(Icons.Outlined.MonitorHeart, null) },
                        trailingContent = { Icon(Icons.Outlined.ChevronRight, null) })
                    HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = colors.outlineVariant)
                    ListItem(headlineContent = { Text("问题反馈") }, modifier = Modifier.clickable(onClick = feedback),
                        leadingContent = { Icon(Icons.Outlined.Feedback, null) },
                        trailingContent = { Icon(Icons.Outlined.ChevronRight, null) })
                    HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = colors.outlineVariant)
                    ListItem(headlineContent = { Text("在线更新") }, modifier = Modifier.clickable(onClick = checkUpdate),
                        leadingContent = { Icon(Icons.Outlined.SystemUpdate, null) },
                        trailingContent = {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Caption("v${BuildConfig.VERSION_NAME}")
                                Icon(Icons.Outlined.ChevronRight, null)
                            }
                        })
                }
            }
            item {
                Column(Modifier.fillMaxWidth().clip(noteShape).background(colors.surface).padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    blocks.forEach { BlockContent(it, 14, links) }
                }
            }
        }
    }
}
