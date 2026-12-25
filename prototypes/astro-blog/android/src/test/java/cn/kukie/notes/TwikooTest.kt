package cn.kukie.notes

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class TwikooTest {
    private val requests = mutableListOf<JSONObject>()
    private val client = OkHttpClient.Builder().addInterceptor { chain ->
        val buffer = Buffer()
        chain.request().body!!.writeTo(buffer)
        val data = JSONObject(buffer.readUtf8())
        requests += data
        val json = when (data.getString("event")) {
            "COMMENT_GET" -> """{"code":0,"count":2,"more":true,"data":[
                {"id":"pinned","created":1,"comment":"top","top":true},
                {"id":"parent","created":100,"comment":"first","replies":[
                    {"id":"child","created":101,"comment":"reply","nick":"someone"}
                ]}]}"""
            "GET_CONFIG" -> """{"config":{"CAPTCHA_PROVIDER":"Aliyun","ALIYUN_CAPTCHA_PREFIX":"test",
                "ALIYUN_CAPTCHA_SCENE_ID":"scene","SHOW_EMOTION":"true","IMAGE_CDN":"s3","LIMIT_LENGTH":"500"}}"""
            "UPLOAD_IMAGE" -> """{"result":{"data":{"url":"https://images.example.org/kukie(1).webp"}}}"""
            "ALIYUN_CAPTCHA_CHALLENGE" -> """{"ticket":"test-ticket","encryptedSceneId":"scene-2"}"""
            "COMMENT_SUBMIT" -> """{"code":0,"id":"posted"}"""
            else -> error("Unexpected request")
        }
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
            .code(200).message("OK").body(json.toResponseBody()).build()
    }.build()

    @Test fun replyUsesTheSamePathRootAndVerificationAsTheBlog() = runBlocking {
        val path = "/posts/cloudflare/subtrack-tutorial/"
        val service = Twikoo("https://comments.invalid/", client)
        val page = service.list(path, null)
        assertEquals(100L, page.before)
        val check = service.verification()!!
        assertEquals("scene-2", check.widget.getString("encrypted"))
        val draft = Draft("读者", "test@example.org", "**你好**", page.items.last())
        service.submit(path, "测试", draft, check, "widget-result")
        val sent = requests.last()
        assertEquals(path, sent.getString("url"))
        assertEquals(SITE + path, sent.getString("href"))
        assertEquals("child", sent.getString("pid"))
        assertEquals("parent", sent.getString("rid"))
        assertTrue(sent.getString("comment").contains("<strong>你好</strong>"))
        assertEquals("test-ticket", sent.getString("aliyunCaptchaTicket"))
        assertEquals("widget-result", sent.getString("aliyunCaptchaVerifyParam"))
    }

    @Test fun photoOnlyCommentUploadsBeforeSubmittingBothMarkdownAndHtml() = runBlocking {
        val service = Twikoo("https://comments.invalid/", client)
        val options = service.options()
        assertTrue(options.showImages && options.showEmoji)
        assertEquals(500, options.limit)
        val image = service.upload(CommentPhoto(byteArrayOf(1, 2, 3)))
        assertEquals("data:image/webp;base64,AQID", requests.last().getString("photo"))
        val draft = Draft("读者", "test@example.org", "", null, commentWebsite("example.org")!!, listOf(image))
        service.submit("/memos/?id=abc", "动态", draft, service.verification(), "widget-result")
        val sent = requests.last()
        assertEquals("/memos/?id=abc", sent.getString("url"))
        assertEquals("https://example.org/", sent.getString("link"))
        assertEquals("![图片](<$image>)", sent.getString("markdown"))
        assertTrue(sent.getString("comment").contains("<img src=\"$image\""))
        assertFalse(sent.toString().contains("base64"))
    }

    @Test fun photosPreserveGifDataAndRejectOversizeOrInvalidUploads() = runBlocking {
        val service = Twikoo("https://comments.invalid/", client)
        service.upload(CommentPhoto(byteArrayOf(71, 73, 70), gif = true))
        assertEquals("data:image/gif;base64,R0lG", requests.single().getString("photo"))
        assertTrue(runCatching { service.upload(CommentPhoto(ByteArray(MAX_PHOTO_BYTES + 1))) }.exceptionOrNull() is CommentError)
        assertTrue(runCatching { service.upload(CommentPhoto(byteArrayOf())) }.exceptionOrNull() is CommentError)
        assertEquals(1, requests.size)
    }

    @Test fun cancelledVerificationLeavesTheDiscussionUntouched() = runBlocking {
        val service = Twikoo("https://comments.invalid/", client)
        val draft = Draft("读者", "test@example.org", "回复", null)
        val verification = service.verification()!!
        val failure = runCatching { service.submit("/memos/?id=abc", "动态", draft, verification, null) }
        assertTrue(failure.isFailure)
        assertFalse(requests.any { it.getString("event") == "COMMENT_SUBMIT" })
    }
}
