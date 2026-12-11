export async function copyText(text: string, select: () => boolean) {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }

  try {
    return select() && document.execCommand('copy');
  } catch {
    return false;
  }
}
