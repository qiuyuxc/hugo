package cn.kukie.notes

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.ChevronLeft
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ImageNotSupported
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PointMode
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontLoadingStrategy
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import kotlin.math.abs
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrl

private val day = lightColorScheme(
    primary = Color(0xff373f49), onPrimary = Color.White,
    background = Color(0xfff2f5f8), onBackground = Color(0xff292e35),
    surface = Color.White, onSurface = Color(0xff292e35),
    surfaceVariant = Color(0xffeaedf0), onSurfaceVariant = Color(0xff626b76),
    outlineVariant = Color(0xffdce0e4), secondary = Color(0xff3e6288),
)
private val night = darkColorScheme(
    primary = Color(0xffefefef), onPrimary = Color(0xff111111),
    background = Color(0xff0e0e0e), onBackground = Color(0xfff2f2ef),
    surface = Color(0xff1d1d1d), onSurface = Color(0xfff2f2ef),
    surfaceVariant = Color(0xff2b2d28), onSurfaceVariant = Color(0xffadada7),
    outlineVariant = Color(0xff363632), secondary = Color(0xffa8ccec),
)
val colors: ColorScheme @Composable get() = MaterialTheme.colorScheme
val wenKai = FontFamily(Font(R.font.wenkai, loadingStrategy = FontLoadingStrategy.Async))
val sectionStyle = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 18.sp, lineHeight = 25.sp)
val titleStyle = sectionStyle.copy(fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.Medium)
val noteShape = RoundedCornerShape(18.dp)

@Composable
fun NotebookTheme(mode: ThemeMode, content: @Composable (Boolean) -> Unit) {
    val dark = when (mode) {
        ThemeMode.System -> isSystemInDarkTheme()
        ThemeMode.Dark -> true
        ThemeMode.Light -> false
    }
    MaterialTheme(colorScheme = if (dark) night else day) {
        CompositionLocalProvider(LocalContentColor provides colors.onBackground) {
            ProvideTextStyle(TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 14.sp, lineHeight = 21.sp)) {
                content(dark)
            }
        }
    }
}

fun Modifier.paper(dark: Boolean) = drawWithCache {
    val blue = if (dark) Color(0x59344763) else Color(0x65b8cce8)
    val sage = if (dark) Color(0x52203b32) else Color(0x70d8e8de)
    val dot = if (dark) Color(0x28ffffff) else Color(0x27232a34)
    val upper = Brush.radialGradient(listOf(blue, Color.Transparent), Offset(size.width * .5f, size.height * .13f), size.width * .86f)
    val lower = Brush.radialGradient(listOf(sage, Color.Transparent), Offset(size.width * .82f, size.height * .76f), size.width * .75f)
    val gap = 22.dp.toPx()
    val diameter = 1.7.dp.toPx()
    val canvasSize = size
    val points = buildList {
        var x = (canvasSize.width / 2) % gap
        while (x < canvasSize.width) {
            var y = gap / 2
            while (y < canvasSize.height) {
                add(Offset(x, y))
                y += gap
            }
            x += gap
        }
    }
    onDrawBehind {
        drawRect(upper)
        drawRect(lower)
        drawPoints(points, PointMode.Points, dot, diameter, StrokeCap.Round)
    }
}

@Composable
fun Action(icon: ImageVector, label: String, onClick: () -> Unit) {
    IconButton(onClick) { Icon(icon, label, Modifier.size(21.dp), tint = colors.onSurface) }
}

// Drag samples go straight to the layer. Only animate after the finger is lifted.
private class RefreshState : PullToRefreshState {
    private val settle = Animatable(0f)
    override var distanceFraction by mutableFloatStateOf(0f)
        private set
    override val isAnimating get() = settle.isRunning

    override suspend fun snapTo(targetValue: Float) {
        distanceFraction = targetValue
    }

    override suspend fun animateToThreshold() = moveTo(1f)
    override suspend fun animateToHidden() = moveTo(0f)

    private suspend fun moveTo(target: Float) {
        if (distanceFraction == target && !isAnimating) return
        settle.snapTo(distanceFraction)
        settle.animateTo(target, tween(160)) { distanceFraction = value }
    }
}

@Composable
internal fun RefreshBox(
    refreshing: Boolean,
    onRefresh: () -> Unit,
    content: @Composable BoxScope.() -> Unit,
) {
    val state = remember { RefreshState() }
    val threshold = 64.dp
    PullToRefreshBox(refreshing, onRefresh, Modifier.fillMaxSize(), state = state, threshold = threshold,
        indicator = {
            val spin = remember { Animatable(0f) }
            LaunchedEffect(refreshing) {
                if (refreshing) {
                    spin.animateTo(spin.value + 360f, infiniteRepeatable(tween(800, easing = LinearEasing)))
                }
            }
            Box(Modifier.align(Alignment.TopCenter).size(38.dp).graphicsLayer {
                val distance = state.distanceFraction
                val reveal = (distance * 1.6f).coerceIn(0f, 1f)
                transformOrigin = TransformOrigin(.5f, 0f)
                translationY = (threshold.toPx() - size.height) * distance
                scaleX = reveal
                scaleY = reveal
                alpha = reveal
                shape = CircleShape
                shadowElevation = 2.dp.toPx()
            }.background(colors.surface, CircleShape), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.Refresh, if (refreshing) "正在刷新" else null,
                    Modifier.size(22.dp).graphicsLayer {
                        rotationZ = state.distanceFraction.coerceAtMost(1f) * 270f + spin.value
                    }, tint = colors.secondary)
            }
        }, content = content)
}

@Composable
internal fun ScrollTopButton(visible: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    AnimatedVisibility(visible, modifier = modifier, enter = fadeIn() + scaleIn(), exit = fadeOut() + scaleOut()) {
        SmallFloatingActionButton(
            onClick = onClick,
            shape = CircleShape,
            containerColor = colors.surface,
            contentColor = colors.onSurface,
            elevation = FloatingActionButtonDefaults.elevation(defaultElevation = 4.dp),
        ) {
            Icon(Icons.Outlined.KeyboardArrowUp, "回到顶部")
        }
    }
}

@Composable
fun Avatar(size: Dp, onClick: () -> Unit) {
    Image(painterResource(R.drawable.avatar), "关于 Kukie",
        Modifier.size(size).clip(CircleShape).background(colors.surface).clickable(onClick = onClick)
            .padding(2.dp).clip(CircleShape), contentScale = ContentScale.Crop)
}

@Composable
fun Bookmark(post: Post, book: Notebook) {
    val saved = post.path in book.bookmarks
    Action(if (saved) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
        if (saved) "取消收藏" else "收藏文章") { book.toggle(post) }
}

@Composable
fun Caption(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, fontSize = 12.sp, lineHeight = 17.sp, color = colors.onSurfaceVariant)
}

@Composable
fun Tag(text: String) {
    Text(text, Modifier.clip(RoundedCornerShape(6.dp)).background(colors.surfaceVariant)
        .padding(horizontal = 6.dp, vertical = 2.dp), fontSize = 11.sp, lineHeight = 16.sp)
}

@Composable
fun Artwork(source: String, modifier: Modifier, alt: String? = null, scale: ContentScale = ContentScale.Crop,
            background: Color = colors.surfaceVariant, onLoaded: ((Size) -> Unit)? = null) {
    val remote = remember(source) {
        if (source.startsWith("content://")) source else SITE.toHttpUrl().resolve(source)?.toString()
    }
    var local by remember(source) { mutableStateOf(source.startsWith("/img/")) }
    var failed by remember(source) { mutableStateOf(false) }
    val asset = "file:///android_asset/${source.substringBefore('?').trimStart('/')}"
    if (failed) {
        Box(modifier.background(background).heightIn(min = 68.dp), contentAlignment = Alignment.Center) {
            Icon(Icons.Outlined.ImageNotSupported, "图片加载失败", tint = colors.onSurfaceVariant)
        }
        return
    }
    AsyncImage(
        model = if (local) asset else remote,
        contentDescription = alt,
        modifier = modifier.background(background),
        contentScale = scale,
        onSuccess = { onLoaded?.invoke(Size(it.result.image.width.toFloat(), it.result.image.height.toFloat())) },
        onError = { if (local) local = false else failed = true },
    )
}

@Composable
fun PhotoViewer(sources: List<String>, initialPage: Int, description: String, close: (Int) -> Unit) {
    if (sources.isEmpty()) return
    val pager = rememberPagerState(initialPage.coerceIn(sources.indices)) { sources.size }
    val scope = rememberCoroutineScope()
    val dismiss = { close(pager.currentPage.coerceIn(sources.indices)) }
    Dialog(onDismissRequest = dismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color(0xff080a0e)).safeDrawingPadding()) {
            HorizontalPager(pager, Modifier.fillMaxSize(), pageSpacing = 10.dp, beyondViewportPageCount = 1) { page ->
                ZoomablePhoto(sources[page], "$description ${page + 1}", page == pager.currentPage)
            }
            IconButton(dismiss, Modifier.align(Alignment.TopEnd).padding(10.dp)
                .background(Color.White.copy(alpha = .14f), CircleShape)) {
                Icon(Icons.Outlined.Close, "关闭图片", tint = Color.White)
            }
            if (sources.size > 1) Row(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(12.dp),
                horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                IconButton({ scope.launch { pager.animateScrollToPage(pager.currentPage - 1) } },
                    enabled = pager.canScrollBackward, colors = IconButtonDefaults.iconButtonColors(
                        contentColor = Color.White, disabledContentColor = Color.Gray, containerColor = Color.White.copy(.14f))) {
                    Icon(Icons.Outlined.ChevronLeft, "上一张")
                }
                Text("${pager.currentPage + 1} / ${sources.size}", color = Color.White, fontSize = 13.sp,
                    modifier = Modifier.background(Color.Black.copy(.55f), CircleShape).padding(horizontal = 12.dp, vertical = 4.dp))
                IconButton({ scope.launch { pager.animateScrollToPage(pager.currentPage + 1) } },
                    enabled = pager.canScrollForward, colors = IconButtonDefaults.iconButtonColors(
                        contentColor = Color.White, disabledContentColor = Color.Gray, containerColor = Color.White.copy(.14f))) {
                    Icon(Icons.Outlined.ChevronRight, "下一张")
                }
            }
        }
    }
}

@Composable
private fun ZoomablePhoto(source: String, description: String, active: Boolean) {
    var viewport by remember { mutableStateOf(IntSize.Zero) }
    var image by remember(source) { mutableStateOf(Size.Zero) }
    var zoom by remember(source, active, viewport) { mutableFloatStateOf(1f) }
    var offset by remember(source, active, viewport) { mutableStateOf(Offset.Zero) }
    fun panLimit(scale: Float): Offset {
        if (image.width <= 0 || image.height <= 0 || scale <= 1f) return Offset.Zero
        val fit = minOf(viewport.width / image.width, viewport.height / image.height)
        return Offset(((image.width * fit * scale - viewport.width) / 2).coerceAtLeast(0f),
            ((image.height * fit * scale - viewport.height) / 2).coerceAtLeast(0f))
    }
    fun transform(scale: Float, position: Offset) {
        if (image.width <= 0 || image.height <= 0) return
        zoom = scale.coerceIn(1f, 5f)
        val limit = panLimit(zoom)
        offset = Offset(position.x.coerceIn(-limit.x, limit.x), position.y.coerceIn(-limit.y, limit.y))
    }
    val gestures = rememberTransformableState { centroid, factor, pan, _ ->
        val scale = (zoom * factor).coerceIn(1f, 5f)
        val center = Offset(viewport.width / 2f, viewport.height / 2f)
        val anchor = if (centroid.isSpecified) centroid - center else Offset.Zero
        transform(scale, anchor + (offset - anchor) * (scale / zoom) + pan)
    }
    Box(Modifier.fillMaxSize().clipToBounds().onSizeChanged { viewport = it }
        .pointerInput(source, active, viewport) {
            detectTapGestures(onDoubleTap = { tap ->
                if (zoom > 1f) transform(1f, Offset.Zero)
                else transform(2.5f, (Offset(size.width / 2f, size.height / 2f) - tap) * 1.5f)
            })
        }
        .transformable(gestures, canPan = { pan ->
            // Let the pager take horizontal swipes at normal size or at the edge of a zoomed photo.
            val limit = panLimit(zoom)
            when {
                abs(pan.y) > abs(pan.x) -> limit.y > 0f
                pan.x > 0 -> offset.x < limit.x
                else -> offset.x > -limit.x
            }
        }), contentAlignment = Alignment.Center) {
        Artwork(source, Modifier.fillMaxSize().graphicsLayer {
            scaleX = zoom
            scaleY = zoom
            translationX = offset.x
            translationY = offset.y
        }, description, ContentScale.Fit, Color.Transparent) { image = it }
    }
}

@Composable
fun EmptyNotice(message: String, action: String, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(message, color = colors.onSurfaceVariant)
        Spacer(Modifier.height(12.dp))
        Button(onClick) { Text(action) }
    }
}
