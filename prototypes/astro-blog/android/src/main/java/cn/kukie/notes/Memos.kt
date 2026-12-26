package cn.kukie.notes

import android.content.Intent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PageSize
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException

@Composable
private fun MemoByline(memo: Memo, preview: Boolean) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Image(painterResource(R.drawable.avatar), null, Modifier.size(34.dp).clip(CircleShape))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text("Kukie", style = titleStyle)
            Caption(memo.time)
        }
        if (preview) Icon(Icons.Outlined.ChevronRight, "查看动态详情", Modifier.size(18.dp), tint = colors.onSurfaceVariant)
    }
}

@Composable
fun MemoPreview(memo: Memo, open: () -> Unit) {
    Surface(onClick = open, shape = noteShape, color = colors.surface) {
        Column(Modifier.fillMaxWidth().padding(15.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            MemoByline(memo, preview = true)
            if (memo.preview.isNotEmpty()) {
                var clipped by remember(memo.preview) { mutableStateOf(false) }
                Text(memo.preview, fontSize = 14.sp, lineHeight = 22.sp, maxLines = 4,
                    overflow = TextOverflow.Ellipsis, onTextLayout = { clipped = it.hasVisualOverflow })
                if (clipped) Text("展开全文", color = colors.secondary, fontSize = 13.sp)
            }
            if (memo.images.isNotEmpty()) {
                Box(Modifier.widthIn(max = 576.dp).fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(12.dp))) {
                    Artwork(memo.images.first(), Modifier.fillMaxSize(), "动态配图")
                    if (memo.images.size > 1) Text("+${memo.images.size - 1}", Modifier.align(Alignment.BottomEnd)
                        .padding(8.dp).background(Color.Black.copy(alpha = .62f), CircleShape)
                        .padding(horizontal = 9.dp, vertical = 3.dp), color = Color.White, fontSize = 12.sp)
                }
            }
            if (memo.references.isNotEmpty()) Caption("引用动态 · ${memo.references.size}")
            if (memo.files.isNotEmpty()) Caption("附件 · ${memo.files.size}")
        }
    }
}

@Composable
private fun MemoGallery(images: List<String>) {
    val pager = rememberPagerState { images.size }
    var expanded by rememberSaveable { mutableIntStateOf(-1) }
    Column(Modifier.widthIn(max = 576.dp).fillMaxWidth()) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val pageWidth = if (images.size == 1) maxWidth else maxWidth * .9f
            val pageHeight = minOf(pageWidth * (9f / 16f), 352.dp)
            HorizontalPager(pager, Modifier.fillMaxWidth().height(pageHeight), pageSize = PageSize.Fixed(pageWidth),
                pageSpacing = 6.dp, beyondViewportPageCount = if (images.size > 1) 1 else 0) { page ->
                Artwork(images[page], Modifier.fillMaxSize().clip(RoundedCornerShape(10.dp))
                    .clickable(onClickLabel = "查看大图") { expanded = page }, "动态配图 ${page + 1}")
            }
        }
        if (images.size > 1) Caption("${pager.currentPage + 1} / ${images.size}",
            Modifier.align(Alignment.End).padding(top = 6.dp))
    }
    if (expanded >= 0) PhotoViewer(images, expanded, "动态配图") { last ->
        pager.requestScrollToPage(last)
        expanded = -1
    }
}

@Composable
fun MemoDetail(name: String, book: Notebook, back: () -> Unit, open: (Post) -> Unit, push: (String) -> Unit) {
    val context = LocalContext.current
    val feed = book.timeline?.memos.orEmpty()
    var current by remember(name) { mutableStateOf(feed.find { it.name == name }) }
    var attempt by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var refreshing by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(name, attempt) {
        val generation = attempt
        loading = true
        failed = false
        try {
            current = book.memo(name)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        } finally {
            if (generation == attempt) {
                loading = false
                refreshing = false
            }
        }
    }
    val memo = current
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.height(54.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Action(Icons.AutoMirrored.Outlined.ArrowBack, "返回", back)
            Text("动态详情", Modifier.weight(1f), style = titleStyle)
            if (memo != null) Action(Icons.Outlined.Share, "分享动态") {
                val intent = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, SITE + memo.path)
                context.startActivity(Intent.createChooser(intent, "分享动态"))
            }
        }
        if (memo == null) {
            when {
                loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
                failed -> EmptyNotice("动态加载失败", "重试") { attempt++ }
                else -> EmptyNotice("这条动态不存在或尚未公开", "返回", back)
            }
            return@Column
        }
        val links = linkHandler("$MEMOS/", book.catalog?.posts.orEmpty(), open)
        val discussion = rememberDiscussion(book, memo.path, "Kukie 的动态")
        if (failed) {
            Text("动态刷新失败，正在显示已缓存内容，点此重试", Modifier.fillMaxWidth().background(colors.surfaceVariant)
                .clickable { refreshing = true; attempt++ }.padding(12.dp), fontSize = 14.sp)
        }
        RefreshBox(refreshing, onRefresh = { refreshing = true; attempt++ }) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item {
                    Column(Modifier.fillMaxWidth().clip(noteShape).background(colors.surface).padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(13.dp)) {
                        MemoByline(memo, preview = false)
                        memo.blocks.forEach { BlockContent(it, 15, links) }
                        if (memo.images.isNotEmpty()) MemoGallery(memo.images)
                        memo.files.forEach { file ->
                            Text(file.label, Modifier.fillMaxWidth().clickable { links.follow(file.url) }.padding(vertical = 10.dp), color = colors.secondary)
                        }
                        memo.references.forEach { target ->
                            val reference = feed.firstOrNull { it.name == target }
                            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.background)
                                .clickable { push(target) }.padding(12.dp)) {
                                Caption("引用动态  ›")
                                if (reference != null) Text(reference.preview, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
                if (discussion != null) item(key = "comments") { Comments(discussion) }
            }
        }
    }
}
