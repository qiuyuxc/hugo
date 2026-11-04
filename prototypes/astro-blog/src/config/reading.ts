export const readingSettings = {
  storageKey: 'kukie-reading-size',
  defaultSize: 14,
  minSize: 14,
  maxSize: 22
} as const;

export function parseReadingSize(value: string | null) {
  const size = Number(value);
  return Number.isInteger(size) && size >= readingSettings.minSize && size <= readingSettings.maxSize
    ? size
    : readingSettings.defaultSize;
}
