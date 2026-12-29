/**
 * The words of a PDF, page by page, without any outside service: enough to read a certificate that a test house wrote on a
 * computer. A scanned paper is a picture and has no words; then the answer is empty and a person types.
 */
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, type PDFObject } from 'pdf-lib'

const MAX_PAGES = 12, MAX_CHARS = 60_000
type Decode = (bytes: number[]) => string

const latin1: Decode = (bytes) => Buffer.from(bytes).toString('latin1').replace(/[\x80-\x9f]/g, (c) => ({ '\x80': '€', '\x92': '’', '\x91': '‘', '\x93': '“', '\x94': '”', '\x96': '–', '\x97': '—', '\x85': '…' })[c] ?? ' ')
const hexText = (hex: string) => { const clean = hex.replace(/\s/g, ''); let out = ''; for (let i = 0; i + 4 <= clean.length; i += 4) out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16)); return out }
/** A font's own table from its codes to letters (ToUnicode). */
function tableOf(cmap: string): Decode {
  const map = new Map<number, string>(), space = /begincodespacerange\s*<([0-9A-Fa-f\s]+)>/.exec(cmap), width = space ? Math.max(1, space[1].replace(/\s/g, '').length / 2) : 2
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of block[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g)) map.set(parseInt(m[1], 16), hexText(m[2]))
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f\s]+)>|\[([^\]]*)\])/g)) {
    const from = parseInt(m[1], 16), to = Math.min(parseInt(m[2], 16), from + 65_535)
    if (m[4] !== undefined) { [...m[4].matchAll(/<([0-9A-Fa-f\s]+)>/g)].forEach((x, i) => map.set(from + i, hexText(x[1]))); continue }
    const first = hexText(m[3]); for (let c = from; c <= to; c++) map.set(c, first.slice(0, -1) + String.fromCharCode(first.charCodeAt(first.length - 1) + c - from))
  }
  return (bytes) => { let out = ''; for (let i = 0; i + width <= bytes.length; i += width) { let code = 0; for (let k = 0; k < width; k++) code = code * 256 + bytes[i + k]; out += map.get(code) ?? '' } return out }
}
const bytesOf = (stream: PDFObject | undefined): string => (stream instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1') : '')

function fontsOf(resources: PDFDict | undefined): Map<string, Decode> {
  const out = new Map<string, Decode>(), fonts = resources?.lookupMaybe(PDFName.of('Font'), PDFDict)
  for (const [name] of fonts?.entries() ?? []) {
    const font = fonts!.lookupMaybe(name, PDFDict), table = font?.lookup(PDFName.of('ToUnicode'))
    out.set(name.asString().slice(1), table instanceof PDFRawStream ? tableOf(bytesOf(table)) : latin1)
  }
  return out
}
/** Reads the drawing orders of one page: which font, which letters, and where a new line begins. */
function readOrders(content: string, resources: PDFDict | undefined, deep = 0): string {
  const fonts = fontsOf(resources), forms = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict)
  let out = '', decode: Decode = latin1, lastY: number | null = null, stack: Array<string | number | number[] | Array<number | number[]>> = [], i = 0
  const line = () => { if (out && !out.endsWith('\n')) out += '\n' }, gap = () => { if (out && !/\s$/.test(out)) out += ' ' }
  const string = (): number[] => {
    const bytes: number[] = []; let depth = 1; i++
    for (; i < content.length; i++) {
      const c = content[i]
      if (c === '\\') { const n = content[++i], octal = /^[0-7]{1,3}/.exec(content.slice(i, i + 3)); if (octal) { bytes.push(parseInt(octal[0], 8) & 255); i += octal[0].length - 1 } else if (n !== '\n' && n !== '\r') bytes.push(({ n: 10, r: 13, t: 9, b: 8, f: 12 } as Record<string, number>)[n] ?? n.charCodeAt(0)); continue }
      if (c === '(') depth++
      if (c === ')' && --depth === 0) { i++; break }
      bytes.push(c.charCodeAt(0))
    }
    return bytes
  }
  const hex = (): number[] => { const end = content.indexOf('>', i), clean = content.slice(i + 1, end).replace(/\s/g, ''); i = end + 1; const padded = clean.length % 2 ? `${clean}0` : clean; return padded.match(/../g)?.map((x) => parseInt(x, 16)) ?? [] }
  while (i < content.length && out.length < MAX_CHARS) {
    const c = content[i]
    if (/\s/.test(c)) { i++; continue }
    if (c === '%') { while (i < content.length && content[i] !== '\n' && content[i] !== '\r') i++; continue }
    if (c === '(') { stack.push(string()); continue }
    if (c === '<' && content[i + 1] !== '<') { stack.push(hex()); continue }
    if (c === '<' || c === '>') { i += content[i + 1] === c ? 2 : 1; continue }
    if (c === '[') { const list: Array<number | number[]> = []; i++; while (i < content.length && content[i] !== ']') { if (content[i] === '(') list.push(string()); else if (content[i] === '<') list.push(hex()); else { const n = /^[-+.\d]+/.exec(content.slice(i, i + 24)); if (n) { list.push(Number(n[0])); i += n[0].length } else i++ } } i++; stack.push(list); continue }
    const word = /^[^\s()<>[\]{}%]+/.exec(content.slice(i, i + 200))?.[0]
    if (!word) { i++; continue }
    i += word.length
    if (/^[-+]?[\d.]+$/.test(word)) { stack.push(Number(word)); continue }
    if (word.startsWith('/')) { stack.push(word.slice(1)); continue }
    const top = stack[stack.length - 1], num = (k: number) => Number(stack[stack.length - k] ?? 0)
    if (word === 'Tf') decode = fonts.get(String(stack[stack.length - 2])) ?? latin1
    else if (word === 'Tj' || word === "'" || word === '"') { if (word !== 'Tj') line(); if (Array.isArray(top)) out += decode(top as number[]) }
    else if (word === 'TJ' && Array.isArray(top)) for (const part of top) { if (Array.isArray(part)) out += decode(part); else if (part < -180) gap() }
    else if (word === 'Td' || word === 'TD') { if (Math.abs(num(1)) > 1) line(); else gap() }
    else if (word === 'T*') line()
    else if (word === 'Tm') { const y = num(1); if (lastY !== null && Math.abs(y - lastY) > 1) line(); else gap(); lastY = y }
    else if (word === 'BT') gap()
    else if (word === 'BI') { const end = content.indexOf('EI', i); i = end < 0 ? content.length : end + 2 }
    else if (word === 'Do' && deep < 3) { const form = forms?.lookup(PDFName.of(String(top))); if (form instanceof PDFRawStream && form.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Form')) { line(); out += readOrders(bytesOf(form), form.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resources, deep + 1); line() } }
    stack = []
  }
  return out
}

/** The words and the number of pages; null = this is no PDF that opens. */
export async function pdfText(bytes: Buffer): Promise<{ text: string; pages: number } | null> {
  let doc: PDFDocument
  try { doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }) } catch { return null }
  const pages = doc.getPages(), out: string[] = []
  for (const page of pages.slice(0, MAX_PAGES)) {
    try {
      const contents = page.node.Contents(), streams = contents instanceof PDFArray ? contents.asArray().map((x) => (x instanceof PDFRef ? doc.context.lookup(x) : x)) : [contents]
      out.push(readOrders(streams.map((s) => bytesOf(s as PDFObject)).join('\n'), page.node.Resources()))
    } catch { /* one broken page takes nothing from the others */ }
  }
  return { text: out.join('\n').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_CHARS), pages: pages.length }
}
