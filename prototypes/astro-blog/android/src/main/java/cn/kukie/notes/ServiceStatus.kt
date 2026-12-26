package cn.kukie.notes

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.time.Instant
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject

internal enum class Health(val label: String, val summary: String, val color: Color) {
    Down("服务异常", "部分服务出现异常", Color(0xffdf545b)),
    Pending("等待确认", "部分服务状态待确认", Color(0xffd69828)),
    Unknown("暂无数据", "部分服务状态待确认", Color(0xff929ca6)),
    Maintenance("维护中", "部分服务正在维护", Color(0xff538ad1)),
    Up("运行正常", "所有服务运行正常", Color(0xff26a477)),
}

internal data class Monitor(val name: String, val health: Health, val history: List<Health>,
                            val uptime: Double?, val checkedAt: Instant?)
internal data class ServiceGroup(val name: String, val monitors: List<Monitor>)
internal data class ServiceStatus(val updatedAt: Instant, val groups: List<ServiceGroup>) {
    val count = groups.sumOf { it.monitors.size }
    val overview = groups.flatMap { it.monitors }.minOfOrNull { it.health }
}

internal fun parseStatus(data: String): ServiceStatus {
    fun health(value: String) = Health.entries.firstOrNull { it.name.equals(value, ignoreCase = true) } ?: Health.Unknown
    val root = JSONObject(data)
    val groups = root.getJSONArray("groups").objects().map { group ->
        val monitors = group.getJSONArray("monitors").objects().map { item ->
            val history = item.getJSONArray("history")
            Monitor(item.getString("name"), health(item.optString("state")),
                List(history.length()) { health(history.optString(it)) },
                item.optDouble("uptime").takeIf { it in 0.0..1.0 },
                (item.opt("checkedAt") as? String)?.let(Instant::parse))
        }
        ServiceGroup(group.getString("name"), monitors)
    }
    return ServiceStatus(Instant.parse(root.getString("updatedAt")), groups)
}

@Composable
internal fun StatusPage(book: Notebook, back: () -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var data by remember { mutableStateOf<ServiceStatus?>(null) }
    var failed by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(true) }
    var refreshing by remember { mutableStateOf(false) }
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(lifecycle, refresh) {
        val generation = refresh
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                loading = true
                try {
                    data = book.status()
                    failed = false
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    failed = true
                } finally {
                    if (generation == refresh) {
                        loading = false
                        refreshing = false
                    }
                }
                delay(60_000)
            }
        }
    }
    val status = data
    val triggerRefresh = {
        if (!loading && !refreshing) {
            refreshing = true
            refresh++
        }
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(58.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Action(Icons.AutoMirrored.Outlined.ArrowBack, "返回", back)
            Text("服务状态", Modifier.weight(1f), style = sectionStyle)
            if (loading && status == null) CircularProgressIndicator(Modifier.padding(14.dp).size(20.dp), strokeWidth = 2.dp)
        }
        RefreshBox(refreshing, onRefresh = triggerRefresh) {
            if (status == null) {
                if (failed) EmptyNotice("暂时无法读取服务状态", "重试", triggerRefresh)
            } else {
                LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item {
                        val overview = status.overview
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                            Box(Modifier.size(11.dp).background(if (failed || overview == null) Health.Unknown.color else overview.color, CircleShape))
                            Text(if (failed) "刷新失败，显示上次获取的状态" else overview?.summary ?: "暂无公开监控项", style = sectionStyle)
                        }
                        Caption("${status.count} 个监控项 · ${displayTime.format(status.updatedAt)} 获取", Modifier.padding(top = 6.dp))
                    }
                    status.groups.forEach { group ->
                        item { Text(group.name, Modifier.padding(top = 10.dp), style = titleStyle) }
                        items(group.monitors) { MonitorCard(it) }
                    }
                }
            }
        }
    }
}

@Composable
private fun MonitorCard(monitor: Monitor) {
    Surface(shape = noteShape, color = colors.surface) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(monitor.name, Modifier.weight(1f), style = titleStyle)
                Box(Modifier.size(8.dp).background(monitor.health.color, CircleShape))
                Text(monitor.health.label, Modifier.padding(start = 6.dp))
            }
            val history = monitor.history
            if (history.isNotEmpty()) {
                val description = "最近 ${history.size} 次检测，${history.count { it == Health.Up }} 次正常"
                Canvas(Modifier.fillMaxWidth().height(22.dp).semantics { contentDescription = description }) {
                    val step = size.width / history.size
                    history.forEachIndexed { index, state ->
                        drawRoundRect(state.color, Offset(index * step, 0f), Size(step * .76f, size.height), CornerRadius(3.dp.toPx()))
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                val percent = monitor.uptime?.let { String.format(Locale.CHINA, "%.2f%%", it * 100) } ?: "暂无数据"
                Caption("24 小时可用率 $percent", Modifier.weight(1f))
                monitor.checkedAt?.let { Caption("最近检测 ${displayTime.format(it).takeLast(5)}") }
            }
        }
    }
}
