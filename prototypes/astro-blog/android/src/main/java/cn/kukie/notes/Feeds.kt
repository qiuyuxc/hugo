package cn.kukie.notes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private val feedPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 88.dp)

@Composable
private fun PostRow(post: Post, open: (Post) -> Unit) {
    Surface(onClick = { open(post) }, shape = noteShape, color = colors.surface) {
        Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Tag(post.category)
                    Spacer(Modifier.width(8.dp))
                    Caption("${post.date} · ${post.minutes} 分钟")
                }
                Spacer(Modifier.height(7.dp))
                Text(post.title, style = titleStyle, maxLines = 3, overflow = TextOverflow.Ellipsis)
                if (post.description.isNotBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Text(post.description, fontSize = 13.sp, lineHeight = 19.sp, maxLines = 2,
                        overflow = TextOverflow.Ellipsis, color = colors.onSurfaceVariant)
                }
            }
            if (post.cover.isNotBlank()) {
                Spacer(Modifier.width(14.dp))
                Artwork(post.cover, Modifier.fillMaxWidth(.3f).aspectRatio(1.18f).clip(RoundedCornerShape(12.dp)))
            }
        }
    }
}

@Composable
private fun Highlights(featured: List<Post>, book: Notebook, open: (Post) -> Unit) {
    val pager = rememberPagerState { featured.size }
    Column {
        Row(Modifier.fillMaxWidth().padding(start = 2.dp, end = 4.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Text("精选文章", Modifier.weight(1f), style = sectionStyle)
            if (featured.size > 8) Caption("${pager.currentPage + 1} / ${featured.size}")
            else if (featured.size > 1) repeat(featured.size) { index ->
                val active = pager.currentPage == index
                Box(Modifier.padding(start = 5.dp).size(if (active) 19.dp else 6.dp, 6.dp)
                    .clip(CircleShape).background(if (active) colors.primary else colors.onSurfaceVariant.copy(.32f)))
            }
        }
        HorizontalPager(state = pager, pageSpacing = 14.dp, verticalAlignment = Alignment.Top,
            beyondViewportPageCount = 1, key = { featured[it].path }) { index ->
            val post = featured[index]
            Surface(onClick = { open(post) }, shape = RoundedCornerShape(22.dp), color = colors.surface) {
                Column {
                    if (post.cover.isNotEmpty()) Artwork(post.cover, Modifier.fillMaxWidth().aspectRatio(1.92f).graphicsLayer())
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 12.dp, bottom = 15.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Caption("${post.category}  ·  ${post.date}  ·  ${post.minutes} 分钟")
                            Spacer(Modifier.height(4.dp))
                            Text(post.title, style = sectionStyle, fontSize = 17.sp, lineHeight = 23.sp,
                                minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                        Bookmark(post, book)
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Home(posts: List<Post>, book: Notebook, open: (Post) -> Unit, all: () -> Unit) {
    val featured = remember(posts) { posts.filter { it.featured } }
    val recent = remember(posts) { posts.filterNot { it == featured.firstOrNull() }.take(5) }
    var requested by rememberSaveable { mutableStateOf(false) }
    PullToRefreshBox(requested && book.refreshing, onRefresh = { requested = true; book.refresh() }) {
        // The home feed is bounded to five rows. Keep the carousel composed when it scrolls offscreen.
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(feedPadding),
            verticalArrangement = Arrangement.spacedBy(11.dp)) {
            if (requested) book.refreshError?.let { Caption(it) }
            if (featured.isNotEmpty()) Highlights(featured, book, open)
            if (recent.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().padding(start = 2.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("最近更新", Modifier.weight(1f), style = sectionStyle)
                    Row(Modifier.clip(CircleShape).clickable(onClick = all).heightIn(min = 42.dp).padding(horizontal = 6.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Caption("全部 ${posts.size} 篇")
                        Spacer(Modifier.width(4.dp))
                        Icon(Icons.AutoMirrored.Outlined.ArrowForward, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
                    }
                }
                recent.forEach { post -> key(post.path) { PostRow(post, open) } }
            }
            if (posts.isEmpty()) EmptyNotice("还没有文章", "刷新", book::refresh)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Posts(posts: List<Post>, book: Notebook, open: (Post) -> Unit) {
    var selected by rememberSaveable { mutableStateOf("") }
    val categories = remember(posts) { posts.flatMap { it.categories }.distinct() }
    val active = selected.takeIf { it in categories }.orEmpty()
    val months = remember(posts, active) {
        posts.filter { active.isEmpty() || active in it.categories }.groupBy { it.date.take(7) }
    }
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var requested by rememberSaveable { mutableStateOf(false) }
    Column {
        LazyRow(contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(listOf("") + categories) { name ->
                val chosen = name == active
                Surface(selected = chosen, onClick = {
                    selected = name
                    scope.launch { state.scrollToItem(0) }
                }, shape = CircleShape, color = if (chosen) colors.primary else colors.surface) {
                    Text(name.ifEmpty { "全部" }, Modifier.padding(horizontal = 14.dp, vertical = 7.dp), fontSize = 13.sp)
                }
            }
        }
        PullToRefreshBox(requested && book.refreshing, onRefresh = { requested = true; book.refresh() }) {
            LazyColumn(Modifier.fillMaxSize(), state = state, contentPadding = feedPadding,
                verticalArrangement = Arrangement.spacedBy(11.dp)) {
                if (requested) book.refreshError?.let { message -> item { Caption(message) } }
                months.forEach { (month, group) ->
                    item(key = month) {
                        Text("${month.take(4)} 年 ${month.takeLast(2)} 月", Modifier.padding(start = 3.dp, top = 6.dp), style = titleStyle)
                    }
                    items(group, key = { it.path }) { PostRow(it, open) }
                }
                if (months.isEmpty()) item { EmptyNotice("还没有文章", "刷新", book::refresh) }
            }
        }
    }
}

@Composable
fun Search(posts: List<Post>, open: (Post) -> Unit, close: () -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val keyboard = LocalFocusManager.current
    val matches = posts.filter { it.matches(query) }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { if (query.isEmpty()) focus.requestFocus() }
    Column {
        Row(Modifier.padding(start = 4.dp, end = 16.dp).height(68.dp), verticalAlignment = Alignment.CenterVertically) {
            Action(Icons.AutoMirrored.Outlined.ArrowBack, "返回", close)
            Row(Modifier.weight(1f).clip(CircleShape).background(colors.surface).padding(start = 16.dp)
                .heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                BasicTextField(query, onValueChange = {
                    query = it
                    scope.launch { list.scrollToItem(0) }
                }, modifier = Modifier.weight(1f).focusRequester(focus), singleLine = true,
                    textStyle = titleStyle.copy(color = colors.onSurface), cursorBrush = SolidColor(colors.primary),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { keyboard.clearFocus() }),
                    decorationBox = { field ->
                        Box {
                            if (query.isEmpty()) Text("搜索标题、描述或标签", color = colors.onSurfaceVariant)
                            field()
                        }
                    })
                if (query.isNotEmpty()) Action(Icons.Outlined.Close, "清空") { query = "" }
            }
        }
        LazyColumn(state = list, contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(11.dp)) {
            item { Caption("${matches.size} 篇文章") }
            items(matches, key = { it.path }) { PostRow(it, open) }
            if (matches.isEmpty()) item { EmptyNotice("没有匹配的文章", "清空搜索") { query = "" } }
        }
    }
}

@Composable
fun Saved(posts: List<Post>, open: (Post) -> Unit, browse: () -> Unit) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = feedPadding, verticalArrangement = Arrangement.spacedBy(11.dp)) {
        if (posts.isEmpty()) item { EmptyNotice("点按文章中的书签即可收藏", "浏览文章", browse) }
        items(posts, key = { it.path }) { PostRow(it, open) }
    }
}

@Composable
fun Memos(book: Notebook, active: Boolean, open: (String) -> Unit) {
    val page = book.timeline
    val list = rememberLazyListState()
    val memos = page?.memos.orEmpty()
    LaunchedEffect(active, page?.next, book.loadingMemos, book.failedMemoPage) {
        if (!active || book.loadingMemos || book.failedMemoPage != null) return@LaunchedEffect
        if (page == null) {
            book.loadMemos()
        } else if (page.next.isNotBlank()) {
            snapshotFlow { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1 }
                .first { it >= (memos.size - 4).coerceAtLeast(0) }
            book.loadMemos(more = true)
        }
    }
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = feedPadding, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        items(memos, key = { it.name }, contentType = { "memo" }) { memo ->
            MemoPreview(memo) { open(memo.name) }
        }
        item {
            Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                when {
                    book.loadingMemos -> CircularProgressIndicator()
                    book.failedMemoPage != null -> EmptyNotice("动态加载失败", "重试") {
                        book.loadMemos(more = book.failedMemoPage == true)
                    }
                    page?.next == "" && memos.isEmpty() -> Caption("暂无公开动态")
                }
            }
        }
    }
}
