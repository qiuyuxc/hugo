export const privacyEnabled = import.meta.env?.KUKIE_PRIVACY_ENABLED === true;
export const consentStorageKey = 'kukie-cookie-consent';
export const consentVersion = 2;
export const consentChangeEvent = 'kukie:consent-change';

export interface ConsentPreferences extends OptionalConsent {
  version: number;
  necessary: true;
  updatedAt: string;
}

export interface OptionalConsent {
  analytics: boolean;
  comments: boolean;
  offline: boolean;
}

export const optionalConsentOff: Readonly<OptionalConsent> = {
  analytics: false,
  comments: false,
  offline: false,
};

export const optionalConsentOn: Readonly<OptionalConsent> = {
  analytics: true,
  comments: true,
  offline: true,
};

let temporaryConsent: ConsentPreferences | null = null;

export function clearTemporaryConsent() {
  temporaryConsent = null;
}

export function parseConsent(raw: string | null | undefined): ConsentPreferences | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ConsentPreferences>;
    if (value.version !== 1 && value.version !== consentVersion) return null;
    if (value.necessary !== true) return null;
    if (typeof value.comments !== 'boolean' || typeof value.offline !== 'boolean') return null;
    if (value.version === consentVersion && typeof value.analytics !== 'boolean') return null;
    return {
      version: consentVersion,
      necessary: true,
      // The old “accept all” only covered comments and offline reading.
      analytics: value.version === consentVersion && value.analytics === true,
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
  if (temporaryConsent) return temporaryConsent;
  try {
    return parseConsent(window.localStorage.getItem(consentStorageKey));
  } catch {
    return null;
  }
}

export function readOptionalConsent(): OptionalConsent {
  // Full mode applies to services without replacing the visitor's saved preferences.
  if (!privacyEnabled) return { ...optionalConsentOn };
  const consent = readConsent();
  return consent
    ? { analytics: consent.analytics, comments: consent.comments, offline: consent.offline }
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
    analytics: choice.analytics ?? current.analytics,
    comments: choice.comments ?? current.comments,
    offline: choice.offline ?? current.offline,
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(consentStorageKey, JSON.stringify(next));
      clearTemporaryConsent();
    } catch {
      temporaryConsent = next;
      // A full store can still allow removing a grant that was just revoked.
      if ((current.analytics && !next.analytics) || (current.comments && !next.comments) || (current.offline && !next.offline)) {
        try { window.localStorage.removeItem(consentStorageKey); } catch {}
      }
    }
  }
  if (!next.comments) clearCommentStorage();
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent<ConsentPreferences>(consentChangeEvent, { detail: next }));
  }
  return next;
}
