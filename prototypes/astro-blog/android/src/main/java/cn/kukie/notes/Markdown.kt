package cn.kukie.notes

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.commonmark.ext.autolink.AutolinkExtension
import org.commonmark.ext.gfm.strikethrough.Strikethrough
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.node.*
import org.commonmark.node.Text as MarkdownText
import org.commonmark.parser.Parser

internal val parser = Parser.builder().extensions(listOf(
    TablesExtension.create(), StrikethroughExtension.create(), AutolinkExtension.create(),
)).build()

private fun Node.children() = generateSequence(firstChild) { it.next }.toList()
fun parseBlocks(markdown: String) = parser.parse(markdown).children()

fun Node.plain(): String = when (this) {
    is MarkdownText -> literal
    is Code -> literal
    is FencedCodeBlock -> literal
    is IndentedCodeBlock -> literal
    is SoftLineBreak, is HardLineBreak -> " "
    else -> children().joinToString("") { it.plain() }
}

class Links(private val base: String, private val open: (String) -> Unit) {
    fun resolve(value: String) = base.toHttpUrl().resolve(value)?.toString().orEmpty()
    fun follow(value: String) {
        val url = if (value.startsWith("mailto:")) value else resolve(value)
        if (url.isNotEmpty()) open(url)
    }
}

@Composable
fun linkHandler(base: String, posts: List<Post>, open: (Post) -> Unit): Links {
    val context = LocalContext.current
    return Links(base) { url ->
        val uri = url.toUri()
        val post = if (uri.host == "www.kukie.cn" || uri.host == "kukie.cn") {
            posts.firstOrNull { it.path.trimEnd('/') == uri.path?.trimEnd('/') }
        } else null
        if (post != null) open(post)
        else runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
            .onFailure { Toast.makeText(context, "无法打开链接", Toast.LENGTH_SHORT).show() }
    }
}

private fun AnnotatedString.Builder.inline(node: Node, links: Links, linkColor: Color, tint: Color) {
    fun children() { node.children().forEach { inline(it, links, linkColor, tint) } }
    when (node) {
        is MarkdownText -> append(node.literal)
        is HardLineBreak, is SoftLineBreak -> append('\n')
        is StrongEmphasis -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { children() }
        is Emphasis -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { children() }
        is Strikethrough -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { children() }
        is Code -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = tint)) { append(node.literal) }
        is Link -> {
            val style = SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)
            withLink(LinkAnnotation.Clickable(node.destination, TextLinkStyles(style = style)) {
                links.follow(node.destination)
            }) { children() }
        }
        is HtmlInline -> if (node.literal.startsWith("<br")) append('\n')
        else -> children()
    }
}

@Composable
private fun Prose(nodes: List<Node>, size: Int, links: Links, bold: Boolean = false) {
    val palette = colors
    val text = buildAnnotatedString {
        nodes.forEach { inline(it, links, palette.secondary, palette.surfaceVariant) }
    }
    if (text.isNotBlank()) SelectionContainer {
        Text(text, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal,
            fontSize = size.sp, lineHeight = (size * if (bold) 1.45 else 1.7).sp)
    }
}

@Composable
fun BodyImage(source: String, alt: String, links: Links) {
    val url = links.resolve(source)
    if (url.isBlank()) return
    val model = if (url.startsWith("$SITE/img/")) url.removePrefix(SITE) else url
    var expanded by remember(model) { mutableStateOf(false) }
    val description = alt.ifBlank { "文章配图" }
    Artwork(model, Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { expanded = true },
        description, ContentScale.FillWidth)
    if (expanded) PhotoViewer(listOf(model), 0, description) { expanded = false }
}

@Composable
private fun CodeBlock(text: String, language: String, size: Int) {
    val context = LocalContext.current
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.surfaceVariant)) {
        Row(Modifier.fillMaxWidth().padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Caption(language.ifBlank { "代码" }, Modifier.weight(1f))
            TextButton({
                context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("代码", text))
                Toast.makeText(context, "已复制", Toast.LENGTH_SHORT).show()
            }) { Text("复制") }
        }
        SelectionContainer {
            Text(text.trimEnd('\n'), Modifier.horizontalScroll(rememberScrollState())
                .padding(start = 14.dp, end = 14.dp, bottom = 16.dp), fontFamily = FontFamily.Monospace,
                fontSize = (size - 2).sp, lineHeight = (size * 1.5).sp, softWrap = false)
        }
    }
}

@Composable
private fun MarkdownTable(table: TableBlock, size: Int, links: Links) {
    val rows = remember(table) { table.children().flatMap { it.children() } }
    Column(Modifier.clip(RoundedCornerShape(10.dp)).horizontalScroll(rememberScrollState())) {
        rows.forEachIndexed { index, row ->
            Row(Modifier.background(if (index == 0) colors.surfaceVariant else colors.background)) {
                row.children().forEach { cell ->
                    Box(Modifier.width(158.dp).padding(10.dp)) {
                        Prose(cell.children(), size - 1, links, bold = index == 0)
                    }
                }
            }
            HorizontalDivider(Modifier.width((158 * row.children().size).dp))
        }
    }
}

@Composable
fun BlockContent(node: Node, size: Int, links: Links) {
    when (node) {
        is Heading -> Box(Modifier.padding(top = 8.dp)) {
            Prose(node.children(), size + if (node.level <= 2) 3 else 1, links, bold = true)
        }
        is FencedCodeBlock -> CodeBlock(node.literal, node.info, size)
        is IndentedCodeBlock -> CodeBlock(node.literal, "", size)
        is TableBlock -> MarkdownTable(node, size, links)
        is ThematicBreak -> HorizontalDivider()
        is ListBlock -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            node.children().forEachIndexed { index, item ->
                Row {
                    val bullet = if (node is OrderedList) "${node.markerStartNumber + index}." else "•"
                    Text(bullet, Modifier.padding(end = 9.dp), fontSize = size.sp, lineHeight = (size * 1.7).sp)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        item.children().forEach { BlockContent(it, size, links) }
                    }
                }
            }
        }
        is BlockQuote -> Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
            .background(colors.background).padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            node.children().forEach { BlockContent(it, size - 1, links) }
        }
        is Paragraph -> {
            val nodes = node.children()
            if (nodes.none { it is Image }) Prose(nodes, size, links)
            else Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                var start = 0
                nodes.forEachIndexed { index, child ->
                    if (child is Image) {
                        Prose(nodes.subList(start, index), size, links)
                        BodyImage(child.destination, child.plain(), links)
                        start = index + 1
                    }
                }
                Prose(nodes.drop(start), size, links)
            }
        }
        else -> Prose(node.children(), size, links)
    }
}
