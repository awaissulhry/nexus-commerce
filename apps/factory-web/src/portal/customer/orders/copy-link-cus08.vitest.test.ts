import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { browserClipboard, tryCopy, type ClipboardLike } from './copy-text'

/**
 * FR-3 (fix round 2026-12-21, R1 CUS-08 + found 1, 2): the browser refused the clipboard and the page said "The tracking link was not
 * made: try again" though it WAS made; with no clipboard at all it said nothing (and each try made one more link); the tracking number's
 * Copy said nothing when it failed. Now the copy is its own step (copy-text.ts), and a made link that was not copied is SHOWN.
 * Written, not run (Owner rule: checks at the end).
 */

const URL_MADE = 'https://track.example.com/t/0190f0e2-1830-7000-8000-000000000001'
const clipboard = (answer: 'ok' | 'refused'): ClipboardLike & { readonly written: string[] } => {
  const written: string[] = []
  return {
    written,
    writeText: async (text: string) => {
      if (answer === 'refused') throw new DOMException('Write permission denied.', 'NotAllowedError')
      written.push(text)
    },
  }
}
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (lang: 'en' | 'it') => JSON.parse(read(`../../../../messages/${lang}/portal-orders.json`)) as { shipments: Record<string, string> }

describe('tryCopy — what a copy did', () => {
  it('copied: the clipboard took the text', async () => {
    const board = clipboard('ok')
    expect(await tryCopy(URL_MADE, board)).toBe('copied')
    expect(board.written).toEqual([URL_MADE])
  })

  it('not copied: the browser refused (never thrown on)', async () => {
    await expect(tryCopy(URL_MADE, clipboard('refused'))).resolves.toBe('notCopied')
  })

  it('not copied: no clipboard at all (undefined, null, or one without writeText) — found 2', async () => {
    expect(await tryCopy(URL_MADE, undefined)).toBe('notCopied')
    expect(await tryCopy(URL_MADE, null)).toBe('notCopied')
    expect(await tryCopy(URL_MADE, {} as ClipboardLike)).toBe('notCopied')
  })

  it('a server render has no clipboard', () => {
    if (typeof navigator === 'undefined') expect(browserClipboard()).toBeNull()
    else expect(browserClipboard() === null || typeof browserClipboard()!.writeText === 'function').toBe(true)
  })
})

describe('the words: "made but not copied: here it is", in en and it', () => {
  it('the new keys exist in both languages and hold the link or the number', () => {
    for (const lang of ['en', 'it'] as const) {
      const shipments = words(lang).shipments
      expect(shipments.copyLinkNotCopied, lang).toContain('{url}')
      expect(shipments.copyNotCopied, lang).toContain('{number}')
    }
    expect(words('en').shipments.copyLinkNotCopied).toBe('The link is made, but your browser did not copy it. Here it is: {url}')
    expect(words('it').shipments.copyLinkNotCopied).toBe('Il link è pronto, ma il browser non l’ha copiato. Eccolo: {url}')
    expect(words('en').shipments.copyNotCopied).toBe('Your browser did not copy the tracking number. Here it is: {number}')
    expect(words('it').shipments.copyNotCopied).toBe('Il browser non ha copiato il numero di tracciamento. Eccolo: {number}')
  })

  it('"not made" still says not made — and never "not copied"', () => {
    expect(words('en').shipments.copyLinkFailed).toBe('The tracking link was not made: try again.')
    expect(words('it').shipments.copyLinkFailed).toBe('Il link di tracciamento non è stato creato: riprovate.')
  })
})

describe('the order page uses the two steps', () => {
  const page = read('./OrderPage.tsx')
  const body = (name: string) => {
    const start = page.indexOf(`const ${name} = (`)
    expect(start, name).toBeGreaterThan(-1)
    return page.slice(start, page.indexOf('\n  }\n', start))
  }

  it('the link: made, then copied by tryCopy; "copyLinkFailed" only in the making step’s catch; not copied shows the link', () => {
    const link = body('copyTrackingLink')
    expect(link).toContain('tryCopy(url, browserClipboard())')
    expect(link).toContain("setNotice({ tone: 'warning', key: 'shipments.copyLinkNotCopied', params: { url } })")
    expect(link).not.toContain('navigator.clipboard')
    // the catch belongs to makeTrackingLink; the copy's own promise never rejects (tryCopy)
    expect(link.indexOf("'shipments.copyLinkFailed'")).toBeGreaterThan(link.indexOf('.catch('))
    expect(link.match(/copyLinkFailed/g)).toHaveLength(1)
  })

  it('the tracking number: a refused copy says so with the number (found 1)', () => {
    const copy = body('copy')
    expect(copy).toContain('tryCopy(text, browserClipboard())')
    expect(copy).toContain("setNotice({ tone: 'warning', key: 'shipments.copyNotCopied', params: { number: text } })")
    expect(copy).not.toContain('navigator.clipboard')
  })

  it('a long link in the notice breaks where it must (no sideways scroll on a phone)', () => {
    expect(read('./orders.css')).toMatch(/\.fw-pord \.nds-banner-title \{\s*overflow-wrap: anywhere;\s*\}/)
  })
})
