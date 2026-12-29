import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { createElement, Suspense, useSyncExternalStore } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from '../../app/words/[version]/[language]/[list]/route'
import { ORDER_FIRST_LISTS, ORDER_TAB_LISTS } from '../../areas/sales/orders/record/first-lists'
import { FLOOR_NAMESPACES, FLOOR_SHARED_LISTS } from '../../floor/tasks/routes'
import { askingLine, languageOfPage } from './lists'
import { CATALOGUE } from './messages'
import { OFFICE_SHARED_LISTS, OUTSIDE_SHARED_LISTS } from './shared-lists'
import * as server from './word-lists'
import { wordsVersion } from './word-version'

/**
 * The browser brings only the lists a page names (word-lists.browser.ts). What must hold: a list that is on its way is waited for, never shown as
 * keys; nothing reads a list while a file loads (nothing could wait for it); a tablet has every list of its pages before the network goes away.
 */
const SRC = fileURLToPath(new URL('../../', import.meta.url))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && !/vitest|fixtures|_demo|testing/.test(entry.name) ? [join(dir, entry.name)] : []))
const LISTS = new Set(readdirSync(join(SRC, '../messages/en')).map((name) => name.replace(/\.json$/, '')))

/** The app's own address for the lists, without a network between. */
const asked: string[] = []
const answer = async (address: string): Promise<Response> => {
  const [, , version, language, list] = address.split('/') as [string, string, string, string, string]
  asked.push(`${language}/${list.replace('.json', '')}`)
  return GET(new Request(`http://localhost${address}`), { params: Promise.resolve({ version, language, list }) })
}
/** The browser's side as a page starts it: `named` = the lists the server's page asked for already. */
const browser = async (named: readonly string[] = []) => {
  vi.resetModules()
  asked.length = 0
  vi.stubGlobal('fetch', vi.fn(answer))
  globalThis.__fwWords = undefined
  if (named.length > 0) new Function('self', 'fetch', askingLine(wordsVersion(), named))(globalThis, fetch)
  const lists = await import('./word-lists.browser')
  lists.readListsFrom(wordsVersion())
  return lists
}
afterEach(() => {
  globalThis.__fwWords = undefined
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the word lists in the browser', () => {
  it('holds nothing at the start, and only what was asked for later', async () => {
    const lists = await browser()
    expect(lists.listsReady(['en/undo'])).toBe(false)
    await lists.loadLists(['en/undo'])
    expect([lists.listsReady(['en/undo']), lists.listsReady(['it/undo']), lists.listsReady(['en/orders'])]).toEqual([true, false, false])
    expect(lists.readList('en', 'undo')).toEqual(CATALOGUE.en.undo)
    expect(lists.loadLists(['en/undo'])).toBeNull()
    expect(asked).toEqual(['en/undo'])
  })

  it('a list nobody wrote is an empty one: nobody waits for it twice (many lists have no Urdu)', async () => {
    const lists = await browser()
    await lists.loadLists(['ur/undo', 'en/no-such-list'])
    expect([lists.readList('ur', 'undo'), lists.readList('en', 'no-such-list')]).toEqual([{}, {}])
  })

  it('a list that does not come is asked for again, a little later each time; after the last try the next drawing asks anew', async () => {
    const lists = await browser()
    vi.useFakeTimers()
    const network = vi.fn(async (_address: string): Promise<Response> => Promise.reject(new TypeError('no network')))
    vi.stubGlobal('fetch', network)
    const waits = lists.loadLists(['en/undo'])!
    const outcome = waits.then(() => 'here', () => 'not here')
    await vi.advanceTimersByTimeAsync(400 + 1500 + 4000)
    expect([await outcome, network.mock.calls.length]).toEqual(['not here', 4])
    network.mockImplementation(answer)
    await lists.loadLists(['en/undo'])
    expect(lists.listsReady(['en/undo'])).toBe(true)
  })

  it('a part that draws waits for its list; a press is answered at once, is said in the console, and its words come', async () => {
    const lists = await browser()
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let thrown: unknown = null
    const Part = () => {
      useSyncExternalStore(lists.onList, () => 0, () => 0)
      try {
        return createElement('p', null, lists.readList('it', 'undo')?.['undo'] ?? 'x')
      } catch (wait) {
        thrown = wait
        return null
      }
    }
    renderToStaticMarkup(createElement(Suspense, null, createElement(Part)))
    expect(thrown).toBeInstanceOf(Promise)
    expect(said).not.toHaveBeenCalled()
    const early = lists.readList('it', 'undo')!
    expect(early.undo).toBe('…')
    expect(said).toHaveBeenCalledOnce()
    await thrown
    expect(early.undo).toBe(CATALOGUE.it.undo!.undo)
  })

  it('the page itself asks for its lists, before the programs are here and while the rest of the page still arrives: each once', async () => {
    const lists = await browser(['en/undo', 'en/window-shell'])
    new Function('self', 'fetch', askingLine(wordsVersion(), ['en/scroll-hint']))(globalThis, fetch)
    expect(lists.namedByThePage()).toEqual(['en/undo', 'en/window-shell', 'en/scroll-hint'])
    await lists.loadLists(lists.namedByThePage())
    expect(lists.listsReady(['en/undo', 'en/window-shell', 'en/scroll-hint'])).toBe(true)
    expect(asked).toEqual(['en/undo', 'en/window-shell', 'en/scroll-hint'])
  })

  it('the lists of a pack come as one file; one that the pack has not got is asked for by itself', async () => {
    const { FLOOR_PACK } = await import('../../floor/tasks/routes')
    const lists = await browser()
    const pack = { name: 'floor', language: 'en', lists: [...FLOOR_PACK, 'undo'] }
    new Function('self', 'fetch', askingLine(wordsVersion(), ['en/scroll-hint'], [pack]))(globalThis, fetch)
    expect(lists.namedByThePage()).toHaveLength(FLOOR_PACK.length + 2)
    await lists.loadLists(lists.namedByThePage())
    expect(asked).toEqual(['en/scroll-hint', 'en/~floor', 'en/undo'])
    for (const list of FLOOR_PACK) expect(lists.readList('en', list), list).toEqual(CATALOGUE.en[list])
    expect(lists.readList('en', 'undo')).toEqual(CATALOGUE.en.undo)
  })

  it('a pack in a language that the page did not name is one question too; what is here or on its way is not asked again', async () => {
    const { FLOOR_PACK } = await import('../../floor/tasks/routes')
    const lists = await browser()
    lists.askPack('it', 'floor', FLOOR_PACK)
    lists.askPack('it', 'floor', FLOOR_PACK)
    await lists.loadLists(FLOOR_PACK.map((list) => `it/${list}`))
    expect(asked).toEqual(['it/~floor'])
    expect(lists.readList('it', 'floor')).toEqual(CATALOGUE.it.floor)
    // A pack of another version of the app: each list is asked for by itself, as before.
    const other = await browser()
    other.askPack('en', 'nobody', ['undo'])
    await other.loadLists(['en/undo'])
    expect(asked).toEqual(['en/~nobody', 'en/undo'])
  })

  it('a page speaks one language, also when a part of it searches in two', () => {
    expect(languageOfPage(['en/undo', 'en/shell', 'it/find'])).toBe('en')
    expect(languageOfPage(['it/undo', 'en/find', 'it/shell'])).toBe('it')
    expect(languageOfPage(['en/floor', 'ur/floor'])).toBe('ur')
    expect(languageOfPage([])).toBeNull()
  })

  it('the line in the page cannot end the script it stands in', () => {
    expect(askingLine('v', ['</script><b>'])).not.toContain('</script>')
  })
})

describe('the address of a list', () => {
  const get = (version: string, language: string, list: string) => GET(new Request('http://localhost/'), { params: Promise.resolve({ version, language, list }) })
  it('gives the flat words, kept for good under this build’s version and not at all under another one', async () => {
    const now = await get(wordsVersion(), 'it', 'undo.json')
    expect([now.status, now.headers.get('cache-control')]).toEqual([200, 'public, max-age=31536000, immutable'])
    expect(await now.json()).toEqual({ version: wordsVersion(), words: { ...CATALOGUE.it.undo } })
    const old = await get('older', 'it', 'undo.json')
    expect([old.status, old.headers.get('cache-control'), await old.json()]).toEqual([200, 'no-store', { version: wordsVersion(), words: { ...CATALOGUE.it.undo } }])
  })
  it('travels packed, as small as the browser takes it, and is the same list', async () => {
    const as = async (accepts: string) => {
      const answer = await GET(new Request('http://localhost/', { headers: { 'accept-encoding': accepts } }), { params: Promise.resolve({ version: wordsVersion(), language: 'it', list: 'orders.json' }) })
      return [answer.headers.get('content-encoding'), Buffer.from(await answer.arrayBuffer())] as const
    }
    const [plain, br, zip] = [await as(''), await as('gzip, deflate, br, zstd'), await as('gzip')]
    expect([plain[0], br[0], zip[0]]).toEqual([null, 'br', 'gzip'])
    expect([brotliDecompressSync(br[1]).equals(plain[1]), gunzipSync(zip[1]).equals(plain[1])]).toEqual([true, true])
    expect(br[1].length).toBeLessThan(plain[1].length / 3)
    expect((await as('br'))[1].equals(br[1])).toBe(true)
  })
  it('knows the languages of the app and nothing else', async () => {
    expect((await Promise.all([get('v', 'fr', 'undo.json'), get('v', '..', 'undo.json'), get('v', 'en', 'undo')])).map((one) => one.status)).toEqual([404, 404, 404])
  })
  it('the version is the same for the same words', () => {
    expect(wordsVersion()).toMatch(/^[\w-]{10}$/)
    expect(wordsVersion()).toBe(wordsVersion())
  })
})

describe('the server notes the lists of the page it makes', () => {
  it('a list that is read, and a list whose word is said by a translator that was made for an earlier page', async () => {
    const { catalogueFor, createTranslator } = await import('./messages')
    const kept = createTranslator('en', catalogueFor('en', 'undo', 'outside'))
    const page = new Set<string>()
    server.noteListsInto(page)
    try {
      kept(Object.keys(CATALOGUE.en.undo!)[0]!)
      server.readList('it', 'window-shell')
    } finally {
      server.noteListsInto(null)
    }
    expect([...page].sort()).toEqual(['en/undo', 'it/window-shell'])
  })
})

describe('the code around it', () => {
  it('no file reads words while it loads: in the browser they are not here yet', () => {
    const wrong: string[] = []
    for (const file of files(SRC)) {
      const text = readFileSync(file, 'utf8')
      if (!/CATALOGUE\b|catalogueFor|messagesFor|WordsFor\(|\bURDU\b/.test(text) || file.includes('/lib/i18n/')) continue
      let depth = 0
      text.split('\n').forEach((line, at) => {
        const code = line.replace(/\/\/.*|'[^']*'|"[^"]*"|`[^`]*`/g, '')
        if (depth === 0 && /^(export )?(const|let) /.test(code) && !code.includes('=>') && /\bCATALOGUE[.[]|catalogueFor\(|messagesFor\(|WordsFor\(|\bURDU[.[]/.test(code)) wrong.push(`${file.slice(SRC.length)}:${at + 1}`)
        depth += (code.match(/[{([]/g) ?? []).length - (code.match(/[})\]]/g) ?? []).length
      })
    }
    expect(wrong).toEqual([])
  })

  it('a file that reads words by itself says so at its top, so they come with its program', () => {
    // Who brings them another way: the page's own words (WithMessages, the layouts), the floor (it holds all its lists), the design index and its cases;
    // and a part that only the server draws (the root's layout: lib/going), so the browser never reads for it.
    const other = /\/lib\/i18n\/|\/lib\/going\/GoingLine\.tsx$|\/app\/|\/floor\/|\/lib\/floor-words\/|\/record-panels\/i18n\.tsx$|design-data\.ts$/
    const wrong: string[] = []
    for (const file of files(SRC)) {
      const text = readFileSync(file, 'utf8').replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '')
      if (other.test(file) || /\bbringWordLists\(/.test(text)) continue
      const read = [
        ...[...text.matchAll(/catalogueFor\([^,()]+, ([\w']+),/g)].map((hit) => hit[1]!),
        ...[...text.matchAll(/messagesFor\([^[\]]*?, \[([^\]]*)\]\)/g)].flatMap((hit) => hit[1]!.split(',').map((one) => one.trim())),
        ...[...text.matchAll(/\bCATALOGUE(?:\[\w+\]|\.\w+)(?:\?\.)?\[([^\]]+)\]/g)].map((hit) => hit[1]!),
        ...[...text.matchAll(/\bCATALOGUE(?:\[\w+\]|\.\w+)\??\.([a-z]\w*)/g)].map((hit) => `'${hit[1]!}'`),
      ]
      const said = [...text.matchAll(/^readsLists\(([^)]*)\)/gm)].map((hit) => hit[1]!).join(',')
      // A name that is handed in (a small letter first) is said by the file as the lists it can be.
      for (const list of read) if (/^['A-Z]/.test(list) ? !said.split(',').some((one) => one.trim() === list) : said === '') wrong.push(`${file.slice(SRC.length)} reads ${list}`)
    }
    expect(wrong).toEqual([])
  })

  it('no file reads the words of one fixed language: a page in the other one has not got them, and would wait for them in the middle of a drawing', () => {
    // These bring them first (flow-words: a file for the customer in both languages), or read them for Urdu, which stands over the English words, or (office-sheet/map)
    // have it as the default of a parameter that the page always gives.
    const brought = /\/office-sheet\/map\.ts$|\/lib\/i18n\/|\/lib\/floor-words\/|\/lib\/department\/words\.ts$|\/orders\/record\/flow-words\.ts$|\/app\/design\/|\/demo\/|design-data\.ts$|cases\.ts$/
    const wrong: string[] = []
    for (const file of files(SRC)) {
      if (brought.test(file)) continue
      const text = readFileSync(file, 'utf8').replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '')
      for (const hit of text.matchAll(/\bCATALOGUE(?:\.(?:en|it)\b|\['(?:en|it)'\])|\b(?:catalogueFor|messagesFor|catalogueWord|\w*WordsFor|createTranslator)\('(?:en|it)'/g)) wrong.push(`${file.slice(SRC.length)}: ${hit[0]}`)
    }
    expect(wrong).toEqual([])
  })

  it('what a phone tells the office in the office\'s language is brought first (floor/warehouse/office-words.ts)', () => {
    const wrong = files(join(SRC, 'floor')).filter((file) => {
      const text = readFileSync(file, 'utf8')
      return /\bcatalogueFor\(/.test(text) && !/\bofficeLanguage\(/.test(text)
    })
    expect(wrong.map((file) => file.slice(SRC.length))).toEqual([])
  })

  it('every list a page names is a file', () => {
    for (const list of [...OFFICE_SHARED_LISTS, ...OUTSIDE_SHARED_LISTS, ...ORDER_FIRST_LISTS, ...ORDER_TAB_LISTS, ...FLOOR_NAMESPACES, ...FLOOR_SHARED_LISTS]) expect(LISTS.has(list), list).toBe(true)
  })

  it('a tablet keeps every list that a part of the floor names', () => {
    const kept = new Set<string>([...FLOOR_NAMESPACES, ...FLOOR_SHARED_LISTS])
    const missing = new Set<string>()
    for (const file of files(join(SRC, 'floor'))) {
      const text = readFileSync(file, 'utf8')
      const named = [...text.matchAll(/use(?:Scoped|Floor)?(?:T|Words)\('([\w-]+)'\)/g)].map((hit) => hit[1]!)
      for (const hit of text.matchAll(/(?:namespaces=\{|NAMESPACES[^=\n]*= )\[([^\]]*)\]/g)) named.push(...[...hit[1]!.matchAll(/'([\w-]+)'/g)].map((one) => one[1]!))
      for (const list of named) if (LISTS.has(list) && !kept.has(list)) missing.add(`${list} (${file.slice(SRC.length)})`)
    }
    expect([...missing]).toEqual([])
  })
})
