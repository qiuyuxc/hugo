package cn.kukie.notes

import java.io.File
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.node.FencedCodeBlock
import org.commonmark.node.Heading
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FeedTest {
    private val assets = File("build/generated/notebook/assets")
    private val catalog = parseCatalog(assets.resolve("api/posts.json").readText())

    @Test fun feedbackPrefillsOnlyTheSelectedArticle() {
        assertEquals("$SITE/feedback/", feedbackUrl())
        val path = "/posts/阅读/one+two&three/"
        val url = feedbackUrl(path).toHttpUrl()
        assertEquals("/feedback/", url.encodedPath)
        assertEquals("article", url.queryParameter("type"))
        assertEquals(path, url.queryParameter("page"))
    }

    @Test fun everyPublishedArticleCanBeReadOffline() {
        assertTrue(catalog.posts.isNotEmpty())
        catalog.posts.forEach { post ->
            val raw = assets.resolve(post.detail.drop(1)).readText()
            val article = post.parseArticle(raw)
            assertFalse(post.path, article.outdated)
            assertTrue(post.path, parseBlocks(article.body).isNotEmpty())
            assertTrue(post.matches(post.title))
            if (post.cover.startsWith("/img/")) {
                assertTrue(assets.resolve(post.cover.drop(1).substringBefore('?')).exists())
            }
        }
    }

    @Test fun sameDateEditsAndWrongArticleResponsesAreDetected() {
        val post = catalog.posts.first()
        val detail = JSONObject().put("path", post.path).put("body", "修改后的正文")
        assertTrue(post.parseArticle(detail.toString()).outdated)
        detail.put("path", "/posts/other/")
        assertThrows(IllegalArgumentException::class.java) { post.parseArticle(detail.toString()) }
    }

    @Test fun markdownPreservesHeadingsCodeAndTables() {
        val blocks = parseBlocks("## 一段 `代码`\n\n```sh\ndate\n```\n\n|一|二|\n|---|---|\n|甲|乙|")
        assertEquals("一段 代码", (blocks[0] as Heading).plain())
        assertEquals("date\n", (blocks[1] as FencedCodeBlock).literal)
        assertTrue(blocks[2] is TableBlock)
    }

    @Test fun timelineOnlyShowsPublicTopLevelNotesByKukie() {
        val item = JSONObject().put("name", "memos/a").put("creator", "users/kukie")
            .put("visibility", "PUBLIC").put("state", "NORMAL").put("createTime", "2026-11-01T01:02:03Z")
        val others = listOf("creator" to "users/other", "visibility" to "PRIVATE", "state" to "ARCHIVED", "parent" to "memos/p")
            .map { (field, value) -> JSONObject(item.toString()).put(field, value) }
        val data = JSONObject().put("memos", listOf(item) + others).put("nextPageToken", "page2")
        val result = parseTimeline(data.toString())
        assertEquals(1, result.memos.size)
        assertEquals("page2", result.next)
    }

    @Test fun timelineDeduplicatesAndStopsAtMissingRepeatedOrCyclicTokens() {
        fun page(next: String?, vararg names: String): Timeline {
            val items = names.map { name ->
                JSONObject().put("name", "memos/$name").put("creator", "users/kukie")
                    .put("visibility", "PUBLIC").put("state", "NORMAL").put("createTime", "2026-11-01T01:02:03Z")
            }
            return parseTimeline(JSONObject().put("memos", items).put("nextPageToken", next ?: JSONObject.NULL).toString())
        }
        val initial = page("second", "a", "a", "b")
        assertEquals(2, initial.memos.size)
        val merged = initial.append(page("third", "b", "c"), emptySet())
        assertEquals(listOf("memos/a", "memos/b", "memos/c"), merged.memos.map { it.name })
        assertEquals("third", merged.next)
        assertEquals("", merged.append(page(null), setOf("second")).next)
        assertEquals("", merged.append(page("third"), setOf("second")).next)
        assertEquals("", merged.append(page("second"), setOf("second")).next)
    }

    @Test fun statusShowsTheMostSevereServiceAndKeepsMissingDataDistinct() {
        val data = parseStatus("""{"updatedAt":"2026-12-25T05:37:00Z","groups":[{"name":"服务","monitors":[
            {"name":"主页","state":"up","history":["up","up"],"uptime":1,"checkedAt":"2026-12-25T05:36:00Z"},
            {"name":"动态","state":"unknown","history":[],"uptime":null,"checkedAt":null},
            {"name":"评论","state":"down","history":["pending","down"],"uptime":0,"checkedAt":null}
        ]}]}""")
        assertEquals(3, data.count)
        assertEquals(Health.Down, data.overview)
        val monitors = data.groups.single().monitors
        assertNull(monitors[1].uptime)
        assertNull(monitors[1].checkedAt)
        assertEquals(0.0, monitors[2].uptime!!, 0.0)
        assertEquals(listOf(Health.Pending, Health.Down), monitors[2].history)
    }

    @Test fun memoPreviewAndDetailShareTheBlogDiscussionAndGallery() {
        val timeline = parseTimeline("""{"memos":[{
            "name":"memos/abc", "creator":"users/kukie", "visibility":"PUBLIC", "state":"NORMAL",
            "createTime":"2026-12-20T00:00:00Z", "content":"**一段动态**\n\n![首图](/file/attachments/2)\n\n![截图](/file/attachments/1)",
            "attachments":[
                {"name":"attachments/1","filename":"a.png","type":"image/png"},
                {"name":"attachments/2","filename":"b.jpg","type":"image/jpeg"},
                {"name":"attachments/3","filename":"c.txt","type":"text/plain"}
            ],
            "relations":[
                {"type":"REFERENCE","memo":{"name":"memos/abc"},"relatedMemo":{"name":"memos/def"}},
                {"type":"REFERENCE","memo":{"name":"memos/other"},"relatedMemo":{"name":"memos/abc"}}
            ]
        }]}""")
        val memo = timeline.memos.single()
        assertEquals("/memos/?id=abc", memo.path)
        assertEquals("一段动态", memo.preview)
        assertEquals(listOf("$MEMOS/file/attachments/2/b.jpg", "$MEMOS/file/attachments/1/a.png"), memo.images)
        assertEquals("c.txt", memo.files.single().label)
        assertEquals("memos/def", memo.references.single())
    }
}
