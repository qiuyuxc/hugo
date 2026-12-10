import {
  feedbackEmailPattern, feedbackLimits, feedbackPageUrl, feedbackStatuses, feedbackTypes,
  receiptNumberPattern,
} from '../config/feedback.mjs';
import { mountFeedbackCap } from './feedback-cap';

interface TicketEvent {
  kind: string;
  status?: string;
  message?: string;
  createdAt: string;
}

interface LookupTicket {
  number: string;
  status: string;
  type: string;
  message: string;
  page?: string;
  createdAt: string;
  timeline: TicketEvent[];
}

const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const eventLabels: Record<string, string> = { received: '系统已收到', status: '状态更新', reply: '博主回复' };
const latestReceiptKey = 'kukie-feedback-receipt-number';

function statusLabel(status: string) {
  return Object.hasOwn(feedbackStatuses, status) ? feedbackStatuses[status as keyof typeof feedbackStatuses] : '未知状态';
}

function setTime(time: HTMLTimeElement, value: string) {
  if (typeof value !== 'string') return false;
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return false;
  time.dateTime = value;
  time.textContent = dateTime.format(date);
  return true;
}

function renderTimeline(list: HTMLOListElement, events: TicketEvent[]) {
  const items = events.flatMap(event => {
    if (!Object.hasOwn(eventLabels, event.kind)) return [];
    const row = document.createElement('li');
    row.dataset.kind = event.kind;
    const header = document.createElement('div');
    header.className = 'feedback-timeline-header';
    const title = document.createElement('strong');
    title.textContent = eventLabels[event.kind];
    header.append(title);
    if (event.kind === 'status') {
      const status = document.createElement('span');
      status.className = 'feedback-timeline-status';
      status.textContent = statusLabel(event.status ?? '');
      header.append(status);
    }
    const time = document.createElement('time');
    if (setTime(time, event.createdAt)) header.append(time);
    row.append(header);
    if (event.kind === 'reply' && event.message) {
      const reply = document.createElement('p');
      reply.textContent = event.message;
      row.append(reply);
    }
    return [row];
  });
  list.replaceChildren(...items);
}

function setResult(result: HTMLElement, text: string, state: string) {
  result.textContent = text;
  result.dataset.state = state;
}

export function mountFeedbackLookup() {
  const lookup = document.querySelector<HTMLElement>('[data-feedback-lookup-page]');
  if (!lookup) return;
  const form = lookup.querySelector<HTMLFormElement>('[data-feedback-lookup]')!;
  const number = form.elements.namedItem('number') as HTMLInputElement;
  const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const verification = form.querySelector<HTMLElement>('[data-feedback-verification]')!;
  const result = lookup.querySelector<HTMLElement>('[data-feedback-lookup-message]')!;
  const panel = lookup.querySelector<HTMLElement>('[data-feedback-history]')!;
  const heading = panel.querySelector<HTMLElement>('#feedback-history-title')!;
  const status = panel.querySelector<HTMLElement>('[data-feedback-history-status]')!;
  const receiptNumber = panel.querySelector<HTMLElement>('[data-feedback-history-number]')!;
  const typeField = panel.querySelector<HTMLElement>('[data-feedback-history-type]')!;
  const typeValue = typeField.querySelector('dd')!;
  const createdField = panel.querySelector<HTMLElement>('[data-feedback-history-created]')!;
  const createdTime = createdField.querySelector('time')!;
  const pageField = panel.querySelector<HTMLElement>('[data-feedback-history-page]')!;
  const pageLink = pageField.querySelector('a')!;
  const description = panel.querySelector<HTMLElement>('[data-feedback-history-message]')!;
  const timeline = panel.querySelector<HTMLOListElement>('[data-feedback-timeline]')!;
  const emptyTimeline = panel.querySelector<HTMLElement>('[data-feedback-timeline-empty]')!;
  const controller = new AbortController();
  const { signal } = controller;
  const captcha = mountFeedbackCap(verification, '/api/feedback', signal, true);

  try {
    const savedNumber = sessionStorage.getItem(latestReceiptKey);
    if (savedNumber && receiptNumberPattern.test(savedNumber)) number.value = savedNumber;
  } catch {}
  if (!document.documentElement.hasAttribute('data-page-transition')) lookup.dataset.lookupEntering = '';
  submit.disabled = false;
  number.addEventListener('input', () => number.removeAttribute('aria-invalid'), { signal });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const feedbackNumber = number.value.trim().toUpperCase();
    panel.hidden = true;
    if (!receiptNumberPattern.test(feedbackNumber)) {
      number.setAttribute('aria-invalid', 'true');
      setResult(result, '请检查反馈编号。', 'error');
      number.focus();
      return;
    }
    submit.disabled = true;
    number.readOnly = true;
    form.setAttribute('aria-busy', 'true');
    setResult(result, '正在准备查询…', 'pending');
    let token = '';
    let sent = false;
    let refreshCaptcha = false;
    try {
      token = await captcha.token();
      if (signal.aborted) return;
      setResult(result, '正在查询…', 'pending');
      sent = true;
      const response = await fetch(form.action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number: feedbackNumber, capToken: token }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(16_000)]),
      });
      const data = await response.json().catch(() => ({}));
      if (signal.aborted) return;
      const ticket: LookupTicket | undefined = data?.ticket;
      if (!response.ok || data?.ok !== true || !Array.isArray(ticket?.timeline) || ticket.number !== feedbackNumber) {
        refreshCaptcha = typeof data?.code === 'string' && data.code.startsWith('captcha_');
        setResult(result, typeof data?.error === 'string' ? data.error : '暂时无法查询，请稍后重试。', 'error');
        return;
      }
      status.textContent = statusLabel(ticket.status);
      status.dataset.status = ticket.status;
      receiptNumber.textContent = ticket.number;
      const type = Object.hasOwn(feedbackTypes, ticket.type) ? feedbackTypes[ticket.type as keyof typeof feedbackTypes] : '';
      typeValue.textContent = type;
      typeField.hidden = !type;
      createdField.hidden = !setTime(createdTime, ticket.createdAt);
      const relatedPage = typeof ticket.page === 'string' ? feedbackPageUrl(ticket.page, location.origin) : null;
      if (relatedPage) {
        pageLink.href = relatedPage.href;
        pageLink.textContent = relatedPage.pathname + relatedPage.search + relatedPage.hash;
      } else {
        pageLink.removeAttribute('href');
        pageLink.textContent = '';
      }
      pageField.hidden = !relatedPage;
      description.textContent = ticket.message;
      renderTimeline(timeline, ticket.timeline);
      timeline.hidden = timeline.childElementCount === 0;
      emptyTimeline.hidden = !timeline.hidden;
      setResult(result, '', '');
      panel.hidden = false;
      heading.focus();
    } catch (error) {
      if (!signal.aborted) {
        const message = !sent && error instanceof Error && !(error instanceof DOMException)
          ? error.message : '连接失败，请稍后重试。';
        setResult(result, message, 'error');
      }
    } finally {
      if (!signal.aborted) {
        form.removeAttribute('aria-busy');
        number.readOnly = false;
        submit.disabled = false;
        if (refreshCaptcha) captcha.refresh();
        else if (token) captcha.reset();
      }
    }
  }, { signal });
  document.addEventListener('astro:before-swap', () => controller.abort(), { once: true });
}

export function mountFeedback() {
  const form = document.querySelector<HTMLFormElement>('[data-feedback-form]');
  if (!form) return;
  const page = form.elements.namedItem('page') as HTMLInputElement;
  const types = [...form.querySelectorAll<HTMLInputElement>('input[name=type]')];
  const typeGroup = form.querySelector<HTMLFieldSetElement>('.feedback-types')!;
  const message = form.elements.namedItem('message') as HTMLTextAreaElement;
  const contact = form.elements.namedItem('contact') as HTMLInputElement;
  const notifyByEmail = form.elements.namedItem('notifyByEmail') as HTMLInputElement;
  const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const result = form.querySelector<HTMLElement>('[data-feedback-result]')!;
  const verification = form.querySelector<HTMLElement>('[data-feedback-verification]')!;
  const params = new URLSearchParams(location.search);
  const linkedPage = params.get('page');
  const linkedType = params.get('type');
  const controller = new AbortController();
  const { signal } = controller;
  const captcha = mountFeedbackCap(verification, form.action, signal);
  const receiptPanel = document.querySelector<HTMLElement>('[data-feedback-receipt]')!;
  const receiptTitle = receiptPanel.querySelector<HTMLElement>('h2')!;
  const receiptNumber = receiptPanel.querySelector<HTMLElement>('[data-receipt-number]')!;
  const copyResult = receiptPanel.querySelector<HTMLElement>('[data-receipt-copy-result]')!;
  let attempt: { body: string; key: string } | undefined;

  if (linkedPage && linkedPage.length <= feedbackLimits.page) {
    const url = feedbackPageUrl(linkedPage, location.origin);
    if (url) page.value = url.pathname + url.search + url.hash;
  }
  const linkedChoice = types.find(choice => choice.value === linkedType);
  if (linkedChoice) linkedChoice.checked = true;
  submit.disabled = false;

  function show(text: string, state: string) {
    setResult(result, text, state);
  }

  receiptPanel.querySelector<HTMLButtonElement>('[data-receipt-copy]')?.addEventListener('click', async () => {
    if (!receiptNumber.textContent) return;
    try {
      await navigator.clipboard.writeText(receiptNumber.textContent);
      if (!signal.aborted) setResult(copyResult, '回执已复制。', 'success');
    } catch {
      if (!signal.aborted) setResult(copyResult, '复制失败，请手动保存反馈编号。', 'error');
    }
  }, { signal });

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
    const field = target.name === 'type' ? typeGroup : target === notifyByEmail ? contact : target;
    if (field.hasAttribute('aria-invalid')) fieldError(field, '');
  }, { signal });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const pageValue = page.value.trim();
    const fieldsFromForm = new FormData(form);
    const type = fieldsFromForm.get('type');
    const payload = {
      type, message: message.value, page: pageValue, contact: contact.value, notifyByEmail: notifyByEmail.checked,
      website: fieldsFromForm.get('website'),
    };
    const fields: [HTMLElement, string][] = [
      [typeGroup, typeof type !== 'string' || !Object.hasOwn(feedbackTypes, type) ? '请选择反馈类型。' : ''],
      [message, !message.value.trim() ? '请填写问题描述。' : message.value.length > feedbackLimits.message ? '问题描述太长了。' : ''],
      [page, pageValue && (!feedbackPageUrl(pageValue, location.origin) || page.value.length > feedbackLimits.page) ? '请填写博客内的页面地址。' : ''],
      [contact, contact.value.length > feedbackLimits.contact ? '联系方式太长了。' :
        notifyByEmail.checked && !feedbackEmailPattern.test(contact.value.trim()) ? '订阅进度提醒时，请填写邮箱地址。' : ''],
    ];
    for (const [field, error] of fields) fieldError(field, error);
    const invalid = fields.find(([, error]) => error)?.[0];
    if (invalid) {
      show('', '');
      (invalid === typeGroup ? types[0] : invalid)?.focus();
      return;
    }
    submit.disabled = true;
    show('正在准备提交…', 'pending');
    let token = '';
    let sent = false;
    let refreshCaptcha = false;
    try {
      const body = JSON.stringify(payload);
      if (attempt?.body !== body) attempt = { body, key: crypto.randomUUID() };
      token = await captcha.token();
      if (signal.aborted) return;
      show('正在提交反馈…', 'pending');
      sent = true;
      const response = await fetch(form.action, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key },
        body: JSON.stringify({ ...payload, capToken: token }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(22_000)]),
      });
      const data = await response.json().catch(() => ({}));
      if (signal.aborted) return;
      const receipt = data?.receipt;
      if (response.ok && data?.ok === true && typeof receipt?.number === 'string' && receiptNumberPattern.test(receipt.number)) {
        attempt = undefined;
        if (message.value === payload.message) message.value = '';
        if (contact.value === payload.contact && notifyByEmail.checked === payload.notifyByEmail) {
          contact.value = '';
          notifyByEmail.checked = false;
        }
        receiptNumber.textContent = receipt.number;
        try { sessionStorage.setItem(latestReceiptKey, receipt.number); } catch {}
        show('', '');
        setResult(copyResult, '', '');
        receiptPanel.hidden = false;
        receiptTitle.focus();
      } else {
        refreshCaptcha = typeof data?.code === 'string' && data.code.startsWith('captcha_');
        const fallback = response.status === 429 ? '提交过于频繁，请稍后再试。' : '暂时无法送达，请稍后重试。';
        show(typeof data?.error === 'string' ? data.error : fallback, 'error');
      }
    } catch (error) {
      if (!signal.aborted) {
        const message = !sent && error instanceof Error && !(error instanceof DOMException)
          ? error.message : '连接失败，内容已保留，请稍后重试。';
        show(message, 'error');
      }
    } finally {
      if (!signal.aborted) {
        if (refreshCaptcha) captcha.refresh();
        else if (token) captcha.reset();
      }
      submit.disabled = false;
    }
  }, { signal });
  document.addEventListener('astro:before-swap', () => controller.abort(), { once: true });
}
