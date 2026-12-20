import { copyText } from './clipboard';
import { mountFeedbackCap } from './feedback-cap';

function setResult(el: HTMLElement, text: string, state: string) {
  el.textContent = text;
  el.dataset.state = state;
}

function isValidHttpUrl(value: string) {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

type FriendDraft = Partial<Record<'name' | 'url' | 'avatar' | 'description' | 'backlinkPage' | 'note', string>>;

function pickString(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function parseFriendJson(raw: string): FriendDraft | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : trimmed).trim();
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const obj = parsed as Record<string, unknown>;
  const draft: FriendDraft = {};
  const name = pickString(obj, ['name', 'title', 'siteName', 'blog', 'site_name']);
  const url = pickString(obj, ['url', 'link', 'site', 'homepage', 'siteUrl', 'site_url']);
  const avatar = pickString(obj, ['avatar', 'icon', 'logo', 'image', 'avatarUrl', 'avatar_url']);
  const description = pickString(obj, ['description', 'desc', 'descr', 'bio', 'intro', 'summary']);
  const backlinkPage = pickString(obj, ['backlinkPage', 'backlink', 'friendsUrl', 'linksUrl', 'linksPage', 'friends_url', 'links_url']);
  const note = pickString(obj, ['note', 'remark', 'comment', 'message']);

  if (name) draft.name = name;
  if (url) draft.url = url;
  if (avatar) draft.avatar = avatar;
  if (description) draft.description = description;
  if (backlinkPage) draft.backlinkPage = backlinkPage;
  if (note) draft.note = note;

  return Object.keys(draft).length > 0 ? draft : null;
}

export function mountFriends(signal: AbortSignal) {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy-template]')) {
    button.addEventListener('click', async () => {
      const template = document.getElementById(button.dataset.copyTemplate!) as HTMLTextAreaElement;
      const status = document.querySelector<HTMLElement>('[data-copy-status]');
      function selectTemplate() {
        if (signal.aborted) return false;
        template.focus();
        template.select();
        return true;
      }
      const copied = await copyText(template.value, selectTemplate);
      if (signal.aborted) return;
      if (copied) {
        if (status) status.textContent = '已复制本站信息，可以粘贴使用。';
        button.focus({ preventScroll: true });
      } else {
        selectTemplate();
        if (status) status.textContent = '浏览器未开放剪贴板，请手动复制。';
      }
    }, { signal });
  }

  const dialog = document.querySelector<HTMLDialogElement>('[data-friend-apply-dialog]');
  const openBtn = document.querySelector<HTMLButtonElement>('[data-open-friend-apply]');
  const form = document.querySelector<HTMLFormElement>('[data-friend-apply-form]');
  if (!dialog || !openBtn || !form) return;

  const nameInput = form.elements.namedItem('name') as HTMLInputElement;
  const urlInput = form.elements.namedItem('url') as HTMLInputElement;
  const avatarInput = form.elements.namedItem('avatar') as HTMLInputElement;
  const descInput = form.elements.namedItem('description') as HTMLInputElement;
  const backlinkInput = form.elements.namedItem('backlinkPage') as HTMLInputElement;
  const noteInput = form.elements.namedItem('note') as HTMLInputElement;
  const hasBacklinkInput = form.elements.namedItem('hasBacklink') as HTMLInputElement;
  const websiteInput = form.elements.namedItem('website') as HTMLInputElement;
  const extraBox = form.querySelector<HTMLElement>('[data-friend-extra]');
  const extraToggle = form.querySelector<HTMLButtonElement>('[data-friend-extra-toggle]');
  const extraPanel = form.querySelector<HTMLElement>('[data-friend-extra-panel]');
  const importBtn = dialog.querySelector<HTMLButtonElement>('[data-friend-import-json]');
  const importStatus = dialog.querySelector<HTMLElement>('[data-friend-import-status]');
  const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const result = form.querySelector<HTMLElement>('[data-friend-apply-result]')!;
  const verification = form.querySelector<HTMLElement>('[data-friend-verification]')!;
  const receiptPanel = dialog.querySelector<HTMLElement>('[data-friend-apply-receipt]')!;
  const receiptTitle = receiptPanel.querySelector<HTMLElement>('h3')!;
  const prLink = receiptPanel.querySelector<HTMLAnchorElement>('[data-friend-pr-link]')!;

  let captcha: ReturnType<typeof mountFeedbackCap> | undefined;
  submit.disabled = false;

  function setExtraOpen(open: boolean) {
    if (!extraBox || !extraToggle || !extraPanel) return;
    extraBox.dataset.open = String(open);
    extraToggle.setAttribute('aria-expanded', String(open));
    extraPanel.inert = !open;
  }
  setExtraOpen(false);
  extraToggle?.addEventListener('click', () => {
    const next = extraBox?.dataset.open !== 'true';
    setExtraOpen(next);
    if (next) noteInput.focus({ preventScroll: true });
  }, { signal });

  const fieldMap: Record<string, HTMLInputElement> = {
    name: nameInput,
    url: urlInput,
    avatar: avatarInput,
    description: descInput,
    backlinkPage: backlinkInput,
    note: noteInput,
  };

  function fieldError(field: HTMLElement, text: string) {
    const hintId = field.getAttribute('aria-describedby');
    const hint = hintId ? document.getElementById(hintId) : null;
    if (text) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
    if (hint) {
      hint.textContent = text;
      hint.hidden = !text;
    }
  }

  function setImportStatus(text: string, state = '') {
    if (!importStatus) return;
    importStatus.textContent = text;
    importStatus.dataset.state = state;
  }

  function applyFriendJson(raw: string) {
    const draft = parseFriendJson(raw);
    if (!draft) return false;
    let filled = 0;
    for (const [key, value] of Object.entries(draft) as [keyof FriendDraft, string][]) {
      const target = fieldMap[key];
      if (!target || !value) continue;
      target.value = value;
      fieldError(target, '');
      filled++;
    }
    if (draft.note) setExtraOpen(true);
    setImportStatus(`已从 JSON 自动填入 ${filled} 项。`, 'success');
    return filled > 0;
  }

  function openDialog() {
    form!.hidden = false;
    receiptPanel.hidden = true;
    setResult(result, '', '');
    setImportStatus('');
    captcha ??= mountFeedbackCap(verification, form!.action, signal);
    if (!dialog!.open) dialog!.showModal();
    nameInput.focus();
  }

  importBtn?.addEventListener('click', async () => {
    if (!navigator.clipboard?.readText) {
      setImportStatus('浏览器不支持读取剪贴板，请直接在下方任意输入框按 Ctrl+V 粘贴 JSON。', 'error');
      nameInput.focus();
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (signal.aborted) return;
      if (!applyFriendJson(text)) {
        setImportStatus('剪贴板中未识别到有效的友链 JSON（需包含 name / url / avatar / description 等字段）。', 'error');
      }
    } catch {
      if (!signal.aborted) {
        setImportStatus('未获得剪贴板权限，请直接在下方任意输入框按 Ctrl+V 粘贴 JSON。', 'error');
        nameInput.focus();
      }
    }
  }, { signal });

  form.addEventListener('paste', event => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!text.includes('{')) return;
    if (applyFriendJson(text)) {
      event.preventDefault();
    }
  }, { signal });

  function closeDialog() {
    if (dialog!.open) dialog!.close();
  }

  openBtn.addEventListener('click', openDialog, { signal });
  for (const closeBtn of dialog.querySelectorAll<HTMLButtonElement>('[data-close-friend-apply]')) {
    closeBtn.addEventListener('click', closeDialog, { signal });
  }
  dialog.addEventListener('click', event => {
    if (event.target === dialog) closeDialog();
  }, { signal });
  signal.addEventListener('abort', () => {
    if (dialog.open) dialog.close();
  }, { once: true });

  form.addEventListener('input', event => {
    const target = event.target as HTMLElement;
    if (target.hasAttribute('aria-invalid')) fieldError(target, '');
  }, { signal });
  form.addEventListener('change', event => {
    const target = event.target as HTMLElement;
    if (target.hasAttribute('aria-invalid')) fieldError(target, '');
  }, { signal });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    receiptPanel.hidden = true;

    const payload = {
      name: nameInput.value.trim(),
      url: urlInput.value.trim(),
      avatar: avatarInput.value.trim(),
      description: descInput.value.trim(),
      backlinkPage: backlinkInput.value.trim(),
      note: noteInput.value.trim(),
      website: websiteInput.value,
    };

    const checks: [HTMLElement, string][] = [
      [nameInput, !payload.name ? '请填写站点名称。' : ''],
      [urlInput, !isValidHttpUrl(payload.url) ? '请填写有效的站点地址（支持 HTTP / HTTPS）。' : ''],
      [avatarInput, !isValidHttpUrl(payload.avatar) ? '请填写有效的头像地址（支持 HTTP / HTTPS）。' : ''],
      [descInput, !payload.description ? '请填写站点简介。' : ''],
      [backlinkInput, !isValidHttpUrl(payload.backlinkPage) ? '请填写展示本站友链的页面地址（支持 HTTP / HTTPS）。' : ''],
      [noteInput, payload.note.length > 300 ? '补充说明最多 300 字。' : ''],
      [hasBacklinkInput, !hasBacklinkInput.checked ? '请先将本站添加到你的友链页并勾选确认。' : ''],
    ];

    for (const [field, error] of checks) fieldError(field, error);
    const invalid = checks.find(([, error]) => error)?.[0];
    if (invalid) {
      if (invalid.closest('[data-friend-extra]')) setExtraOpen(true);
      setResult(result, '', '');
      invalid.focus();
      return;
    }

    submit.disabled = true;
    setResult(result, '正在准备提交…', 'pending');
    let token = '';
    let sent = false;
    let refreshCaptcha = false;

    try {
      captcha ??= mountFeedbackCap(verification, form.action, signal);
      token = await captcha.token();
      if (signal.aborted) return;
      setResult(result, '正在提交友链申请…', 'pending');
      sent = true;

      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, capToken: token }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(22_000)]),
      });
      const data = await response.json().catch(() => ({}));
      if (signal.aborted) return;

      if (response.ok && data?.ok === true && typeof data?.pr?.url === 'string') {
        form.reset();
        form.hidden = true;
        prLink.href = data.pr.url;
        prLink.textContent = `查看审批单 #${data.pr.number} →`;
        setResult(result, '', '');
        receiptPanel.hidden = false;
        receiptTitle.focus();
        return;
      }

      if (response.ok && data?.ok === true && data?.ignored === true) {
        form.reset();
        setResult(result, '申请已提交。', 'success');
        return;
      }

      if (typeof data?.field === 'string' && Object.hasOwn(fieldMap, data.field)) {
        const targetField = fieldMap[data.field];
        if (targetField.closest('[data-friend-extra]')) setExtraOpen(true);
        fieldError(targetField, typeof data.error === 'string' ? data.error : '请检查该项内容。');
      }
      if (typeof data?.pr?.url === 'string') {
        prLink.href = data.pr.url;
        prLink.textContent = `查看已有审批单 #${data.pr.number} →`;
        receiptPanel.hidden = false;
      }
      refreshCaptcha = typeof data?.code === 'string' && data.code.startsWith('captcha_');
      const fallback = response.status === 429 ? '提交过于频繁，请稍后再试。' : '暂时无法提交，请稍后重试。';
      setResult(result, typeof data?.error === 'string' ? data.error : fallback, 'error');
    } catch (error) {
      if (!signal.aborted) {
        const message = !sent && error instanceof Error && !(error instanceof DOMException)
          ? error.message
          : '连接失败，内容已保留，请稍后重试。';
        setResult(result, message, 'error');
      }
    } finally {
      if (!signal.aborted) {
        if (refreshCaptcha) captcha?.refresh();
        else if (token) captcha?.reset();
      }
      submit.disabled = false;
    }
  }, { signal });
}
