import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetInAddress } from './forget-in-address'

/**
 * A part of the address that was read goes for good: out of the address bar and out of the router's own memory of it, so a refresh of the
 * page does not bring it back. Held on a stand-in of the browser and the router as they are: the router starts to listen after the first
 * effects of a page, and takes a write with its own mark for one of its own.
 */
class Page {
  /** The address the router remembers and writes again at a refresh. */
  private remembered: string
  private listening = false
  readonly writes: unknown[] = []
  constructor(private address: string) {
    this.remembered = address
  }
  readonly location = (() => {
    const url = () => new URL(this.address, 'https://factory.example.com')
    return { get pathname() { return url().pathname }, get search() { return url().search }, get hash() { return url().hash } }
  })()
  readonly history = {
    state: { mark: 'router' } as unknown,
    replaceState: (data: unknown, _unused: string, url?: string | null) => {
      this.writes.push(data)
      if (url == null) return
      if (this.listening && (data as { mark?: string } | null)?.mark !== 'router') this.remembered = url
      this.address = url
    },
  }
  routerListens(): void {
    this.listening = true
  }
  refresh(): string {
    this.address = this.remembered
    return this.address
  }
  now(): string {
    return this.address
  }
  goTo(address: string): void {
    this.address = address
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('forgetInAddress', () => {
  it('a link with a secret: gone from the address, and still gone after the page refreshed', () => {
    vi.useFakeTimers()
    const page = new Page('/floor/enrol?from=qr#token=made-up-secret')
    forgetInAddress('fragment', page)
    // The first effects of a page run before the router listens: nothing is written yet.
    expect(page.writes).toEqual([])
    page.routerListens()
    vi.runAllTimers()
    expect(page.now()).toBe('/floor/enrol?from=qr')
    expect(page.refresh()).toBe('/floor/enrol?from=qr')
    // The write carries no state: with the router's own mark it would not be read.
    expect(page.writes).toEqual([null])
  })

  it('needs both parts: at once, or with the router’s mark, the refresh brings the secret back', () => {
    const early = new Page('/l#token=made-up-secret')
    forgetInAddress('fragment', early, (run) => run())
    early.routerListens()
    expect(early.refresh()).toContain('made-up-secret')

    const marked = new Page('/l#token=made-up-secret')
    marked.routerListens()
    marked.history.replaceState(marked.history.state, '', '/l')
    expect(marked.now()).toBe('/l')
    expect(marked.refresh()).toContain('made-up-secret')
  })

  it('a term that acts once goes; the other terms and the fragment stay; nothing is written when it is not there', () => {
    const run = (address: string, names: readonly string[]) => {
      const page = new Page(address)
      page.routerListens()
      forgetInAddress(names, page, (now) => now())
      return page
    }
    expect(run('/sales/orders/1?tab=lines&waits=1#files', ['waits']).refresh()).toBe('/sales/orders/1?tab=lines#files')
    expect(run('/sales/orders/1?waits=1', ['waits']).refresh()).toBe('/sales/orders/1')
    expect(run('/sales/orders/1?tab=lines', ['waits']).writes).toEqual([])
    expect(run('/l', []).writes).toEqual([])
  })

  it('leaves what came after the call: another link pasted in the same moment, or another page', () => {
    for (const next of ['/p/link#token=another-one', '/home']) {
      const waiting: (() => void)[] = []
      const page = new Page('/p/link#token=made-up-secret')
      page.routerListens()
      forgetInAddress('fragment', page, (run) => waiting.push(run))
      page.goTo(next)
      waiting.forEach((run) => run())
      expect(page.now()).toBe(next)
      expect(page.writes).toEqual([])
    }
  })
})

describe('the sources', () => {
  const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const files = readdirSync(SRC, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.vitest\.test\.tsx?$/.test(entry.name)).map((entry) => join(entry.parentPath, entry.name))
  const those = (test: (text: string) => boolean) => files.filter((file) => test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file))

  it('nobody writes the address with the router’s own state, and only this function takes a fragment away', () => {
    expect(files.length).toBeGreaterThan(1000)
    expect(those((text) => /replaceState\(\s*(?:window\.)?history\.state\b/.test(text))).toEqual([])
    expect(those((text) => /if \([^)\n]*location\.hash\)[^\n]*replaceState\(/.test(text))).toEqual([])
  })
})
