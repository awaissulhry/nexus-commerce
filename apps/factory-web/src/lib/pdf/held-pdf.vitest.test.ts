import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./pdf-page', () => ({ pdfPageImage: async () => ({ src: 'data:image/png;base64,made-up', width: 10, height: 10, pages: 2 }) }))

/** A made-up file store: what it answers, and how often it was asked. */
const asked: string[] = []
let status = 200
const fresh = async () => {
  vi.resetModules()
  return import('./held-pdf')
}

describe('the first page of a PDF in a list', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
    asked.length = 0
    status = 200
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      return new Response(status === 200 ? new Uint8Array([1]) : 'no', { status })
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is read once, whatever address of the file comes next', async () => {
    const { heldPdfPage } = await fresh()
    await heldPdfPage('one', '/api/one?1', 480)
    expect(await heldPdfPage('one', '/api/one?2', 480)).toEqual({ src: 'data:image/png;base64,made-up', pages: 2 })
    expect(asked).toEqual(['/api/one?1'])
  })
  it('a file that the store does not have is asked for once, not on every page; after a while it is asked again', async () => {
    const { heldPdfPage, isNotHere, NOT_HERE_MS } = await fresh()
    for (const gone of [404, 410]) {
      status = gone
      asked.length = 0
      for (let page = 0; page < 5; page += 1) expect(isNotHere(await heldPdfPage(`gone ${gone}`, `/api/gone?${page}`, 480).catch((error: unknown) => error))).toBe(true)
      expect(asked).toEqual(['/api/gone?0'])
      vi.advanceTimersByTime(NOT_HERE_MS)
      status = 200
      expect((await heldPdfPage(`gone ${gone}`, '/api/gone?late', 480)).pages).toBe(2)
      expect(asked).toHaveLength(2)
    }
  })
  it('any other answer is no "not here": the next address is tried at once', async () => {
    const { heldPdfPage, isNotHere } = await fresh()
    for (const other of [403, 500]) {
      status = other
      expect(isNotHere(await heldPdfPage('old', '/api/old?1', 480).catch((error: unknown) => error))).toBe(false)
    }
    status = 200
    expect((await heldPdfPage('old', '/api/old?2', 480)).pages).toBe(2)
  })
  it('somebody asked for it and it was there: the lists ask again too', async () => {
    const { heldPdfPage, nowHere } = await fresh()
    status = 404
    await heldPdfPage('back', '/api/back?1', 480).catch(() => undefined)
    status = 200
    nowHere('back')
    expect((await heldPdfPage('back', '/api/back?2', 480)).pages).toBe(2)
  })
})
