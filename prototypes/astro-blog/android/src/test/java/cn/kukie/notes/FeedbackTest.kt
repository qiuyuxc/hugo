package cn.kukie.notes

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FeedbackTest {
    private val number = "FB-0123456789AB"
    private val requests = mutableListOf<Request>()
    private var status = 200
    private var result = ""
    private val service = FeedbackService(OkHttpClient.Builder().addInterceptor { chain ->
        requests += chain.request()
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
            .code(status).message("feedback").body(result.toResponseBody()).build()
    }.build())

    private fun Request.json() = JSONObject(Buffer().also { body!!.writeTo(it) }.readUtf8())

    @Test fun articleAndGeneralFormsHaveSeparateDefaults() {
        val draft = FeedbackDraft("/posts/阅读/one+two&three/", message = "勘误")
        assertEquals("article", draft.type)
        assertNull(draft.error())
        assertEquals("", FeedbackDraft().type)
        assertNotNull(FeedbackDraft(message = "缺少类型").error())
        assertNotNull(draft.copy(notifyByEmail = true).error())
        assertNull(draft.copy(notifyByEmail = true, contact = "reader@example.org").error())
        assertNotNull(draft.copy(message = "字".repeat(2001)).error())
        assertNotNull(draft.copy(page = "https://other.test/").error())
        assertNotNull(draft.copy(page = "//other.test/").error())
    }

    @Test fun verificationLoadsTheSiteWidgetAndRequiresProofForLookup() = runBlocking {
        result = """{"endpoint":"https://cap.kukie.cn/public/","widgetURL":"https://cap.kukie.cn/assets/widget.js"}"""
        assertEquals("https://cap.kukie.cn/public/", service.verification(true)!!.getString("endpoint"))
        assertEquals("GET", requests.single().method)
        result = """{"endpoint":""}"""
        assertNull(service.verification(false))
        assertTrue(runCatching { service.verification(true) }.isFailure)
        result = """{"endpoint":"https://cap.kukie.cn/public/","widgetURL":"https://other.test/assets/widget.js"}"""
        assertTrue(runCatching { service.verification(false) }.isFailure)
    }

    @Test fun retrySendsTheOriginalKeyWithFreshVerification() = runBlocking {
        val draft = FeedbackDraft("/posts/阅读/one+two&three/", message = "一个错字", contact = "me@example.org", notifyByEmail = true)
        status = 403
        result = """{"ok":false,"error":"请重新验证"}"""
        val first = runCatching { service.submit(draft, "same-attempt-1234", "first") }
        assertEquals("请重新验证", first.exceptionOrNull()?.message)
        status = 201
        result = """{"ok":true,"receipt":{"number":"$number"}}"""
        assertEquals(number, service.submit(draft, "same-attempt-1234", "second"))
        assertEquals(listOf("first", "second"), requests.map { it.json().getString("capToken") })
        requests.forEach { request ->
            assertEquals("$SITE/api/feedback", request.url.toString())
            assertEquals(SITE, request.header("Origin"))
            assertEquals("same-attempt-1234", request.header("Idempotency-Key"))
            val body = request.json()
            assertEquals("article", body.getString("type"))
            assertEquals(draft.page, body.getString("page"))
            assertEquals(draft.message, body.getString("message"))
            assertEquals(draft.contact, body.getString("contact"))
            assertTrue(body.getBoolean("notifyByEmail"))
        }
    }

    @Test fun lookupDisplaysOnlyMatchingReceiptsAndPublicEvents() = runBlocking {
        result = """{"ok":true,"ticket":{"number":"$number","status":"resolved","message":"问题","timeline":[
            {"kind":"received"},{"kind":"internal"},{"kind":"status","status":"in_progress"},
            {"kind":"reply","message":"已更正。","createdAt":"2026-12-25T04:03:00Z"}]}}"""
        val ticket = service.lookup(number, "proof")
        assertEquals("$SITE/api/feedback/lookup", requests.single().url.toString())
        assertEquals(number, requests.single().json().getString("number"))
        assertEquals("proof", requests.single().json().getString("capToken"))
        assertEquals("已解决", ticket.status)
        assertEquals(listOf("系统已收到", "状态更新 · 处理中", "博主回复"), ticket.events.map { it.title })
        assertEquals("已更正。", ticket.events.last().reply)
        assertTrue(runCatching { service.lookup("FB-AAAAAAAAAAAA", "proof") }.isFailure)
    }
}
