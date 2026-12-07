import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Locale } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import * as declarations from '../../areas/compliance/declarations/view-model'
import * as supplierDepth from '../../areas/purchasing/suppliers/depth/model'
import * as quality from '../../areas/quality/_shared/model'
import * as customerDepth from '../../areas/sales/customers/depth/model'
import * as people from '../../areas/sales/customers/record/people/model'
import { designScreen } from '../office/fixtures'
import { OfficeShellView, type OfficeShellViewModel } from '../office/view/OfficeShellView'
import { createLiveBus, keptOnFailure, liveBus, STALE_GRACE_MS, type LiveSource } from './bus'

/**
 * owr-b-40 (the lead's line from S4's sweep, build/notes/owr-s4-31-sweep.md § RELATED: 26 live pages) — a BACKGROUND read that fails
 * (the tab's fallback poll while the live stream is down, a reconnect, a live hint) keeps the page as it is: the record, the list,
 * the person's typing. Before, it turned the page into its error view and the record vanished while the person typed. The first
 * read still shows the error view (nothing to keep). The frame says it quietly in the live slot — "Couldn't refresh" with Retry
 * (no own design: the design's pattern, 00 §3.3 "1 change not saved — Retry"); Retry = every page reads again.
 */

const count = vi.hoisted(() => ({ value: null as number | null }))
vi.mock('../office/chat/use-chat-count', () => ({ useChatCount: () => count.value }))

afterEach(() => {
  liveBus().clearStale()
  vi.useRealTimers()
})

const flush = () => Promise.resolve()

/** A stand-in for the browser's EventSource (the bus test's). */
class FakeSource implements LiveSource {
  readyState = 0
  readonly handlers = new Map<string, Set<(event: MessageEvent<string>) => void>>()
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set())
    this.handlers.get(type)!.add(listener)
  }
  removeEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.handlers.get(type)?.delete(listener)
  }
  close() {}
  fire(type: string) {
    for (const listener of this.handlers.get(type) ?? []) listener({ data: '' } as MessageEvent<string>)
  }
}
function harness() {
  const sources: FakeSource[] = []
  const polls = new Map<number, () => void>()
  let next = 1
  const bus = createLiveBus({
    open: () => {
      const source = new FakeSource()
      sources.push(source)
      return source
    },
    graceMs: 0,
    setInterval: (run) => {
      const id = next++
      polls.set(id, run)
      return id
    },
    clearInterval: (id) => polls.delete(id as number),
  })
  return { bus, sources, poll: () => [...polls.values()].forEach((run) => run()) }
}
/** The stream was live once, then went down: the tab's ONE fallback poll runs. */
function downAfterLive(h: ReturnType<typeof harness>) {
  h.sources[0]!.fire('ready')
  h.sources[0]!.fire('error')
  expect(h.bus.state()).toBe('connecting') // gh-b-2: down, and no API asked here: not offline
}

describe('owr-b-40 — a background read that fails keeps the page as it is', () => {
  it('TYPE first, then the fallback read fails: the record and the typed words stay, and the tab is marked (not the error view)', async () => {
    // A record page as the 26 hold it: the record's read and the person's draft, two states; its live listener reads the record again.
    const record = { id: 'cert-1', number: 'NB 0123-EX', version: 4 }
    let detail: quality.Read<typeof record> = quality.ready(record)
    let draft = ''
    const setDetail = (next: quality.Read<typeof record> | ((current: quality.Read<typeof record>) => quality.Read<typeof record>)) => {
      detail = typeof next === 'function' ? next(detail) : next
    }
    const reads: Promise<void>[] = []
    const off = liveBus().subscribe({
      onResync: () =>
        void reads.push(
          Promise.reject(new Error('503')).catch(() => setDetail(quality.failedAgain('problem.unavailable'))),
        ),
    })
    // The person types first …
    draft = 'Renewal asked by the notified body — '
    // … then the tab reads every page again (the poll, a reconnect, Retry) and the read fails.
    liveBus().resync()
    await Promise.all(reads)
    off()
    expect(detail).toEqual(quality.ready(record)) // the record stays on the page
    expect(detail.problem).toBeNull() // never the error view
    expect(draft).toBe('Renewal asked by the notified body — ') // the typing stays
    expect(liveBus().stale()).toBe(true) // the frame's quiet line
  })

  it('the FIRST read that fails is the error view, as before (nothing to keep), and marks nothing', () => {
    const shown = quality.reading<{ id: string }>()
    expect(quality.failedAgain('problem.unavailable')(shown)).toEqual(quality.failedRead('problem.unavailable'))
    expect(liveBus().stale()).toBe(false)
  })

  it('every read model of the 26 keeps the SAME object while it shows a value, and fails as before while it shows none', () => {
    const value = { id: 'r1' }
    const cases: [string, unknown, unknown, (current: never) => unknown, unknown][] = [
      ['quality (19 pages)', quality.ready(value), quality.reading(), quality.failedAgain('p') as never, quality.failedRead('p')],
      ['declarations', declarations.readyRead(value), declarations.loadingRead, declarations.failedAgain('p') as never, declarations.failedRead('p')],
      ['customer depth', customerDepth.ready(value), customerDepth.LOADING, customerDepth.failedAgain('p') as never, customerDepth.failedRead('p')],
      ['supplier depth + documents', supplierDepth.ready(value), supplierDepth.LOADING, supplierDepth.failedAgain('p') as never, supplierDepth.failedRead('p')],
      ['customer People', people.readyRead(value), people.READING, people.failedAgain('p') as never, people.failedRead('p')],
    ]
    for (const [name, shown, loading, again, failed] of cases) {
      liveBus().clearStale()
      expect(again(shown as never), name).toBe(shown)
      expect(liveBus().stale(), name).toBe(true)
      liveBus().clearStale()
      expect(again(loading as never), name).toEqual(failed)
      expect(liveBus().stale(), name).toBe(false)
    }
    // A read the page holds as null (a part it does not read yet) is the failure too.
    expect(people.failedAgain('p')(null)).toEqual(people.failedRead('p'))
    expect(quality.failedAgain('p')(null)).toEqual(quality.failedRead('p'))
    expect(keptOnFailure('failed', () => false)('kept')).toBe('failed')
  })

  it('React running the SAME failed update again (strict mode, a later render after Retry) marks the tab once, never again', () => {
    // Found in the browser check: after Retry cleared the mark, React re-ran the queued update of the failure before it — the line came back.
    const shown = quality.ready({ id: 'r1' })
    const update = quality.failedAgain('problem.unavailable')
    expect(update(shown)).toBe(shown)
    expect(liveBus().stale()).toBe(true)
    liveBus().resync() // Retry: the mark goes
    expect(update(shown)).toBe(shown) // React runs the old update again
    expect(liveBus().stale()).toBe(false)
    expect(quality.failedAgain('problem.unavailable')(shown)).toBe(shown) // a NEW failure marks again
    expect(liveBus().stale()).toBe(true)
  })
})

describe('owr-b-40 — the tab bus holds ONE "could not refresh" mark', () => {
  it('the frame hears of the mark right AFTER the page’s state update (a microtask), never inside it', async () => {
    const h = harness()
    h.bus.subscribe({})
    let heard = 0
    h.bus.watch(() => (heard += 1))
    h.bus.markStale()
    expect(h.bus.stale()).toBe(true)
    expect(heard).toBe(0)
    await flush()
    expect(heard).toBe(1)
    h.bus.markStale() // the same mark: no second call
    await flush()
    expect(heard).toBe(1)
  })

  it('after a read-again the mark waits STALE_GRACE_MS: a read that fails again keeps it (no blink every 30 s); reads that answer let it go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const h = harness()
    let failsAgain = true
    h.bus.subscribe({ onResync: () => failsAgain && h.bus.markStale() })
    downAfterLive(h)
    h.bus.markStale()
    h.poll() // the fallback read: it fails again
    vi.advanceTimersByTime(STALE_GRACE_MS + 1)
    expect(h.bus.stale()).toBe(true)
    failsAgain = false
    h.poll() // the next one answers
    vi.advanceTimersByTime(STALE_GRACE_MS - 1)
    expect(h.bus.stale()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(h.bus.stale()).toBe(false)
  })

  it('the stream back (a reconnect) reads every page again and lets the mark go the same way', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const h = harness()
    let read = 0
    h.bus.subscribe({ onResync: () => (read += 1) })
    downAfterLive(h)
    h.bus.markStale()
    h.sources[0]!.fire('ready')
    expect(read).toBe(1)
    vi.advanceTimersByTime(STALE_GRACE_MS)
    expect(h.bus.stale()).toBe(false)
  })

  it('Retry: the mark goes at once and every listener reads again; the last listener leaving takes the mark too', () => {
    const h = harness()
    const read: string[] = []
    const offA = h.bus.subscribe({ onResync: () => read.push('a') })
    const offB = h.bus.subscribe({ onResync: () => read.push('b') })
    h.bus.markStale()
    h.bus.resync()
    expect(h.bus.stale()).toBe(false)
    expect(read).toEqual(['a', 'b'])
    h.bus.markStale()
    offA()
    offB()
    expect(h.bus.stale()).toBe(false)
  })
})

describe('owr-b-40 — the frame says it quietly, with Retry (no own design: the design’s pattern, 00 §3.3)', () => {
  const owner = designScreen.cases.find((entry) => entry.id === 'owner')!.model
  const draw = (model: OfficeShellViewModel, locale: Locale = 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'ds-words']) }, createElement(OfficeShellView, { model, onRefresh: () => undefined })))

  it('ONE quiet line in the live slot — "Couldn’t refresh" and Retry — in both languages; none without the mark', () => {
    const en = draw({ ...owner, stale: true })
    expect(en).toMatch(/class="fw-live fw-live-stale"><span class="fw-live-dot" aria-hidden="true"><\/span><span class="fw-live-word" role="status" title="What you see is the last read that answered; your typing is kept\. Retry reads the page again\.">Couldn&#x27;t refresh<\/span><button type="button" class="nds-btn quiet sm">Retry<\/button><\/span>/)
    expect(en.match(/fw-live-stale/g)).toHaveLength(1)
    const it = draw({ ...owner, stale: true }, 'it')
    expect(it).toContain('>Aggiornamento non riuscito</span>')
    expect(it).toContain('<button type="button" class="nds-btn quiet sm">Riprova</button></span>')
    expect(draw(owner)).not.toContain('fw-live-stale')
  })

  it('with the stream down too, the two notices sit side by side in the same slot (paused, then could not refresh)', () => {
    const html = draw({ ...owner, live: 'offline', stale: true })
    expect(html.indexOf('fw-live-offline')).toBeGreaterThan(-1)
    expect(html.indexOf('fw-live-stale')).toBeGreaterThan(html.indexOf('fw-live-offline'))
  })

  it('owr-b-41: two notices in one slot keep the band’s gap between them (refresh 31: "reconnecting…●Couldn’t refresh" touched)', () => {
    const css = readFileSync(new URL('../office/office-shell.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\n\.fw-live \+ \.fw-live \{\n  margin-inline-start: var\(--nds-space-12\);\n\}/)
    // The slots themselves set no gap (the band's status slot, record-frame.css), so the notice carries it.
    const band = readFileSync(new URL('../../areas/_shared/record-frame/record-frame.css', import.meta.url), 'utf8')
    expect(band).toContain('.fw-rcf-dstatus { display: inline-flex; align-items: center; }')
  })

  it('the live shell wires it: the bus mark in, Retry = every page reads again, another page forgets the mark', () => {
    const shell = readFileSync(new URL('../office/OfficeShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('const stale = useLiveStale()')
    expect(shell).toContain('useEffect(() => liveBus().clearStale(), [path])')
    expect(shell).toContain('onRefresh={() => liveBus().resync()}')
  })
})

describe('owr-b-40 — the pages of S4’s sweep', () => {
  const read = (path: string) => readFileSync(new URL(`../../areas/${path}`, import.meta.url), 'utf8')
  // The 26 of build/notes/owr-s4-31-sweep.md § RELATED, less the label record (S4's owr-s4-31 fixes it there).
  const PAGES = [
    'sales/customers/record/people/use-people-tab.ts',
    'sales/customers/depth/use-depth.ts',
    'quality/settings/RulesPage.tsx',
    'quality/plans/PlansPage.tsx',
    'quality/plans/record/PlanRecord.tsx',
    'quality/holds/HoldsPage.tsx',
    'quality/inspections/InspectionsPage.tsx',
    'quality/inspections/record/InspectionRecord.tsx',
    'quality/inspections/inline/InlineRecord.tsx',
    'quality/inspections/incoming/IncomingRecord.tsx',
    'purchasing/suppliers/depth/use-depth.ts',
    'purchasing/suppliers/list/use-documents.ts',
    'compliance/tests/substances/SubstancesPanel.tsx',
    'compliance/tests/LotsPage.tsx',
    'compliance/tests/record/LotRecord.tsx',
    'compliance/tests/declarations/DeclarationsPanel.tsx',
    'compliance/tests/profiles/ProfilesPanel.tsx',
    'compliance/labels/LabelsPage.tsx',
    'compliance/certificates/record/CertificateRecord.tsx',
    'compliance/certificates/CertificatesPage.tsx',
    'compliance/declarations/DeclarationsPage.tsx',
    'compliance/declarations/record/DeclarationRecord.tsx',
    'compliance/register/RegisterPage.tsx',
    'compliance/register/depth/recall/RecallPage.tsx',
    'compliance/register/depth/use-depth.ts',
  ]

  it('each of the 25 reads again with failedAgain (the label record is S4’s, not touched here)', () => {
    expect(PAGES).toHaveLength(25)
    for (const page of PAGES) expect(read(page), page).toMatch(/failedAgain\(/)
    expect(read('compliance/labels/record/LabelRecord.tsx')).not.toContain('failedAgain')
  })

  it('a list that changes filter keeps its rows only for the SAME ask: a new filter is the error view, never old rows', () => {
    const FILTERED = [
      'quality/inspections/InspectionsPage.tsx',
      'compliance/tests/LotsPage.tsx',
      'compliance/tests/substances/SubstancesPanel.tsx',
      'compliance/tests/declarations/DeclarationsPanel.tsx',
      'compliance/tests/profiles/ProfilesPanel.tsx',
      'compliance/declarations/DeclarationsPage.tsx',
      'compliance/register/RegisterPage.tsx',
    ]
    for (const page of FILTERED) {
      const source = read(page)
      expect(source, page).toMatch(/shownAsk\.current = ask(ed|Key)\n/)
      expect(source, page).toMatch(/shownAsk\.current === ask(ed|Key) \? failedAgain\(/)
    }
    // The lists whose filter change shows reading() first keep the plain failedAgain (the reading has no value to keep).
    expect(read('quality/holds/HoldsPage.tsx')).toMatch(/setRows\(reading\(\)\)\n\s+setLimit\(PAGE\)\n\s+void load\(\)/)
    expect(read('quality/plans/PlansPage.tsx')).toMatch(/setPlans\(reading\(\)\)\n\s+void loadPlans\(\)/)
  })
})
