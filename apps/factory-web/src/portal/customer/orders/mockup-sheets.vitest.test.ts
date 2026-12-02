import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { drawSheet, sheetUrls, type SheetTools } from './mockup-sheets'

/**
 * owr-s2-where (S2's review) — the portal's drawn design pages free every object address they make, and a file no browser draws ends
 * 'failed' with its address freed (LookWhere then keeps the pair or the one picture: lib/mockup-view's test). Made-up bytes only.
 */
const bytes = (text: string) => new TextEncoder().encode(text)
function tools(over: Partial<SheetTools> = {}) {
  const made: string[] = []
  const revoked: string[] = []
  const t: SheetTools = {
    pdf: async () => ({ src: 'data:image/png;base64,PAGE', width: 842, height: 595 }),
    size: async () => ({ width: 1188, height: 840 }),
    createUrl: () => {
      const url = `blob:http://localhost/${made.length + 1}`
      made.push(url)
      return url
    },
    revokeUrl: (url) => {
      revoked.push(url)
    },
    ...over,
  }
  return { t, made, revoked }
}

describe('drawSheet', () => {
  it('a picture: shown at its own size through ONE object address, kept (not freed) while it is shown', async () => {
    const { t, made, revoked } = tools()
    expect(await drawSheet(bytes('\x89PNG made-up'), t)).toEqual({ src: 'blob:http://localhost/1', width: 1188, height: 840 })
    expect(made).toEqual(['blob:http://localhost/1'])
    expect(revoked).toEqual([])
  })

  it('a PDF: its first page as a data address — no object address made', async () => {
    const { t, made } = tools()
    expect(await drawSheet(bytes('%PDF-1.7 made-up'), t)).toEqual({ src: 'data:image/png;base64,PAGE', width: 842, height: 595 })
    expect(made).toEqual([])
  })

  it('an .ai or a .psd (no browser draws it): it throws — the page is then \'failed\' — and its address is freed at once', async () => {
    for (const head of ['%!PS-Adobe-3.0 made-up', '8BPS made-up']) {
      const { t, made, revoked } = tools({ size: async () => Promise.reject(new Error('unreadable picture')) })
      await expect(drawSheet(bytes(head), t)).rejects.toThrow('unreadable picture')
      expect(revoked, head).toEqual(made)
      expect(made, head).toHaveLength(1)
    }
  })
})

describe('sheetUrls — every object address the hook made is freed', () => {
  it('keep, then releaseAll when the page leaves: each object address once; a data address holds nothing', () => {
    const revoked: string[] = []
    const urls = sheetUrls((url) => revoked.push(url))
    urls.keep('blob:http://localhost/a')
    urls.keep('blob:http://localhost/b')
    urls.keep('data:image/png;base64,PAGE')
    urls.releaseAll()
    expect(revoked).toEqual(['blob:http://localhost/a', 'blob:http://localhost/b'])
    urls.releaseAll()
    expect(revoked).toHaveLength(2)
  })

  it('drop: an answer for a page that moved on is freed at once, never kept', () => {
    const revoked: string[] = []
    const urls = sheetUrls((url) => revoked.push(url))
    urls.drop('blob:http://localhost/late')
    urls.drop('data:image/png;base64,PAGE')
    expect(revoked).toEqual(['blob:http://localhost/late'])
    urls.releaseAll()
    expect(revoked).toEqual(['blob:http://localhost/late'])
  })

  it('the hook frees them all on unmount, keeps what it shows, drops a late answer', () => {
    const hook = readFileSync(new URL('./mockup-sheets.ts', import.meta.url), 'utf8')
    expect(hook).toContain('useEffect(() => () => urls.current?.releaseAll(), [])')
    expect(hook).toContain('urls.current?.keep(sheet.src)')
    expect(hook).toContain('urls.current?.drop(sheet.src)')
  })
})
