/**
 * What stands in a text of the store beside its words: links, pictures and embedded parts (a frame, a video, a script). The words of two
 * descriptions can be the same while a new link leads to another shop, so a person who says yes to a text must read these too.
 *
 * PURE. A small reader of HTML tags, as a browser reads them (quotes, no quotes, numbers for signs), never a judge of what is allowed. What it
 * cannot place still shows: every web address of the text that is in none of its parts comes last, as an address in the text.
 */
import { htmlWords } from './same-html.js'

export type PartKind = 'link' | 'picture' | 'embed'
/** `name`: what pairs a part with its old self (the words of a link, the address of a picture, the kind of an embedded part). */
export interface TextPart { kind: PartKind; name: string; address: string; words: string }
export interface PartChange { kind: PartKind; from: string | null; to: string | null }

const NAMED: Readonly<Record<string, string>> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', colon: ':', sol: '/', period: '.', quest: '?', equals: '=', num: '#', commat: '@', percnt: '%', lowbar: '_', hyphen: '-', dash: '-', Tab: '', NewLine: '' }
const sign = (code: number) => (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '')
/** A value as the browser takes it: `&amp;` and `&#47;` are signs, and a new line inside an address is no part of it. */
const plain = (value: string) => value.replace(/&#x([0-9a-f]+);?|&#(\d+);?|&([a-z]+);/gi, (all, hex, dec, name) => (hex ? sign(parseInt(hex, 16)) : dec ? sign(Number(dec)) : NAMED[name] ?? NAMED[name.toLowerCase()] ?? all)).replace(/[\t\n\r]+/g, '').trim()

interface Tag { name: string; at: Array<[string, string]>; start: number; end: number }
/** The opening tags in their order. One pass from left to right, whatever the text holds. */
function tagsOf(html: string): Tag[] {
  const tags: Tag[] = [], open = /<([a-z][^\s/>]*)/iy, blank = /[\s/]*/y, attribute = /=?[^\s/>=]*/y, equals = /\s*=\s*/y, bare = /[^\s>]*/y
  const take = (pattern: RegExp, i: number) => { pattern.lastIndex = i; return pattern.exec(html)?.[0] ?? '' }
  for (let i = html.indexOf('<'); i >= 0; i = html.indexOf('<', i)) {
    const start = i, head = take(open, i)
    if (!head) { i++; continue }
    const tag: Tag = { name: head.slice(1).toLowerCase(), at: [], start, end: 0 }
    i += head.length
    for (;;) {
      i += take(blank, i).length
      if (i >= html.length || html[i] === '>') break
      const name = take(attribute, i)
      i += Math.max(name.length, 1)
      const is = take(equals, i)
      if (!is) { tag.at.push([name.toLowerCase(), '']); continue }
      i += is.length
      const quote = html[i]
      let value: string
      if (quote === '"' || quote === "'") { const end = html.indexOf(quote, i + 1); value = html.slice(i + 1, end < 0 ? undefined : end); i = end < 0 ? html.length : end + 1 } else { value = take(bare, i); i += value.length }
      tag.at.push([name.toLowerCase(), plain(value)])
    }
    tag.end = Math.min(i + 1, html.length)
    tags.push(tag)
    i = tag.end
    // What a script or a style sheet holds is no HTML.
    if (tag.name === 'script' || tag.name === 'style') { const close = new RegExp(`</${tag.name}`, 'gi'); close.lastIndex = i; i = close.exec(html)?.index ?? html.length }
  }
  return tags
}

const EMBEDDED: Readonly<Record<string, string>> = { iframe: 'a frame', frame: 'a frame', portal: 'a frame', script: 'a script', style: 'a style sheet', form: 'a form', input: 'a field of a form', button: 'a button', video: 'a video', audio: 'a sound', source: 'a file of a video, a sound or a picture', track: 'a subtitle file', object: 'an embedded file', embed: 'an embedded file', applet: 'an embedded file', param: 'a setting of an embedded file', link: 'a linked file', meta: 'a page setting', base: 'the address that all links begin with' }
const ADDRESS = /^\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i
const ANYWHERE = /(?:https?:)?\/\/[^\s"'<>\\)]+/gi
const picture = (address: string, alt: string): TextPart => ({ kind: 'picture', name: address, address, words: alt ? `${address} (“${alt}”)` : address })

export function htmlParts(html: string | null | undefined): TextPart[] {
  const text = html ?? '', small = text.toLowerCase(), out: TextPart[] = [], tags = tagsOf(text)
  for (const [n, tag] of tags.entries()) {
    const get = (...names: string[]) => { for (const name of names) { const found = tag.at.find(([key, value]) => key === name && value); if (found) return found[1] } return '' }
    const used = new Set<string>(), embed = (name: string, address: string) => out.push({ kind: 'embed', name, address, words: address ? `${name}: ${address}` : name })
    if (tag.name === 'a' || tag.name === 'area') {
      const address = get('href', 'xlink:href'), closes = tag.name === 'a' ? small.indexOf('</a', tag.end) : -1, inside = closes < 0 ? '' : text.slice(tag.end, closes)
      const words = htmlWords(inside) || get('alt', 'aria-label', 'title') || (/<(img|svg|picture)\b/i.test(inside) ? 'a picture' : 'no words')
      if (address) out.push({ kind: 'link', name: words, address, words: `“${words}”: ${address}` })
      used.add('href').add('xlink:href')
    } else if (tag.name === 'img' || tag.name === 'image') {
      const address = get('src', 'href', 'xlink:href', 'data-src'), sizes = [...new Set(`${get('srcset')},${get('data-srcset')}`.split(/,\s+|\s+[\d.]+[wx]\s*(?:,|$)/).map((one) => one.trim().split(/\s+/)[0].replace(/^,+|,+$/g, '')).filter((one) => one && one !== address))]
      out.push(picture([address || 'a picture without an address', ...(sizes.length ? [`other sizes ${sizes.join(' ')}`] : [])].join(', '), get('alt')))
      for (const name of ['src', 'href', 'xlink:href', 'data-src', 'srcset', 'data-srcset', 'alt']) used.add(name)
    } else if (EMBEDDED[tag.name]) {
      const inner = tag.name === 'script' || tag.name === 'style' ? text.slice(tag.end, tags[n + 1]?.start ?? undefined).replace(new RegExp(`</${tag.name}[\\s\\S]*$`, 'i'), '').replace(/\s+/g, ' ').trim() : ''
      embed(EMBEDDED[tag.name], [get('src', 'data', 'action', 'formaction', 'href', 'content', 'value'), get('srcdoc'), get('srcset'), inner].filter(Boolean).join(' · '))
      for (const name of ['src', 'data', 'action', 'formaction', 'href', 'content', 'value', 'srcdoc', 'srcset']) used.add(name)
    }
    for (const [name, value] of tag.at) {
      if (used.has(name) || !value) continue
      if (/^on[a-z]/.test(name)) embed(`code that runs on a ${tag.name}`, value)
      else if (name === 'style') for (const found of value.matchAll(/url\(\s*["']?([^"')]+)/gi)) out.push(picture(found[1].trim(), `behind a ${tag.name}`))
      else if (ADDRESS.test(value) || /^\s*(javascript|data|vbscript):/i.test(value)) embed(`an address in ${name} of a ${tag.name}`, value)
    }
  }
  return [...out, ...addressesBeside(text, out)]
}

/** Every web address of the raw text that stands in no part above: nothing with an address stays unsaid. */
function addressesBeside(raw: string, parts: readonly TextPart[]): TextPart[] {
  const known = parts.map((p) => p.words).join('\n'), out = new Set<string>()
  for (const [found] of raw.matchAll(ANYWHERE)) { const address = plain(found).replace(/["'<>].*$/, '').replace(/[,.;]+$/, ''); if (address.length > 3 && !known.includes(address)) out.add(address) }
  return [...out].map((address) => ({ kind: 'link', name: address, address, words: `an address in the text: ${address}` }))
}

/** The links of a rich text field of the store (its own JSON). A value that cannot be read has no parts; its words say so. */
export function richParts(raw: string | null | undefined): TextPart[] {
  const out: TextPart[] = [], words = (node: any): string => (node?.type === 'text' ? String(node.value ?? '') : (Array.isArray(node?.children) ? node.children : []).map(words).join(''))
  const walk = (node: any): void => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'link' && node.url) { const name = words(node).trim() || 'no words'; out.push({ kind: 'link', name, address: String(node.url), words: `“${name}”: ${node.url}` }) }
    else for (const [key, value] of Object.entries(node)) if (key !== 'value' && typeof value === 'string' && ADDRESS.test(value)) out.push({ kind: 'embed', name: `an address in ${key}`, address: value, words: `an address in ${key}: ${value}` })
    if (Array.isArray(node.children)) node.children.forEach(walk)
  }
  try { walk(JSON.parse(raw ?? 'null')) } catch { return [] }
  return out
}

/** What is new, gone or another one. A part that is the same on both sides, wherever it stands, is no change. */
export function partChanges(before: readonly TextPart[], after: readonly TextPart[]): PartChange[] {
  const gone = [...before], fresh: TextPart[] = [], out: PartChange[] = []
  for (const part of after) { const same = gone.findIndex((old) => old.kind === part.kind && old.words === part.words); if (same < 0) fresh.push(part); else gone.splice(same, 1) }
  const pairs = new Map<TextPart, TextPart>()
  for (const by of ['name', 'address'] as const) for (const part of fresh) if (!pairs.has(part)) { const old = gone.findIndex((one) => one.kind === part.kind && one[by] === part[by]); if (old >= 0) pairs.set(part, gone.splice(old, 1)[0]) }
  for (const part of fresh) out.push({ kind: part.kind, from: pairs.get(part)?.words ?? null, to: part.words })
  return [...out, ...gone.map((part) => ({ kind: part.kind, from: part.words, to: null }))]
}
