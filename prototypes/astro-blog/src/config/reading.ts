export const readingSettings = {
  storageKey: 'kukie-reading-size',
  defaultSize: 17,
  mobileSize: 16,
  minSize: 15,
  maxSize: 24
} as const;

export function defaultReadingSize(): number {
  return typeof matchMedia === 'function' && matchMedia('(max-width: 600px)').matches
    ? readingSettings.mobileSize
    : readingSettings.defaultSize;
}

export function parseReadingSize(value: string | null, fallback: number = readingSettings.defaultSize) {
  const size = Number(value);
  return Number.isInteger(size) && size >= readingSettings.minSize && size <= readingSettings.maxSize
    ? size
    : fallback;
}
