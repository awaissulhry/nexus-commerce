import { createElement } from 'react'
import { STAYS_BECAUSE, type TakeBackView } from '@nexus/factory-domain/imports/take-back'
import { COMMERCE_IMPORTER_KEY } from '@nexus/factory-domain/product/commerce-import/importer'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { DEMO_COMPANIES } from '../../../../shell/design-data'
import { SheetImportDialog } from '../../../products/styles/import/view/SheetImportDialog'
import { at, inShell } from '../../shared/fixtures'
import type { ImportJob } from '../api'
import { blankDraft, emptyWizard } from '../model'
import { TakeBackSection, type TakeBackModel } from '../view/TakeBackSection'

/** "Take this import back", on the result of the shop's products, in every state. Made-up products. */

const uid = (n: number) => `0190f0e2-7a11-7000-8000-${String(n).padStart(12, '0')}`
const company = DEMO_COMPANIES[0].id

export const SHOP_JOB: ImportJob = {
  id: uid(1), companyId: company, importerKey: COMMERCE_IMPORTER_KEY, importerLabel: 'Products of the shop', fileId: uid(2), fileName: 'prodotti-negozio-demo.zip', fileStatus: 'AVAILABLE', sheetName: null, encoding: null, numberFormat: 'it', mapping: null,
  layout: { format: 'xlsx', sheet: null, sheets: [], encoding: null, delimiter: null, headers: [], columns: [], ignored: [], notes: [{ code: 'PRODUCTS', count: 42, names: [] }] },
  status: 'APPLIED', mode: 'APPLY', rowCount: 318, createCount: 318, updateCount: 0, unchangedCount: 0, errorCount: 0, appliedCount: 318, skippedCount: 0, issues: null, error: null,
  plannedAt: at(29, 9, 31), applyRequestedAt: at(29, 9, 33), appliedAt: at(29, 9, 34), cancelledAt: null, version: 6, createdAt: at(29, 9, 30), updatedAt: at(29, 9, 34), createdById: null, canTakeBack: true, takenBackAt: null,
}
export const TAKEN_JOB: ImportJob = { ...SHOP_JOB, id: uid(3), takenBackAt: at(29, 10, 5), version: 7 }

const KINDS = ['Giacca Touring Demo', 'Guanti Estivi Demo', 'Stivali Racing Demo', 'Pantaloni Prova', 'Calze Lunghe Esempio', 'Tuta Intera Demo']
const products = (count: number, from = 0) => Array.from({ length: count }, (_, index) => ({ id: uid(100 + from + index), code: `DEMO-${String(from + index + 1).padStart(3, '0')}`, name: KINDS[(from + index) % KINDS.length]! }))

const look = (over: Partial<TakeBackView> = {}): TakeBackView => ({ state: 'READY', may: true, at: null, products: 42, lists: 2, skus: 0, options: 0, names: products(42), changed: [], changedCount: 0, stays: [], staysCount: 0, lost: [], rest: null, ...over })
const stays = [...products(STAYS_BECAUSE.length, 50).map((product, index) => ({ kind: 'PRODUCT' as const, ...product, why: STAYS_BECAUSE[index]! })), { kind: 'PART' as const, ...products(1, 70)[0]!, count: 6, why: 'IN_USE' as const }, { kind: 'LIST' as const, id: uid(90), code: 'SOCKS-39-42-43-46', name: 'Socks 39-42 to 43-46', why: 'LIST_USED' as const }, { kind: 'LIST' as const, id: uid(91), code: 'BOOTS-36-46', name: 'Boots 36 to 46', why: 'LIST_CHANGED' as const }]
const taken = (over: Partial<TakeBackView> = {}): TakeBackView => look({ state: 'TAKEN', at: at(29, 10, 5), ...over })

export interface TakeBackDesign {
  readonly job: ImportJob
  readonly back: TakeBackModel
}
const on = (view: TakeBackView | null, over: Partial<TakeBackModel> = {}): TakeBackDesign => ({ job: view?.state === 'TAKEN' ? TAKEN_JOB : SHOP_JOB, back: { look: view, problem: null, busy: false, ...over } })

/** The wizard with the import on its result; `inline`: in place, for the tests. */
export function TakeBackDrawn({ model, inline }: { model: TakeBackDesign; inline?: boolean }) {
  const wizard = { ...emptyWizard(blankDraft(COMMERCE_IMPORTER_KEY, company, 'it')), job: model.job }
  return createElement(SheetImportDialog, {
    model: { wizard, importers: [], rights: { view: true, run: true, apply: true, people: false }, companies: DEMO_COMPANIES.map(({ id, name }) => ({ id, name })) },
    takeBack: createElement(TakeBackSection, { model: model.back }),
    ...(inline ? { inline } : {}),
  })
}
const Drawn = ({ model }: { model: TakeBackDesign }) => inShell('/products/styles', createElement(TakeBackDrawn, { model }))

export const designScreen = defineDesignScreen<TakeBackDesign>({
  screen: 'SCR-829',
  title: 'Take this import back',
  view: Drawn,
  cases: [
    { id: 'ready', label: 'After the import: all of it can go', model: on(look()), note: 'One press; the same place then says "Bring it back".' },
    { id: 'one', label: 'One product, one list', model: on(look({ products: 1, lists: 1, names: products(1) })) },
    { id: 'stays', label: 'Some of it is used: it stays, each with why', model: on(look({ products: 30, lists: 1, names: products(30), changed: products(4), changedCount: 4, stays, staysCount: stays.length })) },
    { id: 'added', label: 'It only added SKUs to products that were there', model: on(look({ products: 0, lists: 0, skus: 18, names: [] })) },
    { id: 'nothing', label: 'All of it is used: nothing can go', model: on(look({ state: 'NOTHING', products: 0, lists: 0, names: [], stays: stays.slice(0, 3), staysCount: 3 })) },
    { id: 'nothing-left', label: 'Nothing of it is left', model: on(look({ state: 'NOTHING', products: 0, lists: 0, names: [] })) },
    { id: 'no-right', label: 'May see it, not press', model: on(look({ may: false })) },
    { id: 'busy', label: 'While it goes', model: on(look(), { busy: true }) },
    { id: 'reading', label: 'Not read yet', model: on(null) },
    { id: 'error', label: 'It could not be read', model: on(null, { problem: 'problem.unavailable' }) },
    { id: 'conflict', label: 'Somebody was here before', model: on(look({ products: 41, names: products(41) }), { problem: 'problem.conflict' }) },
    { id: 'taken', label: 'Taken back: the way back', model: on(taken()) },
    { id: 'taken-lost', label: 'Taken back, and the right file came in: some cannot come back', model: on(taken({ products: 12, names: products(12), lost: products(30, 12).map((product) => ({ ...product, why: 'CODE_TAKEN' as const })), changed: products(1), changedCount: 1 })) },
    { id: 'taken-no-way', label: 'Taken back, and nothing can come back', model: on(taken({ products: 0, lists: 0, names: [], lost: products(3).map((product, index) => ({ ...product, why: index === 2 ? ('IN_USE' as const) : ('CODE_TAKEN' as const) })) })) },
    { id: 'options', label: 'Only a colour and a size are left of it', model: on(look({ products: 0, lists: 0, options: 2, names: [] })) },
    { id: 'taken-waits', label: 'Taken back, and nothing can come before another import', model: on(taken({ products: 0, lists: 0, names: [], lost: [...products(1, 20).map((product) => ({ ...product, why: 'PRODUCT_AWAY' as const })), ...products(1, 21).map((product) => ({ ...product, why: 'PART_AWAY' as const }))] })) },
    { id: 'taken-first', label: 'Taken back; a part waits for another import', model: on(taken({ products: 2, lists: 0, names: products(2), lost: products(1, 20).map((product) => ({ ...product, why: 'PRODUCT_AWAY' as const })) })) },
    { id: 'taken-rest', label: 'Taken back, and what stayed can go now', model: on(taken({ products: 12, lists: 1, names: products(12), rest: { products: 1, lists: 1, skus: 0, options: 0 } })) },
    { id: 'ready-rest', label: 'In place again, but for what could not come: it can now', model: on(look({ rest: { products: 2, lists: 0, skus: 0, options: 0 } })) },
    { id: 'ready-lost', label: 'In place again, but for what cannot come', model: on(look({ lost: products(1, 20).map((product) => ({ ...product, why: 'CODE_TAKEN' as const })) })) },
    { id: 'taken-there', label: 'Taken back, and all of it switched on again by hand', model: on(taken({ products: 0, lists: 0, names: [] })) },
  ],
})
