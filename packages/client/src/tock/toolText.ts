/**
 * t3code's tools never return bytes as text; Tock's history holds some that did (file_read of an image before it learnt
 * to return metadata). Such a string shows as its size, never as escaped bytes, also inside a JSON result.
 */
const looksBinary = (text: string) => {
  const sample = Math.min(text.length, 4096);
  let odd = 0;
  for (let index = 0; index < sample; index++) {
    const code = text.charCodeAt(index);
    if (code === 0) return true;
    if (code === 0xfffd || (code < 32 && code !== 9 && code !== 10 && code !== 13)) odd++;
  }
  return sample > 0 && odd / sample > 0.05;
};

const sizeOf = (text: string) => {
  const bytes = new TextEncoder().encode(text).length;
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export function presentToolText(text: string): string {
  if (looksBinary(text)) return `Binary data, ${sizeOf(text)}`;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return text;
  }
  let replaced = false;
  const walk = (part: unknown): unknown => {
    if (typeof part === "string") return looksBinary(part) ? ((replaced = true), `Binary data, ${sizeOf(part)}`) : part;
    if (Array.isArray(part)) return part.map(walk);
    return part !== null && typeof part === "object" ? Object.fromEntries(Object.entries(part).map(([key, entry]) => [key, walk(entry)])) : part;
  };
  const shown = walk(value);
  return replaced ? JSON.stringify(shown, null, 2) : text;
}
