export const consentStorageKey = 'kukie-cookie-consent';
export const consentVersion = 1;
export const consentChangeEvent = 'kukie:consent-change';

export interface ConsentPreferences {
  version: number;
  necessary: true;
  comments: boolean;
  offline: boolean;
  updatedAt: string;
}

export interface OptionalConsent {
  comments: boolean;
  offline: boolean;
}

export const optionalConsentOff: Readonly<OptionalConsent> = {
  comments: false,
  offline: false,
};

export function parseConsent(raw: string | null | undefined): ConsentPreferences | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ConsentPreferences>;
    if (value.version !== consentVersion || value.necessary !== true) return null;
    if (typeof value.comments !== 'boolean' || typeof value.offline !== 'boolean') return null;
    return {
      version: consentVersion,
      necessary: true,
      comments: value.comments,
      offline: value.offline,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function readConsent(): ConsentPreferences | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseConsent(window.localStorage.getItem(consentStorageKey));
  } catch {
    return null;
  }
}

export function readOptionalConsent(): OptionalConsent {
  const consent = readConsent();
  return consent
    ? { comments: consent.comments, offline: consent.offline }
    : { ...optionalConsentOff };
}

export function clearCommentStorage() {
  if (typeof window === 'undefined') return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith('twikoo')) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {}
}

export function saveConsent(choice: Partial<OptionalConsent>): ConsentPreferences {
  const current = readOptionalConsent();
  const next: ConsentPreferences = {
    version: consentVersion,
    necessary: true,
    comments: choice.comments ?? current.comments,
    offline: choice.offline ?? current.offline,
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(consentStorageKey, JSON.stringify(next));
    } catch {}
  }
  if (!next.comments) clearCommentStorage();
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent<ConsentPreferences>(consentChangeEvent, { detail: next }));
  }
  return next;
}
