package cn.kukie.notes

import android.content.Context
import android.graphics.Bitmap
import android.os.Build
import androidx.core.graphics.scale
import androidx.core.net.toUri
import coil3.imageLoader
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.size.Precision
import coil3.size.Scale
import coil3.toBitmap
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okio.buffer
import okio.source

// Match the blog uploader: keep animated GIFs intact, resize other images before encoding.
internal suspend fun prepareCommentPhoto(context: Context, source: String): CommentPhoto = withContext(Dispatchers.IO) {
    val uri = source.toUri()
    val resolver = context.contentResolver
    if (uri.scheme != "content") throw CommentError("请从相册重新选择图片。")
    if (resolver.getType(uri) == "image/gif") {
        val stream = resolver.openInputStream(uri) ?: throw CommentError("无法读取动图，请重新选择。")
        return@withContext stream.source().buffer().use { input ->
            if (input.request(MAX_PHOTO_BYTES + 1L)) throw CommentError("动图不能超过 10 MB。")
            CommentPhoto(input.readByteArray(), gif = true)
        }
    }
    val request = ImageRequest.Builder(context).data(uri).size(1920, 1920)
        .scale(Scale.FIT).precision(Precision.INEXACT).allowHardware(false)
        .memoryCachePolicy(CachePolicy.DISABLED).build()
    val result = context.imageLoader.execute(request) as? SuccessResult
        ?: throw CommentError("无法读取图片，请重新选择。")
    val bitmap = result.image.toBitmap()
    val longest = maxOf(bitmap.width, bitmap.height)
    val scaled = if (longest <= 1920) bitmap else bitmap.scale(
        (bitmap.width * 1920 / longest).coerceAtLeast(1), (bitmap.height * 1920 / longest).coerceAtLeast(1), true)
    @Suppress("DEPRECATION")
    val format = if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
    val output = ByteArrayOutputStream()
    if (!scaled.compress(format, 80, output)) throw CommentError("图片压缩失败，请重新选择。")
    CommentPhoto(output.toByteArray())
}
