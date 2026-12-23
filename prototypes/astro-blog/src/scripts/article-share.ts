import { copyText } from './clipboard';

export function mountArticleShare() {
  const dialog = document.querySelector<HTMLDialogElement>('#article-share');
  if (!dialog) return;

  const title = dialog.dataset.title!;
  const url = dialog.dataset.url!;
  const preview = dialog.querySelector('img')!;
  const download = dialog.querySelector<HTMLAnchorElement>('[data-download]')!;
  const copyImage = dialog.querySelector<HTMLButtonElement>('[data-copy-image]')!;
  const nativeShare = dialog.querySelector<HTMLButtonElement>('[data-native-share]')!;
  const loading = dialog.querySelector<HTMLElement>('[data-loading]')!;
  const status = dialog.querySelector<HTMLElement>('[data-status]')!;
  const manual = dialog.querySelector('textarea')!;
  let timer = 0;
  let rendering = false;
  let card: File | undefined;

  function notify(message: string) {
    window.clearTimeout(timer);
    status.textContent = message;
    timer = window.setTimeout(() => { status.textContent = ''; }, 3000);
  }

  async function open() {
    dialog!.showModal();
    if (card || rendering) return;
    rendering = true;
    loading.textContent = '正在生成分享卡片…';
    try {
      const { renderShareCard } = await import('./share-card');
      if (!dialog!.isConnected) return;
      const blob = await renderShareCard({
        title, url,
        site: dialog!.dataset.site!,
        byline: dialog!.dataset.byline!,
        description: document.querySelector('.article-description')?.textContent ?? '',
        cover: document.querySelector<HTMLImageElement>('.article-cover')?.src,
      });
      if (!dialog!.isConnected) return;
      card = new File([blob], download.download, { type: blob.type });
      preview.src = URL.createObjectURL(card);
      preview.hidden = false;
      loading.hidden = true;
      download.href = preview.src;
      download.removeAttribute('aria-disabled');
      copyImage.disabled = false;
    } catch {
      loading.textContent = '卡片生成失败，请重新打开或复制链接';
    } finally {
      rendering = false;
    }
  }

  async function copy(text: string, message: string) {
    manual.hidden = true;
    manual.classList.add('sr-only');
    manual.value = text;
    const copied = await copyText(text, () => {
      manual.hidden = false;
      manual.select();
      return true;
    });
    manual.hidden = copied;
    if (!copied) {
      manual.classList.remove('sr-only');
      manual.select();
    }
    notify(copied ? message : '请手动复制下方内容');
  }

  for (const trigger of document.querySelectorAll<HTMLButtonElement>('[aria-controls="article-share"]')) {
    trigger.hidden = false;
    trigger.addEventListener('click', open);
  }
  dialog.querySelector('header button')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    window.clearTimeout(timer);
    status.textContent = '';
    manual.hidden = true;
  });
  dialog.querySelector('[data-copy-link]')!.addEventListener('click', () => copy(url, '文章链接已复制'));
  dialog.querySelector('.bilibili')!.addEventListener('click', () => {
    void copy(`${title}\n${url}`, '标题和链接已复制，可粘贴到 B 站动态');
  });

  copyImage.hidden = !navigator.clipboard?.write || typeof ClipboardItem === 'undefined';
  copyImage.addEventListener('click', async () => {
    if (!card) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ [card.type]: card })]);
      notify('图片已复制');
    } catch {
      notify('复制失败，请保存图片后分享');
    }
  });

  nativeShare.hidden = !navigator.share;
  nativeShare.addEventListener('click', async () => {
    try {
      const files = card ? [card] : [];
      if (card && navigator.canShare?.({ files })) await navigator.share({ title, files });
      else await navigator.share({ title, url });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      notify('无法打开系统分享，请保存图片或复制链接');
    }
  });

  document.addEventListener('astro:before-swap', () => {
    dialog.close();
    window.clearTimeout(timer);
    if (card) URL.revokeObjectURL(preview.src);
  }, { once: true });
}
