import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { render, textOf } from '../parts/testing'
import { detailSeeTo, detailsOf, floorChoiceHeld, orderFileActsOf, sameAudiences, type FileActsState, type FloorHeld, type OrderFile, type OrderFilesMay } from './model'
import { FileDetailsWindow } from './view/FileDetailsWindow'

/**
 * owr-s2-37a step 6 (look round 6 M-59; prototype files.js:67 "Who can see it": Office only · the customer · Floor — ONE choice) — the Floor
 * choice of "Versions and details…": the SAME visibility command as before, with the site of the order's live work orders; held in words
 * for a priced file (the floor sees no price), a measurement sheet, or before the work orders. Made-up data only (SEED-SO-0002).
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
  id: 'mock',
  name: 'Race suit mockup.pdf',
  kind: 'DOCUMENT',
  category: null,
  contentType: 'application/pdf',
  sizeBytes: 2048,
  versionNo: 1,
  at: '2026-11-26T08:00:00Z',
  from: { type: 'SalesOrder', id: ORDER.id, label: ORDER.number },
  line: null,
  audience: 'OFFICE_ONLY',
  bodyData: false,
  alsoOn: [],
  alsoOnOther: 0,
  inThread: null,
  version: 4,
  versions: 1,
  addedBy: { kind: 'PERSON', name: 'Otto Owner' },
  ...over,
})
const state: FileActsState = { window: { kind: 'details', fileId: 'mock', name: '', reason: '' }, busy: false, problem: null, notice: null, party: 'Seed Racing' }
const draw = (one: OrderFile, may: OrderFilesMay, held: FloorHeld | null, locale: 'it' | 'en' = 'en') =>
  render(
    createElement(FileDetailsWindow, {
      window: { kind: 'details', fileId: 'mock', name: '', reason: '' },
      file: one,
      state,
      details: detailsOf(orderFileActsOf(one, { orderId: ORDER.id, may, readOnly: false, now: NOW, versions: true })),
      group: 'Order & thread',
      party: { name: 'Seed Racing' },
      floor: { held },
    }),
    locale,
  )
const words = (locale: 'it' | 'en', ns = 'record-thread-files-view') => createTranslator(locale, messagesFor(locale, [ns])[ns]!)
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-37a step 6: "Who can see it" — ONE choice of three, as the design (Office only · the customer · Floor)', () => {
  it('each choice\'s visibility: the office always; the customer OR the floor; a link the file has stays', () => {
    expect(detailSeeTo(['OFFICE', 'PARTNER'], 'FLOOR')).toEqual(['OFFICE', 'FLOOR'])
    expect(detailSeeTo(['OFFICE', 'FLOOR'], 'CUSTOMER')).toEqual(['OFFICE', 'PARTNER'])
    expect(detailSeeTo(['OFFICE', 'FLOOR', 'PARTNER'], 'OFFICE')).toEqual(['OFFICE'])
    expect(detailSeeTo(['OFFICE', 'LINK'], 'FLOOR')).toEqual(['OFFICE', 'LINK', 'FLOOR'])
    expect(sameAudiences(['FLOOR', 'OFFICE'], ['OFFICE', 'FLOOR'])).toBe(true)
    expect(sameAudiences(['OFFICE'], ['OFFICE', 'FLOOR'])).toBe(false)
  })

  it('the floor wall said first: a priced file never, a measurement sheet never, no site (no work order yet, or two sites) waits', () => {
    expect(floorChoiceHeld({ priced: true, bodyData: false }, 'site-1')).toBe('priced')
    expect(floorChoiceHeld({ priced: false, bodyData: true }, 'site-1')).toBe('sheet')
    expect(floorChoiceHeld({ priced: false, bodyData: false }, null)).toBe('noSite')
    expect(floorChoiceHeld({ priced: false, bodyData: false }, undefined)).toBe('noSite')
    expect(floorChoiceHeld({ priced: false, bodyData: false }, 'site-1')).toBeNull()
  })

  it('the window: three chips for who may share; Floor pressed when the floor sees it (then Office only is not); Floor may be pressed', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const text = textOf(draw(file(), OWNER, null, locale))
      for (const said of [t('add.audience.OFFICE'), 'Seed Racing', t('add.audience.FLOOR')]) expect(text, `${locale}: ${said}`).toContain(said)
    }
    const floorChip = (html: string) => html.slice(html.lastIndexOf('<button', html.indexOf('>Floor<')), html.indexOf('>Floor<'))
    const officeChip = (html: string) => html.slice(html.lastIndexOf('<button', html.indexOf('>Office only<')), html.indexOf('>Office only<'))
    const office = draw(file(), OWNER, null)
    expect(floorChip(office)).toContain('aria-pressed="false"')
    expect(floorChip(office)).not.toContain('disabled')
    expect(officeChip(office)).toContain('aria-pressed="true"')
    const onFloor = draw(file({ audiences: ['FLOOR'] }), OWNER, null)
    expect(floorChip(onFloor)).toContain('aria-pressed="true"')
    expect(officeChip(onFloor)).toContain('aria-pressed="false"')
    // the choice is said by its chip: the old "set on the work order" line goes where Floor is a choice
    expect(textOf(onFloor)).not.toContain(words('en')('acts.who.floor'))
  })

  it('held in words: a priced file (the floor sees no price), a sheet, no site; who may not share reads "Only the owner…"', () => {
    const t = words('en')
    const p = words('en', 'record-files')
    expect(floorChipDisabled(draw(file({ priced: true }), OWNER, 'priced'))).toBe(true)
    expect(textOf(draw(file({ priced: true }), OWNER, 'priced'))).toContain(p('priced.floor'))
    expect(textOf(draw(file(), OWNER, 'sheet'))).toContain(t('details.floor.sheet'))
    expect(textOf(draw(file(), OWNER, 'noSite'))).toContain(t('details.floor.noSite'))
    expect(floorChipDisabled(draw(file(), SALES, null))).toBe(true)
    expect(textOf(draw(file(), SALES, null))).toContain(t('details.ownerOnly'))
    for (const locale of LOCALES) for (const key of ['details.floor.sheet', 'details.floor.noSite']) expect(words(locale)(key), `${locale} ${key}`).not.toBe(key)
  })

  it('the hook: the SAME visibility command — the floor with the site of the order\'s live work orders; never sent without one', () => {
    const acts = source('../../../areas/_shared/record-thread/use-file-acts.ts')
    expect(acts).toContain("step === 'floor' ? detailSeeTo(item.visibility, 'FLOOR')")
    expect(acts).toContain('if (see && sameAudiences(see, item.visibility)) return')
    // owr-s2-38 step 5 (pins moved): the site through the ONE floor-site rule `floorSiteFor` (the bulk "Who can see N…" uses it too)
    expect(acts).toContain('const floor = see ? floorSiteFor(see, latest.current.floorSiteId) : null')
    expect(acts).toContain('if (see && !floor) return')
    expect(acts).toContain('await setVisibility(api, item, see, customerId, floor?.site ?? null)')
    expect(source('../../../areas/_shared/record-thread/file-acts-api.ts')).toContain("...(visibility.includes('FLOOR') && floorSiteId ? { floorSiteId } : {})")
    expect(source('../../../areas/_shared/record-thread/use-order-files.ts')).toContain('floorSiteId, // owr-s2-37a step 6 (M-59)')
    expect(source('./view/FilesView.tsx')).toContain('floor={{ held: file ? floorChoiceHeld(file, read.floorSiteId) : null }')
  })

  it('the wall stays the server\'s too: a priced file is never shared with a floor (B-CP-014), FLOOR names its site', () => {
    const server = source('../../../../../factory-api/src/platform/files/files.ts')
    expect(server).toContain('const pricedProblem = pricedFileProblem({ priced: before.priced, visibility: sharing.visibility })')
    expect(source('../../../../../factory-api/src/platform/files/rules.ts')).toContain("'Name the site whose floor sees the file.'")
  })
})

function floorChipDisabled(html: string): boolean {
  const at = html.indexOf('>Floor<')
  return html.slice(html.lastIndexOf('<button', at), at).includes('disabled')
}
