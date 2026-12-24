export function courseNameKey(raw: string): string {
  return raw.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
}

/** 仅用于检索。汉字后的 C、C2 等版本可以省略，保留英文单词和学期序号（含罗马数字）。 */
export function courseNameStem(raw: string): string {
  const key = courseNameKey(raw)
  if (/[ivx]\)?$/.test(key)) return key
  return key.replace(/(?<=\p{Script=Han})(?:[a-z]\d*|\([a-z]\d*\))$/u, '')
}
