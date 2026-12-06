import { feedbackLimits, feedbackPageUrl, feedbackTypes } from '../config/feedback.mjs';
import { verifyFeedbackVisitor } from './turnstile';

export function mountFeedback() {
  const form = document.querySelector<HTMLFormElement>('[data-feedback-form]');
  if (!form) return;
  const page = form.elements.namedItem('page') as HTMLInputElement;
  const types = [...form.querySelectorAll<HTMLInputElement>('input[name=type]')];
  const typeGroup = form.querySelector<HTMLFieldSetElement>('.feedback-types')!;
  const message = form.elements.namedItem('message') as HTMLTextAreaElement;
  const contact = form.elements.namedItem('contact') as HTMLInputElement;
  const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const result = form.querySelector<HTMLElement>('[data-feedback-result]')!;
  const verification = form.querySelector<HTMLElement>('[data-feedback-verification]')!;
  const params = new URLSearchParams(location.search);
  const linkedPage = params.get('page');
  const linkedType = params.get('type');
  const controller = new AbortController();
  const { signal } = controller;

  if (linkedPage && linkedPage.length <= feedbackLimits.page) {
    const url = feedbackPageUrl(linkedPage, location.origin);
    if (url) page.value = url.pathname + url.search + url.hash;
  }
  const linkedChoice = types.find(choice => choice.value === linkedType);
  if (linkedChoice) linkedChoice.checked = true;
  submit.disabled = false;

  function show(text: string, state: string) {
    result.textContent = text;
    result.dataset.state = state;
  }

  function fieldError(field: HTMLElement, text: string) {
    const hint = document.getElementById(field.getAttribute('aria-describedby')!);
    if (text) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
    if (hint) {
      hint.textContent = text;
      hint.hidden = !text;
    }
  }

  form.addEventListener('input', event => {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    const field = target.name === 'type' ? typeGroup : target;
    if (field.hasAttribute('aria-invalid')) fieldError(field, '');
  }, { signal });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const pageValue = page.value.trim();
    const payload = Object.fromEntries(new FormData(form));
    const type = payload.type;
    const fields: [HTMLElement, string][] = [
      [typeGroup, typeof type !== 'string' || !Object.hasOwn(feedbackTypes, type) ? '请选择反馈类型。' : ''],
      [message, !message.value.trim() ? '请填写问题描述。' : message.value.length > feedbackLimits.message ? '问题描述太长了。' : ''],
      [page, pageValue && (!feedbackPageUrl(pageValue, location.origin) || page.value.length > feedbackLimits.page) ? '请填写博客内的页面地址。' : ''],
      [contact, contact.value.length > feedbackLimits.contact ? '联系方式太长了。' : ''],
    ];
    for (const [field, error] of fields) fieldError(field, error);
    const invalid = fields.find(([, error]) => error)?.[0];
    if (invalid) {
      show('', '');
      (invalid === typeGroup ? types[0] : invalid)?.focus();
      return;
    }
    submit.disabled = true;
    show('正在进行安全验证…', 'pending');
    let token: string | undefined;
    try {
      token = await verifyFeedbackVisitor(verification, form.action, signal);
      if (signal.aborted) return;
      show('正在提交反馈…', 'pending');
      const response = await fetch(form.action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, 'cf-turnstile-response': token }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(22_000)]),
      });
      const data = await response.json().catch(() => ({}));
      if (signal.aborted) return;
      if (response.ok && data.ok === true) {
        if (message.value === payload.message) message.value = '';
        if (contact.value === payload.contact) contact.value = '';
        show('反馈已送达，谢谢你。', 'success');
      } else {
        const fallback = response.status === 429 ? '提交过于频繁，请稍后再试。' : '暂时无法送达，请稍后重试。';
        show(typeof data.error === 'string' ? data.error : fallback, 'error');
      }
    } catch (error) {
      if (!signal.aborted) {
        const message = !token && error instanceof Error && !(error instanceof DOMException)
          ? error.message : '连接失败，内容已保留，请稍后重试。';
        show(message, 'error');
      }
    } finally {
      submit.disabled = false;
    }
  }, { signal });
  document.addEventListener('astro:before-swap', () => controller.abort(), { once: true });
}
