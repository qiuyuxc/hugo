package cn.kukie.notes

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import java.util.Locale
import kotlin.math.roundToInt

private const val APK_MIME = "application/vnd.android.package-archive"

private fun launchInstallation(context: Context, updates: AppUpdates) {
    val allowed = context.packageManager.canRequestPackageInstalls()
    val action = installAction(allowed, updates.phase == UpdatePhase.Returned)
    try {
        when (action) {
            InstallAction.OpenSettings -> {
                updates.waitingForSettings()
                val source = Uri.fromParts("package", context.packageName, null)
                context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, source))
            }
            InstallAction.Install -> {
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.updates", updates.apk)
                val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, APK_MIME)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                context.startActivity(intent)
                updates.finishHandoff(manual = false)
            }
            InstallAction.Manual -> updates.finishHandoff(manual = true, denied = true)
        }
    } catch (_: RuntimeException) {
        updates.finishHandoff(manual = true, denied = !allowed)
    }
}

private fun megabytes(bytes: Long) = String.format(Locale.CHINA, "%.1f MB", bytes / 1048576.0)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun UpdatePrompt(updates: AppUpdates) {
    val context = LocalContext.current
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(APK_MIME), updates::export)
    if (!updates.visible) return
    var developer by rememberSaveable { mutableStateOf(false) }
    val phase = updates.phase
    val release = updates.release
    fun saveApk() {
        if (release == null) return
        updates.waitingForExport()
        try {
            save.launch(release.fileName)
        } catch (_: ActivityNotFoundException) {
            updates.exportUnavailable()
        }
    }
    LaunchedEffect(lifecycle, phase, developer) {
        // Only launch system UI from the foreground, including after a download completes while backgrounded.
        if (!developer && lifecycle == Lifecycle.State.RESUMED && (phase == UpdatePhase.RequestInstall || phase == UpdatePhase.Returned)) {
            launchInstallation(context, updates)
        }
    }
    ModalBottomSheet(onDismissRequest = updates::hide, containerColor = colors.surface,
        sheetState = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded))) {
        Column(Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp)) {
            if (developer) {
                DeveloperSettings { developer = false }
            } else {
                var titleTaps by remember { mutableIntStateOf(0) }
                val titleModifier = if (release == null || phase == UpdatePhase.Available) {
                    Modifier.clickable(interactionSource = null, indication = null) {
                        titleTaps++
                        if (titleTaps == 6) developer = true
                    }
                } else Modifier
                UpdateContent(phase, release, updates.bytes, updates.message, updates.remind,
                    modifier = titleModifier, close = updates::hide, save = ::saveApk,
                    primary = if (phase == UpdatePhase.Idle) updates::show else updates::download)
            }
        }
    }
    if (!developer && phase == UpdatePhase.Manual && release != null) {
        AlertDialog(onDismissRequest = updates::closeManual,
            title = { Text(if (updates.remind) "尚未允许安装应用" else "请手动安装更新") },
            text = {
                Text(if (updates.remind) "请开启 Kukie 笔记的安装权限。也可以保存安装包，再从文件管理器手动安装，按系统提示检查其安装权限。"
                    else "无法打开系统安装器，请保存安装包，再从文件管理器打开安装。")
            },
            confirmButton = {
                TextButton(::saveApk) { Text("保存安装包") }
            },
            dismissButton = {
                if (updates.remind) TextButton({ updates.closeManual(); updates.download() }) { Text("去设置") }
                else TextButton(updates::closeManual) { Text("稍后") }
            })
    }
}

@Composable
private fun ColumnScope.UpdateContent(
    phase: UpdatePhase, release: Release?, bytes: Long, message: String?, remind: Boolean,
    modifier: Modifier = Modifier, close: () -> Unit, save: () -> Unit, primary: () -> Unit,
) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Image(painterResource(R.drawable.kukie), null, Modifier.size(48.dp).clip(RoundedCornerShape(13.dp)))
        Column(Modifier.weight(1f).then(modifier), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text("在线更新", style = sectionStyle)
            val current = "v${BuildConfig.VERSION_NAME}"
            Caption(if (release == null) "当前版本 $current" else "$current  →  v${release.version}")
        }
        Action(Icons.Outlined.Close, "关闭", close)
    }

    // The whole panel can scroll on short screens. On taller screens only the notes scroll.
    val scroll = key(phase, message) { rememberScrollState() }
    Column(Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(scroll),
        verticalArrangement = Arrangement.spacedBy(16.dp)) {
        UpdateStatus(phase, release, bytes, message)
        if (release != null) {
            if (remind) Text("安装前请检查系统设置中「允许来自此来源的应用」是否已开启。", color = colors.secondary)
            if (release.notes.isNotBlank()) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("更新内容", style = titleStyle)
                    Text(release.notes, Modifier.heightIn(max = 144.dp).verticalScroll(rememberScrollState()),
                        color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 23.sp)
                }
            }
        }
    }

    val button = Modifier.heightIn(min = 48.dp)
    val padding = PaddingValues(horizontal = 8.dp, vertical = 12.dp)
    when (phase) {
        UpdatePhase.Available, UpdatePhase.Ready -> Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val ready = phase == UpdatePhase.Ready
            FilledTonalButton(if (ready) save else close, button.weight(1f), contentPadding = padding,
                colors = ButtonDefaults.filledTonalButtonColors(containerColor = colors.surfaceVariant, contentColor = colors.onSurface)) {
                Text(if (ready) "保存安装包" else "稍后", textAlign = TextAlign.Center)
            }
            Button(primary, button.weight(1.15f), contentPadding = padding) {
                Text(when {
                    ready -> "继续安装"
                    message != null -> "重新下载"
                    else -> "立即更新"
                }, textAlign = TextAlign.Center)
            }
        }
        UpdatePhase.Downloading -> Button(close, button.fillMaxWidth()) { Text("后台下载") }
        UpdatePhase.Idle -> if (message != null) Button(primary, button.fillMaxWidth()) { Text("重试") }
        else -> Unit
    }
}

@Composable
private fun UpdateStatus(phase: UpdatePhase, release: Release?, bytes: Long, message: String?) {
    val failed = message != null && (phase == UpdatePhase.Idle || phase == UpdatePhase.Available)
    val tint = if (failed) colors.error else colors.secondary
    val downloading = phase == UpdatePhase.Downloading && release != null
    val verifying = downloading && bytes == release.size
    val title = when {
        phase == UpdatePhase.Checking -> "正在检查更新"
        phase == UpdatePhase.Idle -> if (failed) "检查更新失败" else "已是最新版本"
        failed -> "更新未完成"
        phase == UpdatePhase.Available -> "发现新版本"
        verifying -> "正在校验安装包"
        downloading -> "正在下载"
        phase == UpdatePhase.Saving -> "正在保存安装包"
        else -> "下载完成"
    }
    val detail = when {
        message != null -> message
        release == null -> null
        downloading -> "${megabytes(bytes)} / ${megabytes(release.size)}"
        phase == UpdatePhase.Available -> "安装包大小 ${megabytes(release.size)}"
        else -> "已通过校验 · ${megabytes(release.size)}"
    }
    val wash = Brush.linearGradient(listOf(tint.copy(alpha = .13f), tint.copy(alpha = .045f)))
    Row(Modifier.fillMaxWidth().background(wash, noteShape).padding(16.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        when {
            downloading -> DownloadProgress(bytes, release.size)
            phase == UpdatePhase.Checking || phase == UpdatePhase.Saving ->
                CircularProgressIndicator(Modifier.size(32.dp), color = tint, strokeWidth = 3.dp)
            else -> {
                val icon = when {
                    failed -> Icons.Outlined.ErrorOutline
                    phase == UpdatePhase.Available -> Icons.Outlined.SystemUpdate
                    else -> Icons.Outlined.CheckCircle
                }
                Box(Modifier.size(44.dp).background(colors.surface, CircleShape), contentAlignment = Alignment.Center) {
                    Icon(icon, null, tint = tint)
                }
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(title, style = sectionStyle, color = if (failed) tint else colors.onSurface)
            if (detail != null) Text(detail, color = colors.onSurfaceVariant, fontSize = 13.sp, lineHeight = 19.sp)
        }
    }
}

@Composable
private fun DownloadProgress(received: Long, total: Long) {
    val tint = colors.secondary
    val track = tint.copy(alpha = .15f)
    Box(Modifier.size(80.dp), contentAlignment = Alignment.Center) {
        if (received == total) {
            CircularProgressIndicator(Modifier.fillMaxSize(), color = tint, strokeWidth = 6.dp, trackColor = track)
            Icon(Icons.Outlined.Shield, null, Modifier.size(30.dp), tint = tint)
        } else {
            val fraction by animateFloatAsState(received.toFloat() / total, tween(120, easing = LinearEasing), label = "下载进度")
            CircularProgressIndicator(progress = { fraction }, modifier = Modifier.fillMaxSize(),
                color = tint, strokeWidth = 6.dp, trackColor = track, strokeCap = StrokeCap.Round)
            Text("${received * 100 / total}%", Modifier.padding(horizontal = 10.dp),
                style = sectionStyle, color = tint, maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = 20.sp, stepSize = 1.sp))
        }
    }
}

private enum class Preview(val label: String, val phase: UpdatePhase) {
    Available("发现新版本", UpdatePhase.Available),
    Failed("下载失败", UpdatePhase.Available),
    Ready("下载完成", UpdatePhase.Ready),
    Downloading("预览下载弹窗", UpdatePhase.Downloading),
}

@Composable
private fun ColumnScope.DeveloperSettings(back: () -> Unit) {
    var preview by rememberSaveable { mutableStateOf<Preview?>(null) }
    var percent by rememberSaveable { mutableIntStateOf(42) }
    val selected = preview
    if (selected != null) {
        val sample = Release(version = "1.0.0", size = 22_140_000L, url = "", digest = "",
            notes = "新增文章反馈入口，可从正文末尾提交勘误。\n在「关于」中可以打开问题反馈，查询处理进度。")
        val message = if (selected == Preview.Failed) "下载失败，请检查网络和剩余空间后重试。" else null
        UpdateContent(selected.phase, sample, sample.size * percent / 100, message, remind = false,
            close = { preview = null }, save = { preview = null },
            primary = { preview = if (selected == Preview.Ready) null else Preview.Downloading })
        return
    }
    Text("开发者设置", style = sectionStyle)
    Column(Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(rememberScrollState())) {
        Caption("使用模拟安装包预览，拖到 100% 可查看校验状态。")
        Spacer(Modifier.height(12.dp))
        Text("下载进度 $percent%", style = titleStyle)
        Slider(value = percent.toFloat(), onValueChange = { percent = it.roundToInt() }, valueRange = 0f..100f)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (choice in listOf(Preview.Available, Preview.Failed, Preview.Ready)) {
                OutlinedButton({ preview = choice }) { Text(choice.label) }
            }
        }
    }
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        TextButton(back) { Text("返回在线更新") }
        Button({ preview = Preview.Downloading }) { Text(Preview.Downloading.label) }
    }
}
