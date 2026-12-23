import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, chipClassesOf, chipsOf, fromBand, heldLinesOf, linesOf, mainOf, PANEL } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import { designScreen as quoteScreen } from './quotes/record/fixtures'
import { designScreen as priceListScreen } from './pricelists/record/fixtures'
import { designScreen as returnScreen } from './returns/record/fixtures'
import { designScreen as serviceScreen } from './service/record/fixtures'
import { designScreen as profileScreen } from './mtm/record/fixtures'
import { RECORD as PROFILE } from './mtm/demo/fixtures'
import { CONSUMER_CASE } from './service/demo/fixtures'

/**
 * owr-b-5b (plan § 3 D12 "one band rule for every record"; brief owr-b-5 § 1, § 3 rows 1–6, § 6; prototype ui.js:164-168 bandHTML; the
 * Owner's sample changes owr-b-12 / owr-b-14) — the six Sales record pages draw the design band: ‹ back · the title (no "· sub-part") ·
 * its ref in plain words · ONE pill · the chips, each the design's flag in its tone (chipClassOf) · ONE main · ONE ⋯ after it (the moved
 * buttons first, today's lines; owr-b-21: no Print, no Keyboard line). No Live word, no picture, no People, no `chatInBand`; a page
 * with a thread names its record, so with the office chat panel the band has no Chat. Every state before the read draws the design band.
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[], records: [] as unknown[] }))
// The frame as it is, with the band the page hands it recorded and the shell's slot under it (owr-b-21, pin moved: no Print in it).
vi.mock('../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../_shared/record-frame/RecordFrame')>()
  const slot: BandSlot = { element: null, claim: () => () => undefined }
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
      seen.records.push(props.record)
      return createElement(BandSlotContext.Provider, { value: slot }, createElement(actual.RecordFrame, props))
    },
  }
})
// The DS Menu draws its lines only when opened in the browser; here a ⋯ draws them in place after its trigger, so the band's lines read.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Menu = ({ label, items, triggerProps }: { label: ReactNode; items: readonly MenuItemDef[]; triggerProps?: Record<string, unknown> }) =>
    createElement(
      'span',
      { className: 'menu-stand-in' },
      createElement('button', { type: 'button', 'aria-haspopup': 'menu', ...(triggerProps ?? {}) }, label),
      createElement(
        'ul',
        null,
        items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})

type Screen = { readonly view: unknown; readonly cases: readonly { readonly id: string; readonly model: unknown }[] }
function page(screen: Screen, id: string, options: { panel?: boolean } = {}): { html: string; band: RecordBand; record: unknown } {
  seen.bands.length = 0
  seen.records.length = 0
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`no case ${id}`)
  const view = createElement(screen.view as ComponentType<{ model: unknown }>, { model: found.model })
  const html = render(options.panel ? createElement(ChatPanelContext.Provider, { value: PANEL }, view) : view)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1) }
}
const words = (node: ReactNode): string => textOf(render(node))
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

interface Page {
  readonly name: string
  readonly screen: Screen
  /** The type the page's OfficeRecordThread gets (the frame names the record with it). */
  readonly type: string
  readonly back: string
  /** A ready case with a thread, and one without (where the design cases have it). */
  readonly ready: string
  readonly noThread?: string
  /** The design cases before the read (loading, failed, not found, no right). */
  readonly preRead: readonly string[]
  readonly view: string
  /** The view names its record only where there is a thread. */
  readonly recordPin: string
}

const PAGES: readonly Page[] = [
  { name: 'quote', screen: quoteScreen, type: 'Quote', back: 'Quotes', ready: 'thread-docked', preRead: ['loading', 'error', 'not-found', 'no-permission'], view: './quotes/record/view/QuoteRecordView.tsx', recordPin: "record={thread ? { type: 'Quote', id: quote.id } : undefined" },
  { name: 'price list', screen: priceListScreen, type: 'PriceList', back: 'Price lists', ready: 'thread-prices', noThread: 'no-thread', preRead: ['loading', 'not-found', 'error', 'no-permission'], view: './pricelists/record/view/PriceListRecordView.tsx', recordPin: "record={thread ? { type: 'PriceList', id: list.id } : undefined" },
  { name: 'return', screen: returnScreen, type: 'ReturnAuthorisation', back: 'Returns & repairs', ready: 'rma-thread', noThread: 'rma-no-thread', preRead: [], view: './returns/record/view/RmaRecordView.tsx', recordPin: "record={thread ? { type: 'ReturnAuthorisation', id: rma.id } : undefined" },
  { name: 'repair', screen: returnScreen, type: 'RepairOrder', back: 'Returns & repairs', ready: 'repair-thread', noThread: 'repair-no-thread', preRead: [], view: './returns/repair/view/RepairRecordView.tsx', recordPin: "record={thread ? { type: 'RepairOrder', id: repair.id } : undefined" },
  { name: 'service case', screen: serviceScreen, type: 'ServiceCase', back: 'Warranty & service', ready: 'case', noThread: 'thread-no-right', preRead: ['loading', 'not-found', 'error', 'no-permission'], view: './service/record/view/ServiceRecordView.tsx', recordPin: "record={thread ? { type: 'ServiceCase', id: record.id } : undefined" },
  { name: 'measurement profile', screen: profileScreen, type: 'MeasurementProfile', back: 'Made-to-measure', ready: 'measurements', noThread: 'no-thread', preRead: ['loading', 'error', 'not-found', 'no-permission'], view: './mtm/record/view/ProfileRecordView.tsx', recordPin: "record={model.thread && model.threadRecordId ? { type: 'MeasurementProfile', id: model.threadRecordId } : undefined}" },
]

describe.each(PAGES)('owr-b-5b — the $name: the design band (D12)', (entry) => {
  it('the design band, never the old DetailHeader: ‹ back · title · ref · ONE pill · ONE main · ONE ⋯ after it', () => {
    const { html, band } = page(entry.screen, entry.ready)
    const row = bandOf(html)
    expect(row).toContain('class="fw-rcf-dband"')
    expect(fromBand(html)).not.toContain('nds-detailhdr') // the office shell around a static render draws its own page head before the frame
    const text = textOf(row)
    const title = words(band.title)
    const ref = words(band.ref)
    expect(title.length).toBeGreaterThan(0)
    expect(ref.length).toBeGreaterThan(0)
    const at = [entry.back, title, ref].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), `${at.join(',')} in ${text}`).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    // The title carries no "· sub-part" of the ref any more (R2): the ref is its own words after it.
    expect(title).not.toContain(ref)
    expect(row.match(/class="nds-pill /g)).toHaveLength(1) // ONE status
    expect(row.match(/aria-haspopup="menu"/g)).toHaveLength(1) // ONE ⋯
    const places = ['class="fw-rcf-dtitle"', 'class="fw-rcf-dref"', 'class="nds-pill ', 'aria-haspopup="menu"'].map((part) => row.indexOf(part))
    expect([...places].sort((a, b) => a - b)).toEqual(places)
    if (band.primary) {
      expect(row.match(/class="fw-rcf-primary"/g)).toHaveLength(1) // ONE main
      expect(row.indexOf('aria-haspopup="menu"')).toBeGreaterThan(row.indexOf('class="fw-rcf-primary"'))
      expect(mainOf(row).length).toBeGreaterThan(0)
    }
  })

  it('the band object: design; no chatInBand, no picture, no People; the record named where there is a thread', () => {
    const { band, record } = page(entry.screen, entry.ready)
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBeUndefined()
    expect(band.picture).toBeUndefined()
    expect(band.people).toBeUndefined()
    expect(band.noMore).toBeUndefined()
    expect(band.doorsOnPage).toBeUndefined()
    expect(record).toEqual({ type: entry.type, id: expect.any(String) })
    expect((record as { id: string }).id.length).toBeGreaterThan(0)
    if (entry.noThread) expect(page(entry.screen, entry.noThread).record, entry.noThread).toBeUndefined()
    expect(source(entry.view)).toContain(entry.recordPin)
  })

  it('with the office chat panel the conversation lives there: no Chat in the band, no dock', () => {
    const { html } = page(entry.screen, entry.ready, { panel: true })
    expect(textOf(bandOf(html))).not.toMatch(/\bChat\b/)
    expect(html).not.toContain('class="fw-rcf-dock"')
  })

  it('every chip is the design\'s flag in its tone (owr-b-12: the outline in its own tone), no button in a chip, no Live word', () => {
    const row = bandOf(page(entry.screen, entry.ready).html)
    const chips = chipsOf(row)
    const flags = [...chips.matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].map((match) => match[1]!)
    expect(flags.length).toBeGreaterThan(0)
    for (const flag of flags) expect(flag, flag).toMatch(/ fw-band-chip is-(emerald|red|blue|yellow|slate)\b/)
    expect(chips).not.toContain('<button')
    // W12: no Live / freshness word (only the shell's "updates paused" notice, while updates are lost).
    expect(textOf(row)).not.toMatch(/\bLive\b|\bUpdated\b|Not read yet/)
    for (const part of ['fw-q-asof', 'fw-pty-asof', 'fw-rcf-live']) expect(row).not.toContain(part)
  })

  // ---- owr-b-22a (brief owr-b-22 B2, B5; it replaces owr-b-5's R4): the band diet — ONE pill + at most 2 STATE flags, never a link or a
  // plain word among the chips (they live in the page body), so the band is ONE row at PC 1440 and at most 3 rows on a 390 phone.
  it('owr-b-22a (B2): the chips are ONE pill + at most 2 state flags; no link among them', () => {
    const chips = chipsOf(bandOf(page(entry.screen, entry.ready).html))
    const parts = chipClassesOf(chips)
    expect(parts.filter((name) => name.startsWith('nds-pill ')), parts.join(' | ')).toHaveLength(1)
    expect(parts.length, parts.join(' | ')).toBeLessThanOrEqual(3)
    expect(chips).not.toContain('<a ')
  })

  it('owr-b-21 (pin moved; the Owner, 2026-11-30): the ⋯ holds the page\'s own lines only — no shell Print, no Keyboard line', () => {
    const row = bandOf(page(entry.screen, entry.ready).html)
    const lines = linesOf(row)
    expect(lines.length, lines.join(',')).toBeGreaterThan(0)
    expect(lines.filter((line) => line === 'keys')).toHaveLength(0)
    expect(row).not.toContain('fw-band-print')
    expect(row).not.toContain('?print=1')
  })

  it.runIf(entry.preRead.length > 0)('every state before the read draws the same design band (no jump once the record is read)', () => {
    for (const id of entry.preRead) {
      const { html, band } = page(entry.screen, id)
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband"')
      expect(fromBand(html), id).not.toContain('nds-detailhdr')
    }
  })
})

describe('owr-b-5b — each page\'s own moves (R2, R6)', () => {
  it('quote, asking for the approval: Ask for approval is the ONE main, the held "Send to customer…" the first ⋯ line with its reasons', () => {
    const row = bandOf(page(quoteScreen, 'below-floor-sales').html)
    expect(mainOf(row)).toMatch(/^Ask for approval/)
    expect(linesOf(row)[0]).toBe('send')
    expect(heldLinesOf(row)).toContain('send')
    expect(row.match(/class="fw-rcf-primary"/g)).toHaveLength(1)
  })

  it('quote, waiting for the approver: Approve is the ONE main, "Reject" (danger) the first ⋯ line', () => {
    const row = bandOf(page(quoteScreen, 'pending-approver').html)
    expect(mainOf(row)).toMatch(/^Approve/)
    expect(linesOf(row)[0]).toBe('reject')
    const view = source('./quotes/record/view/QuoteRecordView.tsx')
    expect(view).toContain("stepLines: [{ id: 'reject', label: t('action.reject'), tone: 'danger'")
    expect(view).toContain("stepLines: [{ id: 'send', label: t('action.send'), disabled: true, description: t(needsApprovalKey(reasons, 'held')")
    expect(view).toContain('...stepLines, // owr-b-5b (R6)')
    expect(view).not.toContain('variant="danger-outline"')
  })

  it('quote: the customer is the ref, no longer "· customer" after the number; its links left the band for the Lines summary (owr-b-22a)', () => {
    const { html, band } = page(quoteScreen, 'th-257-made-from')
    expect(words(band.title)).not.toContain('·')
    const chips = chipsOf(bandOf(html))
    expect(chips).not.toContain('/sales/incoming/')
    expect(textOf(chips)).not.toContain('Made from')
    expect(textOf(chips)).not.toContain('Customer sees')
    const trail = html.slice(html.indexOf('class="fw-q-trail"'))
    expect(trail).toContain('/sales/incoming/0190f0e2-5151-7000-8000-000000000042')
    expect(textOf(trail)).toContain('Made from INQ-2026-0042 — Open')
    expect(textOf(trail)).toContain('Customer sees: Quote being prepared')
  })

  it('repair: the kind word left the title, and (owr-b-22a) the band too — it is the Intake facts\' first line; the garment is there already', () => {
    const { html, band } = page(returnScreen, 'repair-intake')
    expect(words(band.title)).not.toContain('·')
    const chips = textOf(chipsOf(bandOf(html)))
    expect(chips).not.toMatch(/\bRepair\b|\bAlteration\b/)
    const view = source('./returns/repair/view/RepairRecordView.tsx')
    expect(view).toContain("{ label: t('newRepair.kind'), value: t(`kind.${repair.kind}`) }, // owr-b-22a")
    expect(view).toContain('meta: repair.safety.required ? <SafetyTag state={repair.safety.state} flag /> : undefined,')
    expect(textOf(fromBand(html))).toContain('Repair or alteration')
  })

  it('return and repair: the states before the read (in the containers) draw the design band', () => {
    expect(source('./returns/record/RmaRecord.tsx')).toContain("title: t('record.title'), moreLabel: t('record.more'), design: true }}")
    expect(source('./returns/repair/RepairRecord.tsx')).toContain("title: t('record.repairTitle'), moreLabel: t('record.more'), design: true }}")
  })

  it('the record models lost the fields only the Live word read (R4)', () => {
    expect(source('./pricelists/record/record-model.ts')).not.toMatch(/^\s+(asOf|live): /m)
    const returns = source('./returns/view-model.ts')
    for (const name of ['RmaModel', 'RepairModel']) {
      const body = returns.slice(returns.indexOf(`export interface ${name} {`), returns.indexOf('\n}\n', returns.indexOf(`export interface ${name} {`)))
      expect(body, name).not.toMatch(/readonly (asOf|live): /)
    }
    expect(source('./service/record/view-model.ts')).not.toMatch(/readonly asOf: /)
    expect(source('./mtm/record/view-model.ts')).not.toMatch(/readonly asOf: /)
    for (const view of PAGES.map((entry) => entry.view)) expect(source(view), view).not.toContain('<Freshness')
  })

  // owr-b-28 (28.2a; pin moved): the garment type left the title for the ref, which it leads — "garment · customer name · code".
  it('the measurement profile: "garment · customer name · code" is the ref; the frame names the chain\'s first revision', () => {
    const { band, record } = page(profileScreen, 'measurements')
    expect(words(band.ref)).toMatch(/^JACKET · .+ · \S+$/)
    expect(record).toEqual({ type: 'MeasurementProfile', id: expect.any(String) })
    expect(source('./mtm/record/ProfileRecord.tsx')).toContain('threadRecordId: firstId')
  })
})

// ---- owr-b-22a (brief owr-b-22 B2, B3, B4): what each Sales page keeps in its band and where every other part went --------------------
describe('owr-b-22a — the Sales bands\' diet: the kept flags and the parts moved into the page body', () => {
  it('quote: the flags are the first two of: the request withdrawn ("Withdrawn") · the validity of a sent quote · the version from v2 (never "v1")', () => {
    const view = source('./quotes/record/view/QuoteRecordView.tsx')
    expect(view).toMatch(/const flags = \[\s+withdrawn \? \(/)
    expect(view).toContain('    validity !== null ? (')
    expect(view).toContain('    quote.currentRevision >= 2 ? (')
    expect(view).toContain('    .slice(0, 2)')
    expect(view).toContain('meta: flags.length > 0 ? <>{flags}</> : undefined,')
    for (const gone of ["t('record.priceList'", 'quote.contact.name', "t('record.madeFrom'", "t('record.customerSees'", "t('record.order'"]) expect(view, gone).not.toContain(gone)
    // a draft r1 from a request: the pill alone; the request withdrawn: its words lead the flags; a second version: "v2"
    expect(chipClassesOf(chipsOf(bandOf(page(quoteScreen, 'th-257-made-from').html)))).toHaveLength(1)
    // 22a.5 (the BASE lead): the withdrawn flag is the design's short state word; when, in the Lines summary — the quote stays 3 rows on a phone
    const withdrawnHtml = page(quoteScreen, 'th-6b-request-withdrawn').html
    const withdrawn = chipsOf(bandOf(withdrawnHtml))
    expect(textOf(withdrawn.slice(withdrawn.lastIndexOf('<', withdrawn.indexOf('class="nds-tag '))))).toMatch(/^Withdrawn\b/)
    expect(textOf(withdrawn)).not.toContain('withdrew')
    expect(textOf(withdrawnHtml.slice(withdrawnHtml.indexOf('class="fw-q-trail"')))).toContain('The customer withdrew the request on')
    expect(view).toContain("{t('record.withdrawnFlag') /* owr-b-22a (22a.5)")
    expect(textOf(chipsOf(bandOf(page(quoteScreen, 'versions').html)))).toContain('v2')
    expect(textOf(chipsOf(bandOf(page(quoteScreen, 'th-257-made-from').html)))).not.toMatch(/\bv1\b/)
    // the contact and the price list are on Terms & delivery and Price & margin already
    expect(source('./quotes/record/view/TermsTab.tsx')).toContain("{ label: t('terms.contact'), value: quote.contact ?")
    expect(source('./quotes/record/view/PriceTab.tsx')).toContain("t('price.listVersion', {")
    expect(source('./quotes/record/view/LinesTab.tsx')).toContain('<QuoteTrail quote={quote} model={model} />')
  })

  it('price list: the version shown and "Draft waiting" (as its list row); the kind, currency, company and fallback list are the Prices tab\'s facts', () => {
    const { html } = page(priceListScreen, 'thread-prices')
    const chips = textOf(chipsOf(bandOf(html)))
    expect(chips).toMatch(/Version \d+/)
    expect(chips).not.toMatch(/EUR|This company|Every company|Falls back/)
    const view = source('./pricelists/record/view/PriceListRecordView.tsx')
    expect(view).toContain("t('list.versionShown', { revision: list.shownVersion.revision })")
    expect(view).toContain("list.draftVersionId && list.shownVersion?.status !== 'DRAFT' && (")
    expect(view).not.toContain('<KindTag')
    const prices = source('./pricelists/record/view/PricesTab.tsx')
    for (const fact of ["{ label: t('new.kind'), value: <KindTag kind={list.kind} /> }", "{ label: t('new.currency'), value: list.currency }", "{ label: t('new.company'), value: list.companyId === null ?", "[{ label: t('new.base'), value: <Link href="]) expect(prices, fact).toContain(fact)
    const body = textOf(fromBand(html))
    for (const label of ['Kind', 'Currency', 'Belongs to']) expect(body, label).toContain(label)
  })

  it('return: the pill alone — its order (a link) and their reference are the facts\' "Order / invoice"', () => {
    const { html } = page(returnScreen, 'rma-thread')
    expect(chipClassesOf(chipsOf(bandOf(html)))).toHaveLength(1)
    const view = source('./returns/record/view/RmaRecordView.tsx')
    expect(view).toContain("label: t('col.order'),")
    expect(view).not.toContain('chipClassOf')
    expect(textOf(fromBand(html))).toContain('Order / invoice')
  })

  it('service case: the priority only while High or Urgent (as the list\'s Status cell); "Opened" joined the Case facts', () => {
    const { html } = page(serviceScreen, 'case')
    const chips = textOf(chipsOf(bandOf(html)))
    for (const gone of ['Owner:', 'Opened', 'Tells the customer', 'Normal', 'By phone', 'By e-mail']) expect(chips, gone).not.toContain(gone)
    const view = source('./service/record/view/ServiceRecordView.tsx')
    expect(view).toContain("const meta = record.priority === 'HIGH' || record.priority === 'URGENT' ? <PriorityTag priority={record.priority} flag /> : undefined")
    expect(view).not.toContain('<KindTag')
    expect(source('./service/record/view/CaseTab.tsx')).toContain("{ label: t('col.opened'), value: day(record.openedAt) }, // owr-b-22a")
  })

  it('measurement profile: the revision only; when measured and the next fitting live in Measurements and Fittings', () => {
    const { html } = page(profileScreen, 'measurements')
    const chips = chipsOf(bandOf(html))
    expect(chipClassesOf(chips)).toHaveLength(2)
    expect(textOf(chips)).toMatch(/Version \d+ of \d+/)
    expect(textOf(chips)).not.toMatch(/Measured|Next fitting/)
    expect(source('./mtm/record/view/FittingsTab.tsx')).toContain("t('fit.nextAt', { when: when(tab.nextFittingAt) })")
    expect(source('./mtm/record/view/MeasurementsTab.tsx')).toContain('<dd>{when(shown.takenAt)}</dd>')
  })
})

// ---- owr-b-28 (the D12 re-shoot, look/BASE.md B-12.6): the band rows on a 390 phone ---------------------------------------------------
describe('owr-b-28 — the measurement profile fits 3 phone rows (B5)', () => {
  it('28.2a: the title is the rider alone (it fits beside "‹ Made-to-measure"); the garment type leads the ref; the old "rider · garment" key is gone', () => {
    const { band, html } = page(profileScreen, 'measurements')
    expect(band.title).toBe(PROFILE.riderName)
    expect(words(band.ref)).toBe(`${PROFILE.garmentType} · ${PROFILE.customer.name} · ${PROFILE.customer.code}`)
    const drawn = bandOf(html)
    const title = drawn.slice(0, drawn.indexOf('class="fw-rcf-dref"'))
    expect(textOf(title)).toContain(PROFILE.riderName)
    expect(textOf(title)).not.toContain(PROFILE.garmentType)
    expect(source('./mtm/record/view/ProfileRecordView.tsx')).toContain("ref: [record.garmentType, record.customer.name, record.customer.code].join(' · '),")
    // B3: a phone hides the ref — the Measurements section says the garment type too
    expect(source('./mtm/record/view/MeasurementsTab.tsx')).toContain("<p className=\"fw-mtm-hint\">{t('chip.garment', { garment: record.garmentType })}</p>")
    for (const lang of ['en', 'it']) {
      const catalogue = JSON.parse(readFileSync(new URL(`../../../messages/${lang}/sales-mtm.json`, import.meta.url), 'utf8')) as { band: Record<string, string> }
      expect(catalogue.band.title, lang).toBeUndefined()
      expect(catalogue.band.back, lang).toBeTruthy()
    }
  })
})

// ---- owr-b-28 (the D12 re-shoot, look/BASE.md B-12.5): what left the band is in the body in every mode (B3) -------------------------
describe('owr-b-28 — the service case: its channel and the day it was opened on an editable case too', () => {
  const CHANNEL: Readonly<Record<string, string>> = { OFFICE: 'At the office', MAIL: 'By mail', PHONE: 'By phone', PORTAL: 'From the portal', LINK: 'From a link' }

  it('28.5: an editable case shows "How it came" and "Opened" as a read-only fact line above the form (once); a reader sees them in the read list (once)', () => {
    const editable = fromBand(page(serviceScreen, 'case').html)
    expect(editable).toContain('class="fw-svc-form"')
    const facts = editable.slice(0, editable.indexOf('class="fw-svc-form"'))
    expect(textOf(facts)).toContain('How it came')
    expect(textOf(facts)).toContain(CHANNEL[CONSUMER_CASE.channel]!)
    expect(textOf(facts)).toContain('Opened')
    // Facts, never fields: the form below has no channel and no opened field.
    const form = editable.slice(editable.indexOf('class="fw-svc-form"'))
    expect(textOf(form)).not.toContain('How it came')
    expect(textOf(form)).not.toContain('Opened')
    const reader = fromBand(page(serviceScreen, 'case-production').html)
    expect(reader).not.toContain('class="fw-svc-form"')
    for (const [label, html] of [['editable', editable], ['reader', reader]] as const) {
      expect(textOf(html).split('How it came').length - 1, label).toBe(1)
      expect(textOf(html).split(CHANNEL[CONSUMER_CASE.channel]!).length - 1, label).toBe(1)
    }
    const view = source('./service/record/view/CaseTab.tsx')
    expect(view).toContain("{ label: t('new.channel'), value: t(`channel.${record.channel}`) },\n                    { label: t('col.opened'), value: day(record.openedAt) },\n                  ]}\n                />\n              <div className=\"fw-svc-form\">")
  })
})
