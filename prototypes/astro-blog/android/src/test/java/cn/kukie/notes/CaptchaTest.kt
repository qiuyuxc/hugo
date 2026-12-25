package cn.kukie.notes

import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CaptchaTest {
    private val challenges = AtomicInteger(0)
    private val failNext = AtomicInteger(0)
    private val submitted = mutableListOf<JSONObject>()
    private val client = OkHttpClient.Builder().addInterceptor { chain ->
        val body = Buffer().let { buffer ->
            chain.request().body!!.writeTo(buffer)
            JSONObject(buffer.readUtf8())
        }
        val json = when (body.getString("event")) {
            "GET_CONFIG" -> """{"config":{"CAPTCHA_PROVIDER":"Aliyun","ALIYUN_CAPTCHA_PREFIX":"test",
                "ALIYUN_CAPTCHA_SCENE_ID":"scene"}}"""
            "ALIYUN_CAPTCHA_CHALLENGE" -> {
                if (failNext.getAndDecrement() > 0) throw IOException("offline")
                val index = challenges.incrementAndGet()
                """{"ticket":"ticket-$index","encryptedSceneId":"encrypted-$index"}"""
            }
            "COMMENT_SUBMIT" -> {
                submitted += body
                """{"code":0,"id":"posted"}"""
            }
            else -> error("Unexpected request")
        }
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
            .code(200).message("OK").body(json.toResponseBody()).build()
    }.build()

    @Test fun retryPairsFreshTicketWithProofFromRetriedWidget() = runBlocking {
        val service = Twikoo("https://comments.invalid/", client)
        val request = CaptchaRequest(service, service.verification()!!)
        assertEquals("ticket-1", request.verification.ticket)

        request.reload()
        assertEquals("ticket-2", request.verification.ticket)
        assertEquals("encrypted-2", request.verification.widget.getString("encrypted"))
        assertTrue(request.answer.complete("proof-from-attempt-2"))

        val proof = request.answer.await()
        service.submit("/posts/a/", "测试", Draft("读者", "test@example.org", "你好", null), request.verification, proof)
        val sent = submitted.single()
        assertEquals("ticket-2", sent.getString("aliyunCaptchaTicket"))
        assertEquals("proof-from-attempt-2", sent.getString("aliyunCaptchaVerifyParam"))
    }

    @Test fun failedReloadKeepsVerificationAndCancelIgnoresLateCallbacks() = runBlocking {
        val service = Twikoo("https://comments.invalid/", client)
        val request = CaptchaRequest(service, service.verification()!!)
        failNext.set(1)
        assertTrue(runCatching { request.reload() }.isFailure)
        assertEquals("ticket-1", request.verification.ticket)
        assertFalse(request.answer.isCompleted)

        assertTrue(request.answer.complete(null))
        assertFalse(request.answer.complete("late-proof"))
        assertNull(request.answer.await())
        assertTrue(submitted.isEmpty())
    }
}
