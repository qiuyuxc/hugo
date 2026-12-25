package cn.kukie.notes

import android.annotation.SuppressLint
import android.graphics.Color
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.net.toUri
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

@Composable
internal fun Captcha(request: CaptchaRequest) {
    CaptchaDialog("captcha.html", request.verification.widget, reload = {
        request.reload()
        request.verification.widget
    }) { request.answer.complete(it) }
}

@Composable
internal fun CaptchaDialog(asset: String, initial: JSONObject?, reload: suspend () -> JSONObject?, finish: (String?) -> Unit) {
    var attempt by remember { mutableIntStateOf(0) }
    val cancel = { finish(null) }
    Dialog(onDismissRequest = cancel, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.size(384.dp), contentAlignment = Alignment.Center) {
            key(attempt) {
                var widget by remember { mutableStateOf(if (attempt == 0) initial else null) }
                var ready by remember { mutableStateOf(false) }
                var failed by remember { mutableStateOf(false) }
                if (widget == null) LaunchedEffect(Unit) {
                    val loaded = withTimeoutOrNull(20_000L) {
                        try {
                            widget = reload()
                            true
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            false
                        }
                    } ?: false
                    if (!loaded) failed = true
                    else if (widget == null) finish("") // The site can explicitly disable verification for new feedback.
                }
                if (!failed) widget?.let { config ->
                    LaunchedEffect(ready) {
                        delay(if (ready) 180_000L else 20_000L)
                        failed = true
                    }
                    CaptchaWidget(asset, config, onReady = { ready = true }, onError = { failed = true }, finish = finish)
                }
                if (!ready || failed) {
                    CaptchaNotice(failed, cancel, retry = { attempt++ })
                }
            }
        }
    }
}

@Composable
private fun CaptchaNotice(failed: Boolean, cancel: () -> Unit, retry: () -> Unit) {
    Surface(shape = noteShape, color = colors.surface) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(Modifier.padding(top = 8.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (!failed) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                Text(if (failed) "验证加载失败或已过期" else "正在加载人机验证…", style = titleStyle)
            }
            Row {
                TextButton(cancel) { Text("取消") }
                if (failed) TextButton(retry) { Text("重新验证") }
            }
        }
    }
}

// Only the provider's interactive challenge runs in this view. The form, visitor
// identity, ticket and comment stay in the native client.
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun CaptchaWidget(asset: String, config: JSONObject, onReady: () -> Unit, onError: () -> Unit, finish: (String?) -> Unit) {
    val dark = colors.surface.luminance() < .5f
    var port by remember { mutableStateOf<WebMessagePort?>(null) }
    AndroidView(
        modifier = Modifier.fillMaxSize(),
        factory = { context ->
            WebView(context).apply {
                setBackgroundColor(Color.TRANSPARENT)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.isForMainFrame

                    override fun onPageFinished(view: WebView, url: String) {
                        if (port != null || url != "$SITE/") return
                        val channel = view.createWebMessageChannel()
                        port = channel[0]
                        var finished = false
                        channel[0].setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
                            override fun onMessage(sender: WebMessagePort, message: WebMessage) {
                                if (finished || port !== channel[0]) return
                                val data = message.data.orEmpty()
                                when {
                                    data == "ready" -> onReady()
                                    data == "close" -> { finished = true; finish(null) }
                                    data.startsWith("success:") -> { finished = true; finish(data.removePrefix("success:")) }
                                    else -> { finished = true; onError() }
                                }
                            }
                        })
                        val data = JSONObject(config.toString()).put("dark", dark)
                        view.postWebMessage(WebMessage(data.toString(), arrayOf(channel[1])), SITE.toUri())
                    }
                }
                val html = context.assets.open(asset).bufferedReader().use { it.readText() }
                loadDataWithBaseURL("$SITE/", html, "text/html", "UTF-8", null)
            }
        },
        onRelease = { view ->
            port?.close()
            port = null
            view.stopLoading()
            view.destroy()
        },
    )
}
