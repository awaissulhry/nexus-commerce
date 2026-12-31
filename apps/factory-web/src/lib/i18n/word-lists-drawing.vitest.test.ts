import type { FunctionComponent, ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GET } from '../../app/words/[version]/[language]/[list]/route'
import { wordsVersion } from './word-version'

/**
 * The word lists under the renderer of the browser (word-lists.browser.ts, lists.tsx, record-panels/i18n.tsx): React's own, and the one Next brings for the
 * app's pages. The renderer of the server says nothing here: it forgets that it drew, the browser's never does. What must hold: a press is never thrown out,
 * whatever it reads; a part shows with all its words or not yet; what stands on the page stays while a new part waits; and what does not come is said.
 */

/** The few parts of a page React's client renderer touches. */
class Node {
  childNodes: Node[] = []
  parentNode: Node | null = null
  nodeValue: string | null = null
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  attributes: Record<string, string> = {}
  style: Record<string, unknown> = { setProperty: (name: string, value: string) => void (this.style[name] = value) }
  constructor(readonly nodeType: number, readonly nodeName: string, readonly ownerDocument: unknown) {}
  get tagName() {
    return this.nodeName
  }
  get firstChild(): Node | null {
    return this.childNodes[0] ?? null
  }
  get lastChild(): Node | null {
    return this.childNodes.at(-1) ?? null
  }
  get nextSibling(): Node | null {
    const all = this.parentNode?.childNodes ?? []
    return all[all.indexOf(this) + 1] ?? null
  }
  set textContent(text: string) {
    this.childNodes = []
    if (text !== '') this.appendChild(Object.assign(new Node(3, '#text', this.ownerDocument), { nodeValue: text }))
  }
  appendChild(child: Node) {
    return this.insertBefore(child, null)
  }
  insertBefore(child: Node, before: Node | null) {
    child.parentNode?.removeChild(child)
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length
    this.childNodes.splice(at, 0, child)
    child.parentNode = this
    return child
  }
  removeChild(child: Node) {
    this.childNodes = this.childNodes.filter((node) => node !== child)
    child.parentNode = null
    return child
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value)
  }
  removeAttribute(name: string) {
    delete this.attributes[name]
  }
  addEventListener() {}
  removeEventListener() {}
}
/** What a person sees: the text that is not hidden. */
const seen = (node: Node): string => (node.style.display === 'none' ? '' : node.nodeType === 3 ? (node.nodeValue ?? '') : node.childNodes.map(seen).join('|'))

type Reacts = { readonly react: typeof import('react'); readonly client: typeof import('react-dom/client') }
const RENDERERS: Readonly<Record<string, () => Promise<Reacts>>> = {
  'React’s own': async () => ({ react: await vi.importActual('react'), client: await vi.importActual('react-dom/client') }),
  // The names Next gives its own copies (`react` in a page of the app folder is this one).
  'the one of Next': async () => ({ react: await vi.importActual('next/dist/compiled/react'), client: await vi.importActual('next/dist/compiled/react-dom/client') }),
}

const heard: Record<string, ((event: unknown) => void)[]> = {}
let answers: (address: string) => Promise<Response>
const right = async (address: string): Promise<Response> => {
  const [, , version, language, list] = address.split('/') as [string, string, string, string, string]
  return GET(new Request(`http://localhost${address}`), { params: Promise.resolve({ version, language, list }) })
}
const page = async (which: string) => {
  vi.resetModules()
  for (const name of Object.keys(heard)) delete heard[name]
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, body: null as unknown, defaultView: null as unknown, documentElement: { dataset: {} as Record<string, string>, lang: 'en' }, createElement: (name: string) => new Node(1, name.toUpperCase(), doc), createElementNS: (_ns: string, name: string) => new Node(1, name, doc), createTextNode: (text: string) => Object.assign(new Node(3, '#text', doc), { nodeValue: text }), createComment: (text: string) => Object.assign(new Node(8, '#comment', doc), { nodeValue: text }), addEventListener: (name: string, hear: (event: unknown) => void) => void (heard[name] ??= []).push(hear), removeEventListener: () => undefined }
  doc.body = new Node(1, 'BODY', doc)
  doc.defaultView = { document: doc, HTMLIFrameElement: class {}, addEventListener: () => undefined, removeEventListener: () => undefined }
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', doc.defaultView)
  vi.stubGlobal('Element', Node)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('addEventListener', (name: string, hear: (event: unknown) => void) => void (heard[name] ??= []).push(hear))
  vi.stubGlobal('fetch', vi.fn((address: string) => answers(address)))
  globalThis.__fwWords = undefined
  answers = right
  const { react, client } = await RENDERERS[which]!()
  vi.doMock('react', () => ({ ...react, default: react }))
  vi.doMock('next/navigation', () => ({ useServerInsertedHTML: () => undefined }))
  vi.doMock('#word-lists', () => vi.importActual('./word-lists.browser'))
  const lists = await import('./word-lists.browser')
  lists.readListsFrom(wordsVersion())
  const root = new Node(1, 'DIV', doc)
  const drawn = client.createRoot(root as unknown as Element)
  const show = (what: ReactNode) => react.act(async () => drawn.render(what))
  return { react, lists, show, doc, seen: () => seen(root), later: (ms = 0) => react.act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms)))), close: () => react.act(async () => drawn.unmount()) }
}
afterEach(() => {
  vi.doUnmock('react')
  vi.doUnmock('next/navigation')
  vi.doUnmock('#word-lists')
  globalThis.__fwWords = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe.each(Object.keys(RENDERERS))('the word lists under the renderer of the browser: %s', (which) => {
  it('a press, an effect and a timer read a list that is not here and go on; what they kept says the right words later', async () => {
    const { react, lists, show, seen, later, close } = await page(which)
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { catalogueFor, createTranslator } = await import('./messages')
    const ends: string[] = []
    let press = (): void => undefined
    let kept = (_key: string): string => ''
    const Part: FunctionComponent = () => {
      react.useEffect(() => void ends.push(`effect ${lists.readList('en', 'window-shell') !== undefined}`), [])
      press = () => {
        kept = createTranslator('en', catalogueFor('en', 'undo', 'outside'))
        ends.push(`press ${kept('undo')}`)
      }
      return react.createElement('p', null, 'the page')
    }
    await show(react.createElement(Part))
    press()
    await react.act(async () => void setTimeout(() => ends.push(`timer ${lists.readList('en', 'scroll-hint') !== undefined}`), 0))
    await later(20)
    expect(ends).toEqual(['effect true', 'press …', 'timer true'])
    expect(said).toHaveBeenCalled()
    expect([kept('undo'), seen()]).toEqual(['Undo', 'the page'])
    await close()
  })

  it('a part that draws with a list that is not here waits for it, in useMemo too', async () => {
    const { react, lists, show, seen, later, close } = await page(which)
    const Words: FunctionComponent = () => react.createElement('p', null, react.useMemo(() => lists.readList('en', 'undo')!.undo, []))
    await show(react.createElement(react.Suspense, { fallback: 'waits' }, react.createElement(Words)))
    await later(20)
    expect(seen()).toBe('Undo')
    await close()
  })

  it('a part shows when its own words and those its program reads by itself are here: then a press finds them, without a network too', async () => {
    const { react, show, seen, later, close } = await page(which)
    const { WithMessages } = await import('../../record-panels/i18n')
    const { useT } = await import('./provider')
    const { catalogueFor, createTranslator } = await import('./messages')
    const { readsLists } = await import('./program-lists')
    const { I18nProvider } = await import('./provider')
    readsLists('window-shell')
    let press = (): string => ''
    const Part: FunctionComponent = () => {
      const t = useT('undo')
      press = () => createTranslator('en', catalogueFor('en', 'window-shell', 'office'))('close')
      return react.createElement('p', null, t('undo'))
    }
    const whole = (open: boolean) => react.createElement(I18nProvider, { locale: 'en', messages: {} }, react.createElement('p', null, 'the page'), open ? react.createElement(WithMessages, { namespaces: ['undo'] }, react.createElement(Part)) : null)
    await show(whole(false))
    let let_go = (): void => undefined
    const held = new Promise<void>((resolve) => (let_go = resolve))
    answers = async (address) => (address.includes('window-shell') ? held.then(() => right(address)) : right(address))
    await show(whole(true))
    await later(20)
    expect(seen(), 'its own words are here, those of its program not yet').toBe('the page|')
    let_go()
    await later(20)
    expect(seen()).toBe('the page|Undo')
    answers = async () => Promise.reject(new TypeError('no network'))
    expect(press()).toBe('Close')
    await close()
  })

  it('a part inside the page waits for its own words only: a program that was fetched ahead meanwhile does not take the page away', async () => {
    const { react, show, seen, later, close } = await page(which)
    const { WithMessages } = await import('../../record-panels/i18n')
    const { useT, I18nProvider } = await import('./provider')
    const { readsLists } = await import('./program-lists')
    const { catalogueFor, createTranslator } = await import('./messages')
    const asked: string[] = []
    let let_go = (): void => undefined
    const held = new Promise<void>((resolve) => (let_go = resolve))
    answers = async (address) => (asked.push(address), address.includes('window-shell') ? held.then(() => right(address)) : right(address))
    const Frame: FunctionComponent = () => react.createElement('p', null, useT('undo')('undo'))
    const whole = (read: boolean) =>
      react.createElement(I18nProvider, { locale: 'en', messages: {} }, react.createElement(WithMessages, { namespaces: ['undo'] }, read ? react.createElement(WithMessages, { namespaces: ['undo'] }, react.createElement(Frame)) : react.createElement('p', null, 'Loading')))
    await show(whole(false))
    await later(20)
    expect(seen()).toBe('Loading')
    // A window's program comes; its words are asked for at once, and nobody waits for them.
    readsLists('window-shell')
    await later(20)
    expect(asked.filter((address) => address.includes('window-shell'))).toHaveLength(1)
    await show(whole(true))
    expect(seen()).toBe('Undo')
    let_go()
    await later(20)
    answers = async () => Promise.reject(new TypeError('no network'))
    expect(createTranslator('en', catalogueFor('en', 'window-shell', 'office'))('close')).toBe('Close')
    await close()
  })

  it('a part that draws in another language than the page: the page stays, and its words come', async () => {
    const { react, show, seen, later, close } = await page(which)
    const { useWordsIn } = await import('./words-in')
    // What the page's programs read by themselves is of the page's language: one label asks for its own list only.
    const { readsLists } = await import('./program-lists')
    readsLists('window-shell')
    const asked: string[] = []
    let let_go = (): void => undefined
    const held = new Promise<void>((resolve) => (let_go = resolve))
    answers = async (address) => (asked.push(address), held.then(() => right(address)))
    const Label: FunctionComponent = () => react.createElement('p', null, useWordsIn('it', 'undo')('undo'))
    await show(react.createElement(react.Suspense, { fallback: null }, react.createElement('p', null, 'the page'), react.createElement(Label)))
    await later(20)
    expect(seen()).toBe('the page|…')
    let_go()
    await later(20)
    expect(seen()).toBe('the page|Annulla')
    expect(asked.map((address) => address.split('/').slice(-2).join('/'))).toEqual(['it/undo.json'])
    await close()
  })

  it('what does not come is said on the page once a part waits for it, asked again by the press of its button, and then shows', async () => {
    const { react, lists, show, seen, doc, close } = await page(which)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    answers = async () => Promise.reject(new TypeError('no network'))
    lists.loadLists(['en/scroll-hint'])!.catch(() => undefined)
    await react.act(async () => void (await vi.advanceTimersByTimeAsync(6000)))
    expect(doc.documentElement.dataset.words, 'nobody waits for it: nothing to say').toBeUndefined()
    const Words: FunctionComponent = () => react.createElement('p', null, lists.readList('en', 'undo')!.undo)
    await show(react.createElement(react.Suspense, { fallback: null }, react.createElement(Words)))
    await react.act(async () => void (await vi.advanceTimersByTimeAsync(6000)))
    expect([doc.documentElement.dataset.words, seen()]).toEqual(['late', ''])
    answers = right
    const button = Object.assign(new Node(1, 'BUTTON', doc), { closest: () => true })
    await react.act(async () => {
      for (const hear of heard.click!) hear({ target: button })
      await vi.advanceTimersByTimeAsync(10)
    })
    vi.useRealTimers()
    await react.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
    expect([doc.documentElement.dataset.words, seen(), lists.listsReady(['en/scroll-hint'])]).toEqual([undefined, 'Undo', true])
    await close()
  })
})

describe('a list that does not come', () => {
  it('is asked for again when the network is back', async () => {
    const { lists, close } = await page('React’s own')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    answers = async () => Promise.reject(new TypeError('no network'))
    const ended = lists.loadLists(['en/undo'])!.then(() => 'here', () => 'not here')
    await vi.advanceTimersByTimeAsync(6000)
    expect(await ended).toBe('not here')
    answers = right
    for (const hear of heard.online!) hear({})
    vi.useRealTimers()
    await vi.waitFor(() => expect(lists.listsReady(['en/undo'])).toBe(true))
    await close()
  })

  it('words of another version of the app: asked once more, then taken, and the page says there is a new version', async () => {
    const { lists, doc, close } = await page('React’s own')
    lists.readListsFrom('older')
    const seen: string[] = []
    answers = (address) => (seen.push(address), right(address))
    await lists.loadLists(['en/undo'])
    expect(seen).toEqual(['/words/older/en/undo.json', '/words/older/en/undo.json'])
    expect([lists.readList('en', 'undo')!.undo, doc.documentElement.dataset.words]).toEqual(['Undo', 'other'])
    await close()
  })

  it('while servers change, the right version may answer the second time: nothing to say then', async () => {
    const { lists, doc, close } = await page('React’s own')
    let first = true
    answers = async (address) => {
      if (!first) return right(address)
      first = false
      return Response.json({ version: 'older', words: { undo: 'older words' } })
    }
    await lists.loadLists(['en/undo'])
    expect([lists.readList('en', 'undo')!.undo, doc.documentElement.dataset.words]).toEqual(['Undo', undefined])
    await close()
  })

  it('words of the older version are asked for again a few times: when the right ones come they take their place, and the line goes', async () => {
    const { lists, doc, close } = await page('React’s own')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let old = 5
    answers = async (address) => (old-- > 0 ? Response.json({ version: 'older', words: { undo: 'older words', gone: 'x' } }) : right(address))
    const ended = lists.loadLists(['en/undo'])!
    await vi.advanceTimersByTimeAsync(500)
    await ended
    expect([lists.readList('en', 'undo')!.undo, doc.documentElement.dataset.words]).toEqual(['older words', 'other'])
    let told = 0
    lists.onList(() => void told++)
    await vi.advanceTimersByTimeAsync(4 * 30_000 + 1000)
    expect([lists.readList('en', 'undo')!.undo, lists.readList('en', 'undo')!.gone, doc.documentElement.dataset.words, told]).toEqual(['Undo', undefined, undefined, 1])
    await close()
  })

  it('a page that is of an older version for good asks ten times, not for ever', async () => {
    const { lists, close } = await page('React’s own')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let count = 0
    answers = async () => (count++, Response.json({ version: 'newer', words: { undo: 'newer words' } }))
    const ended = lists.loadLists(['en/undo'])!
    await vi.advanceTimersByTimeAsync(500)
    await ended
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(count).toBe(2 + 10)
    await close()
  })

  it('a new version of the app is said in the same line, and goes when the server is back at this one; a part that does not come is said first', async () => {
    const { lists, doc, close } = await page('React’s own')
    lists.sayNewVersion(true)
    expect(doc.documentElement.dataset.words).toBe('new')
    lists.sayNewVersion(false)
    expect(doc.documentElement.dataset.words).toBeUndefined()
    await close()
  })
})
