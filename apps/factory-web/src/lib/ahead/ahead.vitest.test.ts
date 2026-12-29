import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAhead } from './fetch-ahead'
import { filesIn } from './files-of'

describe('the files of the page behind a sign-in', () => {
  it('are read from the list Next keeps: programs, then styles, each once, without those of a page that broke', () => {
    const entries = {
      entryCSSFiles: { '[project]/src/app/layout': [{ path: 'static/chunks/a.css', inlined: false }], '[project]/src/app/error': [{ path: 'static/chunks/broken.css', inlined: false }] },
      entryJSFiles: { '[project]/src/app/layout': ['static/chunks/a.js'], '[project]/src/app/not-found': ['static/chunks/none.js'], '[project]/src/app/(office)/w/[company]/page': ['static/chunks/a.js', 'static/chunks/b.js'] },
    }
    const list = `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\nglobalThis.__RSC_MANIFEST["/(office)/w/[company]/home/today/page"] = ${JSON.stringify(entries)};`
    expect(filesIn(list)).toEqual(['/_next/static/chunks/a.js', '/_next/static/chunks/b.js', '/_next/static/chunks/a.css'])
    expect(filesIn('module.exports = 1')).toEqual([])
  })
})

describe('fetching ahead', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const page = (more: { readonly saveData?: boolean; readonly readyState?: string } = {}) => {
    const asked: string[] = []
    const open: (() => void)[] = []
    const heard = new Map<string, () => void>()
    const it = {
      document: { readyState: more.readyState ?? 'complete' },
      navigator: { connection: { saveData: more.saveData ?? false } },
      setTimeout: (work: () => void, wait: number) => setTimeout(work, wait),
      clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
      addEventListener: (kind: string, work: () => void) => void heard.set(kind, work),
      removeEventListener: () => undefined,
      fetch: (file: string) => {
        asked.push(file)
        return new Promise((answer) => open.push(() => answer({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) })))
      },
    }
    return { it: it as unknown as Window, asked, open, heard }
  }
  const FILES = ['/1', '/2', '/3', '/4', '/5', '/6']

  it('waits for the page itself, then takes four at once: the sign-in always finds a free way', async () => {
    const { it: window, asked, open, heard } = page({ readyState: 'interactive' })
    fetchAhead(window, FILES)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(asked).toEqual([])
    heard.get('load')!()
    await vi.advanceTimersByTimeAsync(400)
    expect(asked).toEqual(['/1', '/2', '/3', '/4'])
    open[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual(['/1', '/2', '/3', '/4', '/5'])
  })
  it('stops when the person goes on', async () => {
    const { it: window, asked, open } = page()
    const stop = fetchAhead(window, FILES)
    await vi.advanceTimersByTimeAsync(400)
    stop()
    open[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual(['/1', '/2', '/3', '/4'])
  })
  it('leaves it for a person who saves data', async () => {
    const { it: window, asked } = page({ saveData: true })
    fetchAhead(window, FILES)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(asked).toEqual([])
  })
})
