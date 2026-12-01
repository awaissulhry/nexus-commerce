import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { render, textOf } from '../parts/testing'
import { ddmmOf } from './day'
import { uploadChoices } from '../../../record-panels/model'
import { orderFilesSchema } from '../../../areas/_shared/record-thread/api'
import { addGroupOf, addGroupsOf, detailsOf, orderFileActsOf, placeForGroup, type OrderFile, type OrderFilesMay, type UploadAsk, type UploadPlace } from './model'
import { AddFileWindow } from './view/AddFileWindow'
import { FileDetailsWindow } from './view/FileDetailsWindow'

/**
 * owr-s2-16 step 4 — owr-s2-9c's reads on the order's files (#2353, order-files.ts), as the design (prototype files.js `fadd`, `fdoc`):
 * "Add a file" › Where it belongs gains Quality · Shipments (the read's `places`, only where the reader may upload; each announced in its
 * own company), Who can see it gains Floor (the read's `floorSiteId`, for who may share); "Versions and details…" lists each earlier
 * version by name and day (`earlier[]`). Written; run by the lead rule (heavy.sh, the changed area).
 */

vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, children, footer }: { open: boolean; title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) =>
    open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title as never), createElement('p', null, subtitle as never), children as never, footer as never) : null
  return { ...actual, Modal }
})

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'it' | 'en') => createTranslator(locale, messagesFor(locale, ['record-thread-files-view'])['record-thread-files-view']!)
const ORDER = { id: 'so-seed-2', number: 'SEED-SO-0002' }
const OWNER: OrderFilesMay = { upload: true, delete: true, share: true, ask: true, askCustomer: true }

const kinds = uploadChoices({ can: { share: true }, party: { id: 'party-1', name: 'Seed Customer One', emails: [] }, record: { type: 'SalesOrder', siteId: 'site-a1', companyId: 'company-a' } })
const places: UploadPlace[] = [
  { key: 'order', record: { type: 'SalesOrder', id: ORDER.id }, kind: 'order', audiences: kinds.audiences },
  { key: 'qi:in-1', record: { type: 'Inspection', id: 'in-1' }, kind: 'quality', what: 'SEED-QI-0001', audiences: ['OFFICE'], companyId: 'company-a' },
  { key: 'qi:in-2', record: { type: 'Inspection', id: 'in-2' }, kind: 'quality', what: 'SEED-QI-0002', audiences: ['OFFICE'], companyId: 'company-a' },
  { key: 'sh:sh-1', record: { type: 'Shipment', id: 'sh-1' }, kind: 'shipment', what: 'SEED-SH-0011', audiences: ['OFFICE'], companyId: 'company-b' },
]
const ask = (over: Partial<UploadAsk> = {}): UploadAsk => ({ files: [], kind: 'ATTACHMENT', audience: 'OFFICE', kinds: kinds.kinds, audiences: kinds.audiences, places, place: 'order', byFile: true, name: '', ...over })

describe('Where it belongs: Quality · Shipments from the read\'s places', () => {
  it('the chips in the design\'s order, a group only with a place in it', () => {
    expect(addGroupsOf(places)).toEqual(['order', 'quality', 'shipments'])
    expect(addGroupOf({ kind: 'quality' })).toBe('quality')
    expect(addGroupOf({ kind: 'shipment' })).toBe('shipments')
    expect(placeForGroup(places, 'quality', 'order')).toBe('qi:in-1')
  })
  it('the window draws them; a group of two asks which one (by the read\'s label)', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const html = render(createElement(AddFileWindow, { ask: ask({ place: 'qi:in-2' }), party: { name: 'Seed Customer One' }, busy: false, number: ORDER.number }), locale)
      for (const shown of [t('add.group.quality'), t('add.group.shipments'), t('add.whichInspection'), 'SEED-QI-0001', 'SEED-QI-0002']) expect(textOf(html) + html, `${locale}: ${shown}`).toContain(shown)
      const one = render(createElement(AddFileWindow, { ask: ask({ place: 'sh:sh-1' }), party: null, busy: false, number: ORDER.number }), locale)
      expect(textOf(one)).not.toContain(t('add.whichShipment'))
    }
  })
  it('the read: places + floorSiteId optional (an older answer: none); a bad shape reads as none', () => {
    const base = { order: ORDER, groups: [], total: 0, truncated: false }
    const read = orderFilesSchema.parse({ ...base, places: { inspections: [{ id: 'in-1', label: 'SEED-QI-0001', companyId: 'company-a' }], shipments: [] }, floorSiteId: 'site-a1' })
    expect(read.places?.inspections[0]?.companyId).toBe('company-a')
    expect(read.floorSiteId).toBe('site-a1')
    const old = orderFilesSchema.parse(base)
    expect(old.places).toBeUndefined()
    expect(orderFilesSchema.parse({ ...base, places: { inspections: 'x' } }).places).toBeUndefined()
  })
  it('the container builds them (office only), and a file is announced in its place\'s company', () => {
    const container = source('../../../areas/_shared/record-thread/use-order-files.ts')
    // owr-s3-13: the read's companyId is `string | null` (null = the order's own company) and an UploadPlace's is optional — null leaves it
    // out, so the upload announces the file in the order's company (`chosen?.companyId ?? recordCompanyId`, below)
    expect(container).toContain("...(read?.places?.inspections ?? []).map((place): UploadPlace => ({ key: `qi:${place.id}`, record: { type: 'Inspection', id: place.id }, kind: 'quality', what: place.label, audiences: ['OFFICE'], ...(place.companyId ? { companyId: place.companyId } : {}) })),")
    expect(container).toContain("...(read?.places?.shipments ?? []).map((place): UploadPlace => ({ key: `sh:${place.id}`, record: { type: 'Shipment', id: place.id }, kind: 'shipment', what: place.label, audiences: ['OFFICE'], ...(place.companyId ? { companyId: place.companyId } : {}) })),")
    expect(source('./use-file-upload.ts')).toContain('const companyId = chosen?.companyId ?? recordCompanyId')
  })
})

describe('Who can see it: the Floor chip from the read\'s floorSiteId', () => {
  it('who may share, with the order\'s ONE floor site: Office only · the customer · Floor; without a site: no Floor', () => {
    expect(kinds.audiences).toContain('FLOOR')
    const none = uploadChoices({ can: { share: true }, party: null, record: { type: 'SalesOrder', siteId: null, companyId: 'company-a' } })
    expect(none.audiences).not.toContain('FLOOR')
    const t = words('en')
    expect(textOf(render(createElement(AddFileWindow, { ask: ask(), party: { name: 'Seed Customer One' }, busy: false, number: ORDER.number })))).toContain(t('add.audience.FLOOR'))
  })
  it('the container passes the site to the choices and to the upload (a floor file goes to that site)', () => {
    const container = source('../../../areas/_shared/record-thread/use-order-files.ts')
    expect(container).toContain('const floorSiteId = read?.floorSiteId ?? null')
    expect(container).toContain("record: { type: 'SalesOrder', siteId: floorSiteId, companyId: input.companyId ?? null }")
    expect(container).toContain('siteId: floorSiteId,')
  })
})

describe('Versions and details…: each earlier version by name and day', () => {
  const file = (over: Partial<OrderFile> = {}): OrderFile => ({
    id: 'spec', name: 'Spec v3.pdf', kind: 'DOCUMENT', category: null, contentType: 'application/pdf', sizeBytes: 2048, versionNo: 3, at: '2026-11-26T09:00:00Z',
    from: { type: 'SalesOrder', id: ORDER.id, label: ORDER.number }, line: null, audience: 'OFFICE_ONLY', bodyData: false, alsoOn: [], alsoOnOther: 0, inThread: null, version: 7, versions: 3,
    earlier: [{ versionNo: 2, name: 'Spec v2.pdf', at: '2026-11-20T09:00:00Z' }, { versionNo: 1, name: 'Spec v1.pdf', at: '2026-11-10T09:00:00Z' }], ...over,
  })
  const draw = (one: OrderFile, locale: 'it' | 'en' = 'en') =>
    render(createElement(FileDetailsWindow, { window: { kind: 'details', fileId: 'spec', name: '', reason: '' }, file: one, state: { window: { kind: 'details', fileId: 'spec', name: '', reason: '' }, busy: false, problem: null, notice: null, party: 'Seed Customer One' }, details: detailsOf(orderFileActsOf(one, { orderId: ORDER.id, may: OWNER, readOnly: false, now: Date.parse('2026-11-30T10:00:00Z'), versions: true })), group: 'Order & thread', party: { name: 'Seed Customer One' }, seesPrices: true }), locale)
  it('the one in force, then Version 2 · day and Version 1 · day with their names; Versions… still restores', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const text = textOf(draw(file(), locale))
      for (const shown of ['Spec v3.pdf', t('details.now', { n: 3 }), 'Spec v2.pdf', 'Spec v1.pdf', t('details.restoreHint')]) expect(text, `${locale}: ${shown}`).toContain(shown)
      // owr-s2-30 (look round 5 M-59, the pin moved): the earlier rows' day as the design writes it, "20/11" (prototype files.js:65).
      expect(text).toContain(t('details.earlierRow', { n: 2, day: ddmmOf('2026-11-20T09:00:00Z', locale) }))
      expect(text).toContain(t('details.earlierRow', { n: 1, day: ddmmOf('2026-11-10T09:00:00Z', locale) }))
    }
  })
  it('an older answer without `earlier`: the counted line as before', () => {
    const t = words('en')
    expect(textOf(draw(file({ earlier: undefined })))).toContain(t('version.earlier', { count: 2 }))
  })
  it('the read carries `earlier` (optional; a bad one reads as none)', () => {
    const base = { order: ORDER, total: 1, truncated: false }
    const one = { id: 'spec', name: 'Spec v3.pdf', kind: 'DOCUMENT', category: null, contentType: 'application/pdf', sizeBytes: 2048, versionNo: 3, at: '2026-11-26T09:00:00Z', from: { type: 'SalesOrder', id: ORDER.id, label: ORDER.number }, line: null, audience: 'OFFICE_ONLY', bodyData: false, alsoOn: [], alsoOnOther: 0, inThread: null }
    const group = (file: Record<string, unknown>) => ({ ...base, groups: [{ key: 'ORDER', words: { en: 'Order', it: 'Ordine' }, files: [file], leftOut: 0, measurementsLeftOut: 0 }] })
    expect(orderFilesSchema.parse(group({ ...one, earlier: [{ versionNo: 2, name: 'Spec v2.pdf', at: '2026-11-20T09:00:00Z' }] })).groups[0]!.files[0]!.earlier).toHaveLength(1)
    expect(orderFilesSchema.parse(group({ ...one, earlier: 'x' })).groups[0]!.files[0]!.earlier).toBeUndefined()
  })
  it('its words in en AND it', () => {
    for (const locale of LOCALES) for (const key of ['add.group.quality', 'add.group.shipments', 'add.whichInspection', 'add.whichShipment', 'details.earlierRow', 'details.restoreHint']) expect(words(locale)(key), `${locale} ${key}`).not.toBe(key)
  })
})
