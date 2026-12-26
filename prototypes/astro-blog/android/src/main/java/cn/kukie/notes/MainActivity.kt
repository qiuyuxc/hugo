package cn.kukie.notes

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.animation.*
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Article
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val book by viewModels<Notebook>()

    override fun onStart() {
        super.onStart()
        book.updates.onOpen()
    }

    override fun onResume() {
        super.onResume()
        book.updates.onResume()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            NotebookTheme(book.theme) { dark ->
                LaunchedEffect(dark) {
                    val style = if (dark) SystemBarStyle.dark(Color.TRANSPARENT)
                        else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                    enableEdgeToEdge(style, style)
                }
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                    Box(Modifier.matchParentSize().graphicsLayer().background(colors.background).paper(dark))
                    Box(Modifier.windowInsetsPadding(WindowInsets.safeDrawing).widthIn(max = 720.dp).fillMaxSize()) {
                        Library(book)
                    }
                }
                UpdatePrompt(book.updates)
            }
        }
    }
}

private enum class Tab(val label: String, val icon: ImageVector) {
    Home("首页", Icons.Outlined.Home),
    Posts("文章", Icons.AutoMirrored.Outlined.Article),
    Memos("动态", Icons.Outlined.Forum),
    Saved("收藏", Icons.Outlined.BookmarkBorder),
}

@Composable
private fun Library(book: Notebook) {
    val catalog = book.catalog
    if (catalog == null) {
        if (book.refreshing) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        else EmptyNotice("文章列表加载失败", "重试", book::refresh)
        return
    }
    val pager = rememberPagerState { Tab.entries.size }
    val scope = rememberCoroutineScope()
    var scrollTopRequest by rememberSaveable { mutableIntStateOf(0) }
    var scrollTopTab by rememberSaveable { mutableIntStateOf(Tab.Home.ordinal) }
    var catalogRefreshTab by rememberSaveable { mutableIntStateOf(-1) }
    val choose: (Tab) -> Unit = { destination ->
        scrollTopTab = destination.ordinal
        scrollTopRequest++
        scope.launch { pager.animateScrollToPage(destination.ordinal, animationSpec = tween(260)) }
    }
    LaunchedEffect(pager) {
        snapshotFlow { pager.isScrollInProgress }
            .drop(1)
            .collect { scrolling ->
                if (!scrolling && scrollTopTab != pager.currentPage) {
                    scrollTopTab = pager.currentPage
                    scrollTopRequest++
                }
            }
    }
    var appearance by rememberSaveable { mutableStateOf(false) }
    var history by rememberSaveable { mutableStateOf<List<String>>(emptyList()) }
    val positions = rememberSaveableStateHolder()
    fun push(path: String) {
        if (path != history.lastOrNull()) history = history + path
    }
    val open: (Post) -> Unit = { push(it.path) }
    val about = { push("/about/") }
    val feedback = { push("/feedback/") }
    val back = {
        if (history.lastOrNull() == "/search/") positions.removeState("search")
        history = history.dropLast(1)
    }
    BackHandler(history.isNotEmpty() || pager.currentPage != Tab.Home.ordinal) {
        if (history.isNotEmpty()) back() else choose(Tab.Home)
    }
    AnimatedContent(history, modifier = Modifier.fillMaxSize(), label = "页面切换", transitionSpec = {
        val forward = targetState.size > initialState.size
        val enter = slideInHorizontally(tween(310)) { if (forward) it else -it / 4 } + fadeIn(tween(210))
        val exit = slideOutHorizontally(tween(290)) { if (forward) -it / 4 else it } + fadeOut(tween(220))
        (enter togetherWith exit).apply { targetContentZIndex = if (forward) 1f else -1f }
    }) { stack ->
        val path = stack.lastOrNull()
        val article = catalog.posts.firstOrNull { it.path == path }
        when {
            path == "/about/" -> About(catalog.about, back, open, catalog.posts, { push("/status/") }, feedback, book.updates::show)
            path == "/status/" -> StatusPage(book, back)
            path == "/feedback/" -> {
                val source = stack.getOrNull(stack.lastIndex - 1)?.takeIf { it.startsWith("/posts/") }
                FeedbackPage(book.feedback, source, back)
            }
            path == "/search/" -> positions.SaveableStateProvider("search") { Search(catalog.posts, open, back) }
            path?.startsWith("memos/") == true -> MemoDetail(path, book, back, open, ::push)
            article != null -> Reader(article, book, back, open, feedback) { appearance = true }
            path != null -> EmptyNotice("这篇文章已下线", "返回", back)
            else -> Column(Modifier.fillMaxSize()) {
                val tab = Tab.entries[pager.currentPage]
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp).height(58.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Avatar(36.dp, about)
                    Spacer(Modifier.width(9.dp))
                    AnimatedContent(tab, modifier = Modifier.weight(1f), label = "栏目标题") { page ->
                        if (page == Tab.Home) Text("kukie.", style = sectionStyle, fontFamily = wenKai,
                            fontSize = 24.sp, letterSpacing = (-1).sp)
                        else Text(page.label, style = sectionStyle)
                    }
                    if (tab == Tab.Home) Action(Icons.Outlined.MonitorHeart, "服务状态") { push("/status/") }
                    if (tab != Tab.Memos) Action(Icons.Outlined.Search, "搜索文章") { push("/search/") }
                    Action(Icons.Outlined.Contrast, "外观与阅读") { appearance = true }
                }
                Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                    HorizontalPager(pager, Modifier.fillMaxSize(), beyondViewportPageCount = 1,
                        verticalAlignment = Alignment.Top) { index ->
                        val page = Tab.entries[index]
                        positions.SaveableStateProvider(page.name) {
                            val scrollTop = scrollTopRequest.takeIf { scrollTopTab == index }
                            val refreshCatalog = {
                                catalogRefreshTab = index
                                book.refresh()
                            }
                            when (page) {
                                Tab.Home -> Home(catalog.posts, book, open,
                                    active = pager.settledPage == index && !pager.isScrollInProgress && !appearance,
                                    scrollTopRequest = scrollTop, requested = catalogRefreshTab == index,
                                    onRefresh = refreshCatalog) { choose(Tab.Posts) }
                                Tab.Posts -> Posts(catalog.posts, book, open, scrollTop,
                                    requested = catalogRefreshTab == index, onRefresh = refreshCatalog)
                                Tab.Memos -> Memos(book, pager.settledPage == index, ::push, scrollTop)
                                Tab.Saved -> Saved(catalog.posts.filter { it.path in book.bookmarks }, open,
                                    { choose(Tab.Posts) }, scrollTop)
                            }
                        }
                    }
                    Navigation(pager, choose)
                }
            }
        }
    }
    if (appearance) Appearance(book) { appearance = false }
}

@Composable
private fun Navigation(pager: PagerState, choose: (Tab) -> Unit) {
    val indicator = colors.secondary.copy(alpha = .14f)
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val select by rememberUpdatedState(choose)
    Row(Modifier.padding(horizontal = 18.dp, vertical = 10.dp).widthIn(max = 448.dp).fillMaxWidth()
        .shadow(6.dp, CircleShape, clip = false).clip(CircleShape)
        .background(colors.surface).border(1.dp, colors.outlineVariant, CircleShape)
        .padding(5.dp).selectableGroup()
        .drawBehind {
            val width = size.width / Tab.entries.size
            val progress = pager.currentPage + pager.currentPageOffsetFraction
            val left = if (rtl) Tab.entries.lastIndex - progress else progress
            drawRoundRect(indicator, Offset(width * left, 0f), Size(width, size.height), CornerRadius(size.height / 2))
        }
        .pointerInput(pager, rtl) {
            var last = -1
            detectHorizontalDragGestures(onDragStart = { last = pager.currentPage }) { change, _ ->
                val x = if (rtl) size.width - change.position.x else change.position.x
                val index = (x * Tab.entries.size / size.width).toInt().coerceIn(Tab.entries.indices)
                if (index != last) {
                    last = index
                    select(Tab.entries[index])
                }
            }
        }) {
        Tab.entries.forEach { tab ->
            val active = pager.currentPage == tab.ordinal
            val tint by animateColorAsState(if (active) colors.secondary else colors.onSurfaceVariant,
                tween(130), label = "导航颜色")
            Row(Modifier.weight(1f).heightIn(min = 48.dp).clip(CircleShape)
                .selectable(active, role = Role.Tab) { choose(tab) },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Icon(tab.icon, null, Modifier.size(19.dp), tint = tint)
                Spacer(Modifier.width(4.dp))
                Text(tab.label, color = tint, fontSize = 13.sp, maxLines = 1, fontWeight = FontWeight.Medium)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Appearance(book: Notebook, close: () -> Unit) {
    ModalBottomSheet(onDismissRequest = close, containerColor = colors.surface) {
        Column(Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, bottom = 24.dp)) {
            Text("外观与阅读", style = sectionStyle)
            Spacer(Modifier.height(20.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ThemeMode.entries.forEach { option ->
                    val active = book.theme == option
                    Box(Modifier.weight(1f).heightIn(min = 48.dp).clip(noteShape)
                        .background(if (active) colors.primary else colors.surfaceVariant)
                        .selectable(active, role = Role.RadioButton) { book.changeTheme(option) },
                        contentAlignment = Alignment.Center) {
                        Text(option.label, fontSize = 14.sp, color = if (active) colors.onPrimary else colors.onSurface)
                    }
                }
            }
            Spacer(Modifier.height(18.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("正文字号", Modifier.weight(1f), style = titleStyle)
                IconButton({ book.resize(book.fontSize - 1) }, enabled = book.fontSize > 13) {
                    Icon(Icons.Outlined.Remove, "减小字号")
                }
                Text(book.fontSize.toString(), fontSize = 14.sp)
                IconButton({ book.resize(book.fontSize + 1) }, enabled = book.fontSize < 24) {
                    Icon(Icons.Outlined.Add, "增大字号")
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("正文使用霞鹜文楷", Modifier.weight(1f), style = titleStyle)
                Switch(checked = book.useWenKai, onCheckedChange = book::changeTypeface)
            }
            Spacer(Modifier.height(10.dp))
            Text("在代码与日常之间，保留一处安静记录想法的自留地。",
                Modifier.fillMaxWidth().clip(noteShape).background(colors.surfaceVariant).padding(16.dp),
                fontFamily = if (book.useWenKai) wenKai else FontFamily.SansSerif,
                fontSize = book.fontSize.sp, lineHeight = (book.fontSize * 1.7).sp)
        }
    }
}
