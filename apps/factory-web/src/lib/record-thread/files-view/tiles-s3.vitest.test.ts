import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { render, textOf } from '../parts/testing'
import { orderFilesOf, type OrderFile, type OrderFilesMay, type OrderFilesRead } from './model'
import { afterPrintActOf, afterPrintNoticeOf, fromWordsOf, NO_CHANGE, removedByOf, removedFilesOf, tileChangeOf, tileFilesOf, tileMenuOf, tilesBulkOf, type RemovedFile, type TileDoors } from './tiles'
import { removedStateOf } from './use-tile-removal'
import { viewerFilesOf } from './use-order-file-viewer'
import { OrderFilesBody } from './view/FilesView'
import { AfterPrintNotice, OrderAfterPrintNotice } from '../../../areas/sales/orders/record/view/AfterPrintNotice'

// The DS Modal opens only in a browser (after hydration, in a portal): here it draws in place, so a window's words are read.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, children, footer }: { open: boolean; title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) =>
    open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title as never), createElement('p', null, subtitle as never), children as never, footer as never) : null
  return { ...actual, Modal }
})
// The notice's [Print again…] opens today's window (drawn closed here: never asked).
vi.mock('../../../areas/sales/orders/record/print/PrintAgainWindow', () => ({ PrintAgainWindow: ({ open }: { open: boolean }) => (open ? createElement('section', { role: 'dialog' }, 'print again') : null) }))

/**
 * s3-files (owner round 12-17, N11 + N31 "Files like Gmail"; contract session-3/build/pr1-files-contract.md § 4, § 5, § 7): the ONE list
 * of tiles on both doors — the ⋯ and the bar act only where the read's `canChange` says yes; "Removed (n)" with Put back; the ONE viewer
 * walks every file in the tiles' order, with Download all; the office's notice when the customer changed a file after the print.
 * Made-up data only (SEED-SO-0002, Seed Customer One).
 */

const ORDER = { id: 'so-seed-0002', number: 'SEED-SO-0002' }
const MAY: OrderFilesMay = { upload: true, delete: true, share: true, ask: false, askCustomer: false }
const NOW = Date.parse('2026-12-17T10:00:00Z')
const ALL_DOORS: TileDoors = { change: true, remove: true, versions: true, send: true, prices: true, chat: true }
const file = (id: string, over: Partial<OrderFile> = {}): OrderFile => ({
  id,
  name: `${id}.pdf`,
  kind: 'DOCUMENT',
  category: null,
  contentType: 'application/pdf',
  sizeBytes: 2048,
  versionNo: 1,
  at: '2026-12-12T10:00:00Z',
  from: { type: 'SalesOrder', id: ORDER.id, label: ORDER.number },
  line: null,
  audience: 'OFFICE_ONLY',
  bodyData: false,
  alsoOn: [],
  alsoOnOther: 0,
  inThread: null,
  ...over,
})
const readOf = (...files: OrderFile[]): OrderFilesRead => ({ order: ORDER, groups: [{ key: 'ORDER', words: { en: 'Order & thread', it: 'Ordine e conversazione' }, files, leftOut: 0, measurementsLeftOut: 0 }], total: files.length, truncated: false })
const words = (locale: 'it' | 'en') => createTranslator(locale, messagesFor(locale, ['record-thread-files-view'])['record-thread-files-view']!)
const acts = (menu: ReturnType<typeof tileMenuOf>) => menu.map((part) => part.map((item) => item.act))
const YES = { rename: true, replace: true, remove: true }
const NO = { rename: false, replace: false, remove: false }

describe('s3-files: the ⋯ and the bar act only where `canChange` says yes', () => {
  it('what may change: the read\'s canChange; Read-only nothing; the portal nothing before the server says it; the office today\'s own acts', () => {
    const base = { orderId: ORDER.id, may: MAY, readOnly: false, now: NOW }
    expect(tileChangeOf(file('a', { canChange: { rename: true, replace: false, remove: true } }), { ...base, face: 'customer' })).toEqual({ rename: true, replace: false, remove: true })
    expect(tileChangeOf(file('a', { canChange: YES }), { ...base, face: 'office', readOnly: true })).toBe(NO_CHANGE)
    expect(tileChangeOf(file('a', { canChange: NO, version: 2 }), { ...base, face: 'office' })).toEqual(NO)
    expect(tileChangeOf(file('a', { version: 2 }), { ...base, face: 'customer' })).toBe(NO_CHANGE)
    // The office before the server half: its own file at a version may change as today; a work order's file changes on its own page.
    expect(tileChangeOf(file('a', { version: 2 }), { ...base, face: 'office' })).toEqual(YES)
    expect(tileChangeOf(file('a', { version: 2, from: { type: 'WorkOrder', id: 'wo-41', label: 'WO-0041' } }), { ...base, face: 'office' })).toEqual(NO)
  })

  it('the ⋯ in the design\'s parts: Rename · Replace · Versions | Send · Has prices · Show in the chat | Remove — each only where it acts', () => {
    const own = file('own', { version: 3, versions: 2, inThread: { messageId: 'm1' } })
    const menu = (one: OrderFile, over: Partial<Parameters<typeof tileMenuOf>[1]> = {}) => tileMenuOf(one, { face: 'office', change: YES, orderId: ORDER.id, may: MAY, readOnly: false, seesPrices: true, doors: ALL_DOORS, ...over })
    expect(acts(menu(own))).toEqual([['rename', 'replace', 'versions'], ['send', 'prices', 'chat'], ['remove']])
    expect(menu(own)[0]![2]).toEqual({ act: 'versions', count: 2 })
    // canChange no: no Rename, Replace, Remove — the rest stays where its door is.
    expect(acts(menu(own, { change: NO }))).toEqual([['versions'], ['send', 'prices', 'chat']])
    // Without the host's door the item is never drawn; nothing left: no ⋯ at all.
    expect(acts(menu(own, { doors: { ...ALL_DOORS, change: false, remove: false } }))).toEqual([['versions'], ['send', 'prices', 'chat']])
    expect(menu(file('plain'), { change: NO })).toEqual([])
    // Send only with the share right and not shared yet; Has prices only with the price right (a paper born priced: said, held).
    expect(acts(menu(own, { may: { ...MAY, share: false } }))[1]).toEqual(['prices', 'chat'])
    expect(acts(menu({ ...own, audience: 'CUSTOMER_CAN_SEE' }))[1]).toEqual(['prices', 'chat'])
    expect(acts(menu(own, { seesPrices: false }))[1]).toEqual(['send', 'chat'])
    expect(menu({ ...own, priced: true, bornPriced: true })[1]![1]).toEqual({ act: 'prices', checked: true, held: 'acts.held.bornPriced' })
    // Read-only: no Send, no Has prices (Show in the chat only reads).
    expect(acts(menu(own, { readOnly: true, change: NO }))).toEqual([['versions'], ['chat']])
    // The customer's face: Rename · Replace | Remove — never Versions, Send, Has prices or the chat.
    expect(acts(menu(own, { face: 'customer' }))).toEqual([['rename', 'replace'], ['remove']])
    expect(menu(own, { face: 'customer', change: NO })).toEqual([])
  })

  it('the bar: Download N every chosen file; Remove N only those that may be removed', () => {
    const chosen = [file('a', { canChange: YES }), file('b', { canChange: NO }), file('c', { canChange: { ...NO, remove: true } })]
    expect(tilesBulkOf(chosen, (one) => one.canChange ?? NO)).toEqual({ download: ['a', 'b', 'c'], remove: ['a', 'c'] })
  })

  it('drawn on the portal: no ⋯ and no Remove N where canChange says no; both where it says yes and the host removes', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const draw = (canChange: OrderFile['canChange'], remove = true) =>
        render(createElement(OrderFilesBody, { model: { read: readOf(file('sizes', { canChange, from: { type: 'SalesOrder', id: ORDER.id, label: ORDER.number, side: 'CUSTOMER' } })), problem: null, selected: ['sizes'], canShare: false, face: 'customer' }, party: null, actions: { onOrderSelect: () => undefined, onTileAct: () => undefined, ...(remove ? { onTilesRemove: () => undefined } : {}) } }), locale)
      const no = draw(NO)
      expect(no, locale).not.toContain(t('acts.menu.label', { name: 'sizes.pdf' }))
      expect(textOf(no), locale).not.toContain(t('tiles.bulkRemove', { count: 1 }))
      const yes = draw(YES)
      expect(yes, locale).toContain(t('acts.menu.label', { name: 'sizes.pdf' }))
      expect(textOf(yes), locale).toContain(t('tiles.bulkRemove', { count: 1 }))
      expect(textOf(draw(YES, false)), locale).not.toContain(t('tiles.bulkRemove', { count: 1 }))
      // "from you" on the customer's own file; never an office person's name.
      expect(textOf(yes), locale).toContain(t('tiles.from.you'))
    }
  })

  it('"from <who>": the portal "from you" / "from the factory"; the office the customer\'s person by name, else "the factory"', () => {
    const customerSide = file('a', { from: { type: 'SalesOrder', id: ORDER.id, label: ORDER.number, side: 'CUSTOMER', name: 'Ada Seed' } })
    const factorySide = file('b', { from: { type: 'SalesOrder', id: ORDER.id, label: ORDER.number, side: 'FACTORY', name: 'Sam Sales' } })
    expect([fromWordsOf(customerSide, 'customer'), fromWordsOf(factorySide, 'customer')]).toEqual([{ key: 'tiles.from.you' }, { key: 'tiles.from.factory' }])
    expect([fromWordsOf(customerSide, 'office'), fromWordsOf(factorySide, 'office')]).toEqual([{ key: 'tiles.from.name', params: { name: 'Ada Seed' } }, { key: 'tiles.from.factory' }])
    // Before the server sends `side`: the office's "added by" (a person or the floor of ours: the factory).
    expect(fromWordsOf(file('c', { addedBy: { kind: 'CUSTOMER', name: 'Seed Customer One' } }), 'office')).toEqual({ key: 'tiles.from.name', params: { name: 'Seed Customer One' } })
    expect(fromWordsOf(file('d', { addedBy: { kind: 'FLOOR', name: null } }), 'office')).toEqual({ key: 'tiles.from.factory' })
    expect(fromWordsOf(file('e'), 'office')).toBeNull()
  })
})

describe('s3-files: "Removed (n)" — the removed read, who removed it, Put back', () => {
  const raw = [
    { id: 'old', name: 'Old sizes.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sizeBytes: 900, status: 'REMOVED', removedAt: '2026-12-10T09:00:00Z', removedBy: { side: 'CUSTOMER' as const, name: 'Ada Seed' }, canPutBack: true },
    { id: 'live', name: 'Live.pdf', contentType: 'application/pdf', sizeBytes: 100, status: 'AVAILABLE' },
    { id: 'new', name: 'Logo v1.pdf', contentType: 'application/pdf', sizeBytes: 300, removedAt: '2026-12-12T09:00:00Z', removedBy: 'Sam Sales' },
  ]

  it('only what the read says is removed, newest first; Put back only where the server says so (an older server: no fold)', () => {
    expect(removedFilesOf(raw).map((one) => [one.id, one.canPutBack])).toEqual([
      ['new', false],
      ['old', true],
    ])
    expect(removedStateOf({ files: [raw[1]!] })).toEqual({ files: [], problem: false })
    expect(removedStateOf({ failed: 'passing' })).toEqual({ files: [], problem: true })
    expect(removedStateOf({ failed: 'quiet' })).toEqual({ files: [], problem: false })
  })

  it('who removed it: the portal "you" / "the factory"; the office the person by name, else the side', () => {
    const by = (removedBy: RemovedFile['removedBy']) => ({ removedBy })
    expect(removedByOf(by({ side: 'CUSTOMER', name: 'Ada Seed' }), 'customer')).toEqual({ key: 'tiles.removed.byYou' })
    expect(removedByOf(by({ side: 'FACTORY', name: 'Sam Sales' }), 'customer')).toEqual({ key: 'tiles.removed.byFactory' })
    expect(removedByOf(by({ side: 'CUSTOMER', name: 'Ada Seed' }), 'office')).toEqual({ key: 'tiles.removed.byName', params: { name: 'Ada Seed' } })
    expect(removedByOf(by({ side: 'CUSTOMER' }), 'office')).toEqual({ key: 'tiles.removed.byCustomer' })
    expect(removedByOf(by('Sam Sales'), 'office')).toEqual({ key: 'tiles.removed.byName', params: { name: 'Sam Sales' } })
    expect(removedByOf(by(null), 'office')).toBeNull()
  })

  it('drawn under the tiles in both languages: the count, the struck name, who and when; Put back only where it can come back', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const draw = (putBack: boolean) => render(createElement(OrderFilesBody, { model: { read: readOf(file('carton')), problem: null, selected: [], canShare: false, removed: { files: removedFilesOf(raw), problem: false } }, party: null, actions: putBack ? { onPutBack: () => undefined } : {} }), locale)
      const html = draw(true)
      for (const said of [t('tiles.removed.title'), t('tiles.removed.hint'), t('tiles.removed.byName', { name: 'Ada Seed' }), t('tiles.removed.byName', { name: 'Sam Sales' })]) expect(textOf(html), `${locale}: ${said}`).toContain(said)
      expect(html).toContain('<s class="fw-ft-name">Old sizes.xlsx</s>')
      expect(html).toContain(`aria-label="${t('tiles.putBackOf', { name: 'Old sizes.xlsx' })}"`)
      expect(html).not.toContain(`aria-label="${t('tiles.putBackOf', { name: 'Logo v1.pdf' })}"`)
      expect(draw(false)).not.toContain(t('tiles.putBack'))
      expect(textOf(html).match(/\btiles\.[a-zA-Z]/)?.[0] ?? null, locale).toBeNull()
    }
    // Nothing removed, or a removed read that failed: no fold; the failure said once.
    const none = render(createElement(OrderFilesBody, { model: { read: readOf(file('carton')), problem: null, selected: [], canShare: false, removed: { files: [], problem: true } }, party: null }), 'en')
    expect(textOf(none)).not.toContain('A removed file stays here')
    expect(textOf(none)).toContain(words('en')('tiles.removed.failed'))
  })

  it('Remove asks no "are you sure": the toast says "File removed · Undo" (Undo = Put back), each file on its own route', () => {
    const view = readFileSync(new URL('./view/FilesView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("{t('tiles.removedToast', { count: ids.length })}")
    expect(view).toContain('<Button size="sm" variant="secondary" onClick={() => onUndo(ids)}>')
    expect(view).toContain('onUndo={actions?.onPutBack}')
    const api = readFileSync(new URL('../../../areas/_shared/record-thread/file-acts-api.ts', import.meta.url), 'utf8')
    expect(api).toContain('api.post(`/files/${enc(fileId)}/remove`')
    expect(api).toContain('api.post(`/files/${enc(fileId)}/put-back`')
  })
})

describe('s3-files: the ONE viewer walks every file, in the tiles\' order, with Download all', () => {
  const read = readOf(file('carton'), file('collar', { name: 'Collar.jpg', kind: 'PHOTO', contentType: 'image/jpeg' }), file('sizes', { name: 'Sizes.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))

  it('the tiles are drawn in the order the viewer walks (one flat list on both faces); the hosts walk that same list', () => {
    const html = render(createElement(OrderFilesBody, { model: { read, problem: null, selected: [], canShare: false }, party: null }), 'en')
    const drawn = [...html.matchAll(/data-card-id="([^"]+)"/g)].map((match) => match[1])
    expect(drawn).toEqual(tileFilesOf(read, 'office').map((one) => one.id))
    expect(tileFilesOf(read, 'customer').map((one) => one.id)).toEqual(['carton', 'collar', 'sizes'])
    const office = readFileSync(new URL('../../../areas/_shared/record-thread/use-order-files.ts', import.meta.url), 'utf8')
    expect(office).toContain('const listed = useMemo(() => (read ? orderShownFilesOf(orderSectionsOf(read)) : null), [read])')
    expect(office).toContain('const viewer = useOrderFileViewer({ files: listed,')
    const portal = readFileSync(new URL('../../../portal/customer/orders/OrderPage.tsx', import.meta.url), 'utf8')
    expect(portal).toContain("return read ? orderShownFilesOf(orderSectionsOf(read, 'customer')).filter((file) => !file.documentWords) : null")
  })

  it('open: ← / → over every file ("1 of 3"), Download, and Download all where the host zips and there is more than one file', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const viewer = { files: viewerFilesOf(orderFilesOf(read), new Map(), new Set()), index: 0, returnTo: null }
      const draw = (one: OrderFilesRead, zip: boolean) => render(createElement(OrderFilesBody, { model: { read: one, problem: null, selected: [], canShare: false, viewer: { ...viewer, files: viewer.files.slice(0, one.total) } }, party: null, actions: zip ? { onDownloadAll: () => undefined } : {} }), locale)
      const html = textOf(draw(read, true))
      expect(html).toContain(locale === 'en' ? '1 of 3' : '1 di 3')
      expect(html).toContain(t('tiles.downloadAll'))
      expect(textOf(draw(read, false))).not.toContain(t('tiles.downloadAll'))
      expect(textOf(draw(readOf(file('carton')), true))).not.toContain(t('tiles.downloadAll'))
    }
  })
})

describe('s3-files: the notice after the print — "<customer> replaced <file> after the print. Check the papers." [Print again…] [Seen]', () => {
  const change = { at: '2026-12-16T15:00:00Z', act: 'REPLACED', fileId: 'sizes', fileName: 'Sizes v2.xlsx', by: 'Ada Seed' }

  it('the act in our words; the sentence names the file (by the change, else the list), the person (else the customer)', () => {
    expect(['REPLACED', 'new_version', 'REMOVED', 'PUT_BACK', 'restored', 'RENAMED', 'ADDED'].map(afterPrintActOf)).toEqual(['replaced', 'replaced', 'removed', 'putBack', 'putBack', 'changed', 'added'])
    expect(afterPrintNoticeOf(change, null, 'Seed Customer One')).toEqual({ key: 'tiles.after.replaced', params: { who: 'Ada Seed', file: 'Sizes v2.xlsx' }, fileId: 'sizes' })
    expect(afterPrintNoticeOf({ ...change, fileName: null, by: null }, [{ id: 'sizes', name: 'Sizes.xlsx' }], 'Seed Customer One')).toEqual({ key: 'tiles.after.replaced', params: { who: 'Seed Customer One', file: 'Sizes.xlsx' }, fileId: 'sizes' })
    expect(afterPrintNoticeOf({ ...change, act: 'REMOVED', fileName: null }, [], 'Seed Customer One')).toEqual({ key: 'tiles.after.removedSome', params: { who: 'Ada Seed' }, fileId: 'sizes' })
    expect(afterPrintNoticeOf(null, [], 'Seed Customer One')).toBeNull()
  })

  it('drawn in both languages: the sentence, Check the papers, [Print again…] only where it is offered, [Seen]; no change: nothing', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const draw = (mayPrintAgain: boolean, one: typeof change | null = change, withSee = true) => render(createElement(AfterPrintNotice, { change: one, orderId: ORDER.id, companyId: 'company-a', customer: 'Seed Customer One', files: null, mayPrintAgain, see: withSee ? () => Promise.resolve() : undefined }), locale)
      const html = draw(true)
      for (const said of [t('tiles.after.replaced', { who: 'Ada Seed', file: 'Sizes v2.xlsx' }), t('tiles.after.check'), t('tiles.after.printAgain'), t('tiles.after.seen')]) expect(textOf(html), `${locale}: ${said}`).toContain(said)
      expect(html).toContain(`aria-label="${t('tiles.after.label')}"`)
      expect(textOf(draw(false))).not.toContain(t('tiles.after.printAgain'))
      expect(textOf(draw(false))).toContain(t('tiles.after.seen'))
      expect(textOf(draw(false, change, false))).not.toContain(t('tiles.after.seen')) // no route handed: no [Seen]
      expect(draw(true, null)).toBe('')
    }
  })

  it('[Seen] posts the one route (the container\'s; the view fetches nothing); the tile the notice names says so; the Files tab mounts both', () => {
    const api = readFileSync(new URL('../../../areas/_shared/record-thread/file-acts-api.ts', import.meta.url), 'utf8')
    expect(api).toContain('api.post(`/sales/orders/${enc(orderId)}/file-change-seen`')
    const container = readFileSync(new URL('../../../areas/_shared/record-thread/use-order-files.ts', import.meta.url), 'utf8')
    expect(container).toContain('onFileChangeSeen: () => seeFileChange(api, orderId)')
    const notice = readFileSync(new URL('../../../areas/sales/orders/record/view/AfterPrintNotice.tsx', import.meta.url), 'utf8')
    expect(notice).not.toMatch(/lib\/session|lib\/api\//)
    const html = render(createElement(OrderFilesBody, { model: { read: readOf(file('sizes'), file('carton')), problem: null, selected: [], canShare: false, changedAfterPrint: 'sizes' }, party: null }), 'en')
    const tile = (id: string) => html.slice(html.indexOf(`data-card-id="${id}"`), html.indexOf('</li>', html.indexOf(`data-card-id="${id}"`)))
    expect(textOf(tile('sizes'))).toContain(words('en')('tiles.changedAfterPrint'))
    expect(textOf(tile('carton'))).not.toContain(words('en')('tiles.changedAfterPrint'))
    const tab = readFileSync(new URL('../../../areas/sales/orders/record/view/FilesTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain('<OrderAfterPrintNotice order={order} model={model} actions={actions} />')
    expect(notice).toContain('see={actions?.files?.onFileChangeSeen}')
    expect(tab).toContain('changedAfterPrint: order.customerFileChangedAfterPrint?.fileId ?? null')
  })

  // s3-after-print (plan § 2, N11 "after Print"): the SAME notice, by the one mount, at the top of Overview.
  it('Overview shows the same notice above "Where it is now": the customer by its short name, Print again… only on a printed order for who prints', () => {
    const overview = readFileSync(new URL('../../../areas/sales/orders/record/view/OverviewTab.tsx', import.meta.url), 'utf8')
    const flow = overview.slice(overview.indexOf('function FlowOverview'))
    expect(flow.indexOf('<OrderAfterPrintNotice order={order} model={model} actions={actions} />')).toBeGreaterThan(0)
    expect(flow.indexOf('<OrderAfterPrintNotice')).toBeLessThan(flow.indexOf('<WhereCard'))
    const t = words('en')
    const draw = (over: object, printStart = true) =>
      textOf(render(createElement(OrderAfterPrintNotice, { order: { id: ORDER.id, companyId: 'company-a', status: 'IN_PRODUCTION', party: { code: 'C-ONE', legalName: 'Seed Customer One SRL', tradeName: 'Seed One' }, chain: { printedAt: '2026-12-10T08:00:00Z' }, customerFileChangedAfterPrint: { ...change, by: null }, ...over } as never, model: { can: { printStart }, files: null } as never, actions: { files: { onFileChangeSeen: async () => undefined } } as never }), 'en'))
    expect(draw({})).toContain(t('tiles.after.replaced', { who: 'Seed One', file: 'Sizes v2.xlsx' }))
    expect([draw({}).includes(t('tiles.after.printAgain')), draw({}).includes(t('tiles.after.seen'))]).toEqual([true, true])
    expect(draw({}, false)).not.toContain(t('tiles.after.printAgain'))
    expect(draw({ chain: { printedAt: null } })).not.toContain(t('tiles.after.printAgain'))
    expect(draw({ customerFileChangedAfterPrint: null })).toBe('')
  })
})
