export function isSafeHttpUrl(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeHttpUrl(raw: string | undefined | null): string {
  if (!isSafeHttpUrl(raw)) return '';
  return raw!.trim();
}
