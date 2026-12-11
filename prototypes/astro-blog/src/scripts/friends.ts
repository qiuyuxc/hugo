import { copyText } from './clipboard';

export function mountFriends(signal: AbortSignal) {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy-template]')) {
    button.addEventListener('click', async () => {
      const template = document.getElementById(button.dataset.copyTemplate!) as HTMLTextAreaElement;
      const status = button.parentElement!.querySelector<HTMLElement>('[data-copy-status]')!;
      function selectTemplate() {
        if (signal.aborted) return false;
        template.focus();
        template.select();
        return true;
      }
      const copied = await copyText(template.value, selectTemplate);
      if (signal.aborted) return;
      if (copied) {
        status.textContent = '已复制，可以粘贴使用。';
        button.focus({ preventScroll: true });
      } else {
        selectTemplate();
        status.textContent = '浏览器未开放剪贴板，已选中模板，请长按或按 Ctrl+C 复制。';
      }
    }, { signal });
  }
}
