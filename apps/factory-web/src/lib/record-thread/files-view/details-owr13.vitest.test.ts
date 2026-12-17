import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { render, textOf } from '../parts/testing'
import { cardMenuOf, detailsOf, detailWhyHeld, orderFileActsOf, type FileActsState, type OrderFile, type OrderFilesMay, type OrderFilesRead } from './model'
import { FileDetailsWindow } from './view/FileDetailsWindow'
import { OrderFilesBody } from './view/FilesView'

/**
 * owr-s2-13 step 2 (M-59, walk 59; prototype files.js `fileModal('fdoc')`) — "Versions and details…": the card's menu opens ONE window per
 * file (Versions, A new version: its name, Who can see it, Prices, Delete this file: why?, Preview · Download · Close); its acts go at
 * once with the SAME commands as before (use-file-acts); the customer's face never draws it. Made-up data only (SEED-SO-0002).
 */

// The DS Modal opens only in a browser (after hydration, in a portal): here it draws in place, so a window's words are read.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, children, footer }: { open: boolean; title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) =>
    open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title as never), createElement('p', null, subtitle as never), children as never, footer as never) : null
  return { ...actual, Modal }
})

const ORDER = { id: 'so-seed-2', number: 'SEED-SO-0002' }
const OWNER: OrderFilesMay = { upload: true, delete: true, share: true, ask: true, askCustomer: true }
const SALES: OrderFilesMay = { upload: true, delete: false, share: false, ask: true, askCustomer: false }
const NOW = Date.parse('2026-11-30T10:00:00Z')
const file = (over: Partial<OrderFile> = {}): OrderFile => ({
  id: 'spec',
  name: 'Look test price sheet.pdf',
  kind: 'DOCUMENT',
  category: null,
  contentType: 'application/pdf',
  sizeBytes: 2048,
  versionNo: 3,
  at: '2026-11-26T08:00:00Z',
  from: { type: 'SalesOrder', id: ORDER.id, label: ORDER.number },
  line: null,
  audience: 'OFFICE_ONLY',
  bodyData: false,
  alsoOn: [],
  alsoOnOther: 0,
  inThread: null,
  version: 7,
  versions: 3,
  addedBy: { kind: 'PERSON', name: 'Sam Sales' },
  ...over,
})
const actsOf = (one: OrderFile, may: OrderFilesMay | undefined, readOnly = false) => orderFileActsOf(one, { orderId: ORDER.id, may, readOnly, now: NOW, versions: true })
const state = (over: Partial<FileActsState> = {}): FileActsState => ({ window: { kind: 'details', fileId: 'spec', name: '', reason: '' }, busy: false, problem: null, notice: null, party: 'Seed Customer One', ...over })
const draw = (one: OrderFile | null, may: OrderFilesMay | undefined, over: { seesPrices?: boolean; reason?: string; readOnly?: boolean; locale?: 'it' | 'en' } = {}) =>
  render(
    createElement(FileDetailsWindow, {
      window: { kind: 'details', fileId: 'spec', name: '', reason: over.reason ?? '' },
      file: one,
      state: state(),
      details: detailsOf(one ? actsOf(one, may, over.readOnly) : []),
      group: 'Order & thread',
      party: { name: 'Seed Customer One' },
      seesPrices: over.seesPrices ?? true,
    }),
    over.locale ?? 'en',
  )
const words = (locale: 'it' | 'en', ns = 'record-thread-files-view') => createTranslator(locale, messagesFor(locale, [ns])[ns]!)

describe('owr-s2-13 step 2 — the card\'s menu: "Versions and details…" first, then Rename… and Use on another record…', () => {
  it('the Owner: details · rename · useOn (New version, Who can see, Prices, Delete live in the window); Read-only: details only; another home\'s file: nothing', () => {
    expect(cardMenuOf(actsOf(file(), OWNER)).map((one) => one.act)).toEqual(['details', 'rename', 'useOn'])
    expect(cardMenuOf(actsOf(file(), SALES)).map((one) => one.act)).toEqual(['details', 'rename', 'useOn'])
    expect(cardMenuOf(actsOf(file(), OWNER, true)).map((one) => one.act)).toEqual(['details'])
    expect(cardMenuOf(actsOf(file({ versions: 1 }), OWNER, true))).toEqual([])
    expect(cardMenuOf(actsOf(file({ from: { type: 'WorkOrder', id: 'wo-41', label: 'WO-0041' } }), OWNER))).toEqual([])
    // A held Rename keeps its words on the menu (a fiscal copy keeps its name).
    expect(cardMenuOf(actsOf(file({ fiscal: true }), OWNER)).find((one) => one.act === 'rename')?.held).toBe('acts.held.fiscalName')
  })

  it('what the window offers: by right and by the file\'s state (a paper born priced keeps its mark, a legal hold keeps the file)', () => {
    expect(detailsOf(actsOf(file(), OWNER))).toEqual({ version: { held: null }, who: true, priced: { act: 'markPriced', held: null }, remove: { held: null }, versions: true })
    expect(detailsOf(actsOf(file(), SALES))).toMatchObject({ who: false, remove: null })
    expect(detailsOf(actsOf(file({ priced: true, bornPriced: true, made: 'GENERATED' }), OWNER)).priced).toEqual({ act: 'unmarkPriced', held: 'acts.held.bornPriced' })
    expect(detailsOf(actsOf(file({ kept: { legalHold: true, retainUntil: null } }), OWNER)).remove).toEqual({ held: 'keep.legalHold' })
    expect(detailWhyHeld(' no ')).toBe('acts.held.why')
    expect(detailWhyHeld('The wrong file')).toBeNull()
  })
})

describe('owr-s2-13 step 2 — the window as the design (520 × 602): its words in both languages, held with words, never a key on screen', () => {
  it('the Owner: name, "<group> · version 3 · Sam Sales · <day>", Versions (now + earlier · Versions…), a new version, Who can see it, Prices, Delete, Preview · Download', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const html = draw(file(), OWNER, { locale })
      const text = textOf(html)
      for (const said of ['Look test price sheet.pdf', `Order & thread · ${t('details.version', { n: 3 })} · Sam Sales`, t('details.versions'), t('details.now', { n: 3 }), t('version.earlier', { count: 2 }), t('acts.menu.versions'), t('details.newName'), t('details.addVersion'), t('add.who'), t('add.audience.OFFICE'), 'Seed Customer One', t('add.prices'), t('add.priced'), t('details.pricedWhy'), t('details.deleteWhy'), t('details.delete'), t('details.preview'), t('card.download')]) expect(text, `${locale}: ${said}`).toContain(said)
      expect(html).toContain(`placeholder="${t('details.deletePh')}"`)
      expect(html).toContain('placeholder="Look test price sheet.pdf"')
      // Delete the file is held until the why has 3 characters (its words), and goes once it has.
      expect(html).toContain(t('acts.held.why'))
      expect(draw(file(), OWNER, { reason: 'The wrong file', locale })).not.toContain(t('acts.held.why'))
      expect(text).not.toMatch(/\b(?:add|details|acts)\.[a-zA-Z]+/)
    }
  })

  it('Sales: the chips held with "Only the owner changes who can see a file."; no Delete; without the price grain no Prices; a floor reach said', () => {
    const t = words('en')
    const sales = textOf(draw(file(), SALES))
    expect(sales).toContain(t('details.ownerOnly'))
    expect(sales).not.toContain(t('details.deleteWhy'))
    expect(textOf(draw(file(), OWNER, { seesPrices: false }))).not.toContain(t('add.priced'))
    expect(textOf(draw(file({ audiences: ['FLOOR'] }), OWNER))).toContain(t('acts.who.floor'))
    // A paper born priced: the chip pressed and held, its words instead of the hint.
    expect(textOf(draw(file({ priced: true, bornPriced: true, made: 'GENERATED' }), OWNER))).toContain(t('acts.held.bornPriced'))
    // After a new version the file is read again: the window waits (no stale facts).
    expect(textOf(draw(null, OWNER))).toContain(t('details.title'))
  })

  it('the customer\'s face never draws it (the portal reads no office window); the office body draws it from its own read', () => {
    const read: OrderFilesRead = { order: ORDER, groups: [{ key: 'ORDER', words: { en: 'Order & thread', it: 'Ordine e conversazione' }, files: [file()], leftOut: 0, measurementsLeftOut: 0 }], total: 1, truncated: false }
    const t = words('en')
    const acts = state()
    const office = textOf(render(createElement(OrderFilesBody, { model: { read, problem: null, selected: [], canShare: true, may: OWNER, versionsHere: true, acts }, party: { name: 'Seed Customer One' } })))
    expect(office).toContain(t('details.versions'))
    const portal = textOf(render(createElement(OrderFilesBody, { model: { read, problem: null, selected: [], canShare: false, face: 'customer', acts }, party: null })))
    expect(portal).not.toContain(t('details.versions'))
    expect(portal).not.toContain('Seed Customer One')
  })
})

describe('owr-s2-13 step 2 — the same commands as before; one path per job', () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('the hook sends each act at once with the commands it had (a new version, who can see, the price mark, the delete)', () => {
    const acts = source('../../../areas/_shared/record-thread/use-file-acts.ts')
    expect(acts).toContain('const detailAct = async (step: DetailStep, picked?: File) => {')
    // owr-s2-37a step 6 (pin moved, M-59): who can see it is the design's ONE choice of three (Office only · the customer · Floor) — the same
    // visibility command, with the floor's site when the floor is chosen.
    for (const command of ['await addVersion(api, item.id, picked,', "await setVisibility(api, item, see, customerId, floor?.site ?? null)" /* owr-s2-38 step 5 (pin moved): the ONE floor-site rule */, "await setFilePriced(api, item.id, { priced: step === 'priced', version: item.version })", 'await deleteDocument(api, item.id, { version: item.version, reason: asked.reason.trim() })']) expect(acts, command).toContain(command)
    expect(acts).toContain("if (kind === 'details') return setWindow({ kind, fileId: first.id, name: '', reason: '' })")
    // The old New version… and Mark as priced? windows went (their acts are in the window now).
    const windows = source('./view/FileActWindows.tsx')
    for (const gone of ['NewVersionDialog', 'PricedDialog']) expect(windows, gone).not.toContain(gone)
    const container = source('../../../areas/_shared/record-thread/use-order-files.ts')
    // s3-files (N31, pin moved): the order's "Versions and details…" opens the versions-only window (no "who can see", no prices choice);
    // Rename… keeps its window; the tile's ⋯ is tileMenuOf (tiles.ts), no more cardMenuOf on screen.
    expect(container).toContain("if (act === 'details') return fileActs.actActions.onActChange({ kind: 'details', fileId, name: '', reason: '', only: 'versions' })")
    expect(container).toContain("if (act === 'rename') return fileActs.openAct(act, [fileId])")
    expect(source('./view/FilesView.tsx')).toContain('tileMenuOf(file, {')
  })
})
