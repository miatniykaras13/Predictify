export function imageUrl(origin: string, key: string | null): string | null {
  return key ? `${origin}/api/images/${encodeURIComponent(key)}` : null;
}
