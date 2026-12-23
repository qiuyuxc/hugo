import { encode } from 'uqr';

interface ShareCard {
  title: string;
  description: string;
  cover?: string;
  url: string;
  site: string;
  byline: string;
}

const width = 1200;
const padding = 64;
const textWidth = width - 2 * padding;
const words = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });

async function loadImage(src?: string) {
  if (!src) return;
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  const timeout = window.setTimeout(() => image.removeAttribute('src'), 4000);
  try {
    await image.decode();
    return image;
  } catch {
    // A missing cover or a remote image without CORS can be omitted from the card.
    return;
  } finally {
    window.clearTimeout(timeout);
  }
}

function wrapText(ctx: CanvasRenderingContext2D, text: string) {
  const lines: string[] = [];
  const tokens: string[] = [];
  for (const { segment } of words.segment(text.trim().replace(/\s+/gu, ' '))) {
    if (tokens.length && /^[，。？！、：；）”》,.!?]/u.test(segment)) {
      tokens[tokens.length - 1] += segment;
    } else if (segment.length > 12 && ctx.measureText(segment).width > textWidth) {
      for (const part of graphemes.segment(segment)) tokens.push(part.segment);
    } else {
      tokens.push(segment);
    }
  }

  let line = '';
  for (const token of tokens) {
    if (line && ctx.measureText((line + token).trimEnd()).width > textWidth) {
      if (lines.length === 2) {
        const end = line.search(/[。？！][^。？！]*$/u);
        if (end >= line.length / 3) {
          line = line.slice(0, end + 1);
          break;
        }
        const parts = Array.from(graphemes.segment(line), part => part.segment);
        while (parts.length && ctx.measureText(parts.join('') + '…').width > textWidth) parts.pop();
        line = parts.join('').trimEnd() + '…';
        break;
      }
      lines.push(line.trimEnd());
      line = '';
    }
    line += line ? token : token.trimStart();
  }
  if (line) lines.push(line);
  return lines;
}

function drawQr(ctx: CanvasRenderingContext2D, url: string, centerY: number) {
  const { size, data } = encode(url, { ecc: 'M', border: 4 });
  // Integer module widths keep the code sharp in the exported PNG.
  const unit = Math.max(1, Math.floor(226 / size));
  const side = size * unit;
  const left = width - padding - side;
  const top = Math.round(centerY - side / 2);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.roundRect(left, top, side, side, 18);
  ctx.fill();
  ctx.fillStyle = '#1d293c';
  data.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) ctx.fillRect(left + x * unit, top + y * unit, unit, unit);
  }));
}

export async function renderShareCard(article: ShareCard) {
  const font = getComputedStyle(document.documentElement).fontFamily;
  let titleFont = `bold 68px ${font}`;
  const bodyFont = `44px ${font}`;
  const [cover, avatar] = await Promise.all([
    loadImage(article.cover),
    loadImage('/hero/share-avatar.jpg'),
    document.fonts.load(bodyFont, [article.title, article.description, article.site, article.byline, '…'].join(' ')).catch(() => {}),
  ]);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建分享图片');
  ctx.font = titleFont;
  let title = wrapText(ctx, article.title);
  if (title.length > 2) {
    titleFont = `bold 60px ${font}`;
    ctx.font = titleFont;
    title = wrapText(ctx, article.title);
  }
  ctx.font = bodyFont;
  const description = wrapText(ctx, article.description);
  const photoHeight = cover ? Math.min(800, Math.round(width * cover.naturalHeight / cover.naturalWidth)) : 0;
  const headingY = photoHeight + 58;
  const descriptionY = headingY + title.length * 90 + (description.length ? 24 : 0);
  const dividerY = descriptionY + description.length * 68 + 48;
  canvas.width = width;
  canvas.height = dividerY + 292;

  const paper = ctx.createLinearGradient(0, photoHeight, width, canvas.height);
  paper.addColorStop(0, '#ffffff');
  paper.addColorStop(1, '#eaf1fb');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, canvas.height);
  if (cover) {
    const cropHeight = photoHeight * cover.naturalWidth / width;
    ctx.drawImage(cover, 0, (cover.naturalHeight - cropHeight) / 2, cover.naturalWidth, cropHeight, 0, 0, width, photoHeight);
  }
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#242d3b';
  ctx.font = titleFont;
  title.forEach((line, i) => ctx.fillText(line, padding, headingY + 45 + i * 90, textWidth));
  ctx.fillStyle = '#525f73';
  ctx.font = bodyFont;
  description.forEach((line, i) => ctx.fillText(line, padding, descriptionY + 34 + i * 68, textWidth));
  ctx.fillStyle = '#d7dfeb';
  ctx.fillRect(padding, dividerY, textWidth, 2);

  const footerY = dividerY + 146;
  if (avatar) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(padding + 68, footerY, 68, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(avatar, padding, footerY - 68, 136, 136);
    ctx.restore();
  }
  const siteX = avatar ? padding + 168 : padding;
  ctx.fillStyle = '#283549';
  ctx.font = `bold 48px ${font}`;
  ctx.fillText(article.site, siteX, footerY - 32);
  ctx.fillStyle = '#5d6c82';
  ctx.font = `38px ${font}`;
  ctx.fillText(article.byline, siteX, footerY + 36);
  drawQr(ctx, article.url, footerY);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法导出分享图片')), 'image/png');
  });
}
