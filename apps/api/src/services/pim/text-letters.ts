/**
 * The letters of a text file (28 December 2026). A spreadsheet writes `.txt` and `.csv` in the letters of the computer it runs on:
 * Windows-1252 in most of Europe, UTF-16 as "Unicode text", UTF-8 only when asked. Read as UTF-8 without a look, every è, ü and ß
 * became "\uFFFD" and was saved like that. Pure, and without a database: the parse worker uses it.
 */
/** Windows code pages by the language a file says it is in; every other language is written with Windows-1252. */
const PAGES: Record<string, string> = { pl: 'windows-1250', cs: 'windows-1250', sk: 'windows-1250', hu: 'windows-1250', ro: 'windows-1250', sl: 'windows-1250', hr: 'windows-1250', tr: 'windows-1254', el: 'windows-1253', bg: 'windows-1251', ru: 'windows-1251', ja: 'shift_jis' }

export interface Letters { text: string; /** How the letters were read: `utf-8`, `utf-16le`, `windows-1252` … */ charset: string }
export function readLetters(bytes: Uint8Array, languageOf: (head: string) => string | undefined = () => undefined): Letters {
  const as = (charset: string, from = 0) => ({ text: new TextDecoder(charset).decode(bytes.subarray(from)), charset })
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le', 2)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be', 2)
  // UTF-16 that lost its mark: in every European text one of two bytes is zero.
  const head = bytes.subarray(0, 2048), zeros = [0, 0]
  for (let i = 0; i < head.length; i++) if (!head[i]) zeros[i % 2]++
  if (Math.max(...zeros) > head.length / 4) return as(zeros[1] > zeros[0] ? 'utf-16le' : 'utf-16be')
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), charset: 'utf-8' } } catch { /* not UTF-8 */ }
  // One damaged letter in a long UTF-8 file: read as Windows letters every è of it would become "Ã¨" and be saved. A text in Windows
  // letters hardly ever holds a pair of bytes that is a letter in UTF-8, so the many tell what it is; the damaged one stays "\uFFFD".
  const text = new TextDecoder('utf-8').decode(bytes), bad = text.match(/\uFFFD/g)?.length ?? 0, good = text.match(/[^\x00-\x7f\uFFFD]/gu)?.length ?? 0
  if (good > bad) return { text, charset: 'utf-8' }
  return as(PAGES[languageOf(Buffer.from(head).toString('latin1'))?.toLowerCase() ?? ''] ?? 'windows-1252')
}
/** The same bytes in UTF-8, for a reader that takes nothing else. Bytes that are UTF-8 already are not copied. */
export function utf8Bytes(bytes: Buffer): Buffer {
  const { text, charset } = readLetters(bytes)
  return charset === 'utf-8' ? bytes : Buffer.from(text, 'utf8')
}
