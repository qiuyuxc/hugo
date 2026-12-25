package cn.kukie.notes

import android.app.Application
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.lifecycle.SavedStateHandle
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient

private const val PENDING_PERMISSION = "pendingUpdatePermission"
private const val PENDING_EXPORT = "pendingUpdateExport"
private const val REMIND_PERMISSION = "remindUpdatePermission"

internal enum class UpdatePhase {
    Idle, Checking, Available, Downloading, RequestInstall, Settings, Returned, Ready, Manual, Saving
}

internal enum class InstallAction { Install, OpenSettings, Manual }

internal fun installAction(allowed: Boolean, returned: Boolean) = when {
    allowed -> InstallAction.Install
    returned -> InstallAction.Manual
    else -> InstallAction.OpenSettings
}

internal class AppUpdates(private val app: Application, client: OkHttpClient, private val scope: CoroutineScope,
                          private val savedState: SavedStateHandle) {
    private val store = ReleaseStore(File(app.filesDir, "updates"), client)
    private val prefs = app.getSharedPreferences("notebook", 0)
    private var promptOnResult = false
    val apk get() = store.apk
    var release by mutableStateOf(savedState.get<Release>(PENDING_PERMISSION) ?: savedState.get<Release>(PENDING_EXPORT))
        private set
    var visible by mutableStateOf(release != null)
        private set
    var phase by mutableStateOf(when {
        savedState.contains(PENDING_PERMISSION) -> UpdatePhase.Settings
        savedState.contains(PENDING_EXPORT) -> UpdatePhase.Ready
        else -> UpdatePhase.Idle
    })
        private set
    var bytes by mutableLongStateOf(0L)
        private set
    var message by mutableStateOf<String?>(null)
        private set
    var remind by mutableStateOf(prefs.getBoolean(REMIND_PERMISSION, false))
        private set

    fun onOpen() {
        if (!visible && phase != UpdatePhase.Downloading && phase != UpdatePhase.Saving) {
            promptOnResult = true
            check()
        }
    }

    fun show() {
        visible = true
        if (phase == UpdatePhase.Idle || phase == UpdatePhase.Available) check()
    }

    fun hide() {
        visible = false
        promptOnResult = false
        if (phase == UpdatePhase.RequestInstall) phase = UpdatePhase.Ready
    }

    private fun check() {
        if (phase == UpdatePhase.Checking) return
        phase = UpdatePhase.Checking
        message = null
        release = null
        scope.launch {
            try {
                val latest = withContext(Dispatchers.IO) { store.checkForUpdate() }
                release = latest
                if (latest == null) {
                    phase = UpdatePhase.Idle
                } else {
                    phase = UpdatePhase.Available
                    if (promptOnResult) visible = true
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                phase = UpdatePhase.Idle
                message = "暂时无法检查更新，请稍后重试。"
            }
        }
    }

    fun download() {
        val update = release ?: return
        if (phase != UpdatePhase.Available && phase != UpdatePhase.Ready) return
        phase = UpdatePhase.Downloading
        message = null
        bytes = 0L
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    store.prepare(update, progress = { bytes = it }, verify = { app.verifyUpdate(it, update) })
                }
                phase = if (visible) UpdatePhase.RequestInstall else UpdatePhase.Ready
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                message = if (error is InvalidApk) "安装包校验失败，请重新下载。" else "下载失败，请检查网络和剩余空间后重试。"
                phase = UpdatePhase.Available
            }
        }
    }

    fun waitingForSettings() {
        // Some devices recreate the activity while changing the installation permission.
        savedState[PENDING_PERMISSION] = release
        phase = UpdatePhase.Settings
    }

    fun onResume() {
        if (phase == UpdatePhase.Settings) phase = UpdatePhase.Returned
        if (remind && app.packageManager.canRequestPackageInstalls()) setReminder(false)
    }

    private fun setReminder(enabled: Boolean) {
        remind = enabled
        prefs.edit { putBoolean(REMIND_PERMISSION, enabled) }
    }

    fun finishHandoff(manual: Boolean, denied: Boolean = false) {
        savedState.remove<Release>(PENDING_PERMISSION)
        setReminder(denied)
        phase = if (manual) UpdatePhase.Manual else UpdatePhase.Ready
    }

    fun closeManual() {
        phase = UpdatePhase.Ready
    }

    fun waitingForExport() {
        savedState[PENDING_EXPORT] = release
        message = null
        phase = UpdatePhase.Ready
    }

    fun exportUnavailable() {
        savedState.remove<Release>(PENDING_EXPORT)
        message = "无法打开系统文件选择器，请检查文件管理器是否启用。"
    }

    fun export(destination: Uri?) {
        savedState.remove<Release>(PENDING_EXPORT)
        if (destination == null) return
        if (phase != UpdatePhase.Ready) return
        phase = UpdatePhase.Saving
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    checkNotNull(app.contentResolver.openOutputStream(destination, "wt")).use { output ->
                        apk.inputStream().use { it.copyTo(output) }
                    }
                }
                message = "安装包已保存，请在文件管理器中打开安装。"
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                message = "保存失败，请重新选择保存位置。"
            } finally {
                phase = UpdatePhase.Ready
            }
        }
    }
}
