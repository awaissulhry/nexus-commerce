import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../../../shell/office/band-slot'
import { bandChatOf } from '../../../_shared/record-frame/model'
import type { RecordBand, RecordFrameProps } from '../../../_shared/record-frame/RecordFrame'
import { workOrder } from '../../_shared/fixtures'
import { designScreen, recordCase } from './fixtures'
import type { WorkOrderRecordModel } from './record-model'
import { WorkOrderRecordView } from './view/WorkOrderRecordView'

/**
 * owr-b-5a (plan § 3 D12 "the design band + ⋯ only where a page has more actions (Print inside); you see 3 sample bands first"; R2 § 1g,
 * § 2g, § 3 F3) — sample band 3, the WORK ORDER (the design never drew it; it follows the band's rule): ‹ Work orders · the number · its
 * orders and product in plain words · ONE pill · the chips (customer, % done, health, waiting on, the supervisor, rush, batch, revision,
 * due, site) · ONE main (Report finished while released garments wait, else the next step) · ⋯ (the hold, Order files (n), Order thread,
 * Ask the supervisor, Split, the traveller, Change request, Copy number, Preview, Cancel; owr-b-21: no Print, no Keyboard line). No
 * Chat drawn for it (the design draws none), no Live.
 * owr-b-12 (12.4; BASE look B-9): the chips are customer · % done · the supervisor as a PLAIN chip · rush · due (ONE row on a PC); the
 * product line, health, waiting on, split from, batch, revision and site went to the Overview; the style picture before the title; a held
 * main says why beside it; Change the supervisor… is a line of the ⋯.
 * owr-b-14 (14.1; BASE look B-9: still 2 rows at 1440, 4 on a 390 phone): the design's band rule (prototype rec.js:80-81 — `ref` = the
 * customer, `chips` = ONE status + its flags; ui.js:49 lateFlag; base.css:117-122 one row, v2.css:952 the acts wrap only when the room
 * is short): the customer leads the band's words; the chips are the pill, Late (only when late), rush, Mixed customers and the Owner's
 * plain supervisor chip; % done and the due date left the band (the size run; Facts: Due date); a held main keeps its reason in its own
 * tooltip and aria-description — no held words beside it (the design's JS draws no `heldtxt`).
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[] }))
vi.mock('../../../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../../../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
      return createElement(actual.RecordFrame, props)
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

/** The office shell's band slot as it is now (owr-b-21, pin moved: no Print in it). */
const PRINT: BandSlot = { element: null, claim: () => () => undefined }
function page(model: WorkOrderRecordModel, slot?: BandSlot): { html: string; band: RecordBand } {
  seen.bands.length = 0
  const view = createElement(WorkOrderRecordView, { model, thread: createElement('div', { className: 'stand-in-thread' }, 'messages') })
  const html = render(slot ? createElement(BandSlotContext.Provider, { value: slot }, view) : view)
  return { html, band: seen.bands.at(-1) as RecordBand }
}
const bandOf = (html: string): string => html.slice(html.indexOf('class="fw-rcf-dband'), html.search(/class="fw-rcf[ "]/))
const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)
/** The band without its ⋯ lines (what the row itself shows). */
const rowOf = (band: string): string => band.replace(/<ul>[\s\S]*?<\/ul>/g, '')
/** The main's place: from it to the ⋯. */
const mainOf = (band: string): string => band.slice(band.indexOf('class="fw-rcf-primary"'), band.indexOf('class="menu-stand-in"'))
const WO = workOrder('IN_PROGRESS')
const RUNNING = recordCase('manager', 'IN_PROGRESS').record

describe('owr-b-5a sample band 3 — the work order: the design band, its parts in order', () => {
  it('‹ Work orders · WO number · its order and product · ONE pill · the chips · ONE main · then ONE ⋯ (after the main)', () => {
    const { html } = page(RUNNING)
    const band = bandOf(html)
    expect(band).toContain('class="fw-rcf-dband"')
    expect(html).not.toContain('nds-detailhdr')
    // The title is the number alone; its order is the band's words after it (owr-b-12, pin moved: the product line left for the Overview).
    expect(textOf(band.match(/<h1 class="fw-rcf-dtitle">([\s\S]*?)<\/h1>/)?.[1] ?? '')).toBe(WO.number)
    const text = textOf(rowOf(band))
    const at = ['Work orders', WO.number, WO.orders[0]!.number].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), at.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(band.indexOf('class="fw-rcf-dref"')).toBeLessThan(band.indexOf('class="fw-rcf-dchips"'))
    expect(band.match(/class="nds-pill /g)).toHaveLength(1) // ONE status
    // ONE main: one button (or link) in the main's place, then the ⋯.
    expect(mainOf(band).match(/<(button|a)\b/g)).toHaveLength(1)
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(band.indexOf('aria-haspopup="menu"')).toBeGreaterThan(band.indexOf('class="fw-rcf-primary"'))
  })

  it('the band the page hands the frame: design; no Chat of its own (no `chatInBand`), the picture (owr-b-12), no People, a ⋯', () => {
    const { band } = page(RUNNING)
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBeUndefined()
    expect(band.noMore).toBeUndefined()
    expect(band.doorsOnPage).toBeUndefined()
    expect(band.picture).toBeTruthy() // owr-b-12 (12.4, pin moved): the style picture before the title
    expect(band.people).toBeUndefined()
    expect(bandChatOf({ chatInBand: band.chatInBand === true, toPanel: true })).toBe(false)
  })

  it('the row\'s chips hold no act of their own any more: no hold, no Order files, no Order thread (owr-b-12: nor the supervisor\'s doors)', () => {
    const row = rowOf(bandOf(page(RUNNING).html))
    expect(row).not.toContain('fw-pr-actions')
    expect(textOf(row)).not.toContain('Order files')
    expect(textOf(row)).not.toContain('Order thread')
    expect(textOf(row)).not.toContain('Put on hold')
    expect(textOf(row)).not.toMatch(/\bLive\b/)
  })

  it('the states before the read draw the same design band: no jump once it is read', () => {
    const loading = page({ ...RUNNING, workOrder: { status: 'loading' } })
    expect(loading.band.design).toBe(true)
    expect(loading.html).toContain('class="fw-rcf-dband"')
  })
})

describe('owr-b-5a sample band 3 — nothing lost: every act of today\'s band in the ⋯ (owr-b-21: no Print, no Keyboard line)', () => {
  it('the ⋯ lines in order: Put on hold · Order files (4) · Order thread · Split · the traveller · Copy number', () => {
    const lines = linesOf(bandOf(page(RUNNING, PRINT).html))
    expect(lines.filter((id) => id === 'print' || id === 'keys')).toEqual([]) // owr-b-21 (pin moved)
    const order = ['hold', 'orderFiles', 'orderThread', 'split', 'traveller', 'copy']
    const at = order.map((id) => lines.indexOf(id))
    expect(at.every((index) => index >= 0), lines.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(textOf(bandOf(page(RUNNING).html))).toContain('Order files (4)')
  })

  it('a held work order: Release the hold is the ⋯ line (the hold\'s second button left the band)', () => {
    const held = recordCase('manager', 'ON_HOLD').record
    const lines = linesOf(bandOf(page(held).html))
    expect(lines).toContain('releaseHold')
    expect(lines).not.toContain('hold')
  })

  it('owr-b-21 (pin moved): no Print anywhere — never a button in the band; the ⋯ holds the page\'s own lines', () => {
    const band = bandOf(page(RUNNING, PRINT).html)
    expect(band).not.toContain('fw-band-print')
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
  })

  it('the Order thread line picks the order and shows the thread through the frame (FrameDoors, a child of the frame)', () => {
    const view = readFileSync(new URL('./view/WorkOrderRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<FrameDoors into={frameDoors} />')
    expect(view).toMatch(/actions\?\.orderFiles\?\.onThread\?\.\(orderId\)\s*frameDoors\.current\?\.showThread\?\.\(\)/)
    // owr-b-12 (12.4, pin moved; the Owner, 2026-11-30): the supervisor fact is a PLAIN chip (the shared part's 'chip' face); its Change…
    // and Ask are lines of the ⋯ (changeSupervisor, askSupervisor).
    const facts = readFileSync(new URL('./view/BandFacts.tsx', import.meta.url), 'utf8')
    expect(facts).toContain('<SupervisorFact face="chip" fact={supervisorFactOf(workOrder)} held={null} />')
    expect(facts).not.toContain('face="line"')
  })
})

describe('owr-b-12 (12.4; BASE look B-9) — the work order band on ONE row: the pill + its flags, the picture, no door in a chip', () => {
  const caseOf = (id: string): WorkOrderRecordModel => (designScreen.cases.find((item) => item.id === id)!.model as unknown as { record: WorkOrderRecordModel }).record
  const chipsOf = (band: string): string => band.slice(band.indexOf('class="fw-rcf-dchips"'), band.indexOf('class="fw-rcf-dacts"'))
  const VIEW = readFileSync(new URL('./view/WorkOrderRecordView.tsx', import.meta.url), 'utf8')

  // owr-b-14 (14.1, pin moved): was "the chips: (the customer ·) % done · due" — the design's chips are ONE status + its flags only.
  it('the chips: the pill and its flags only — no % done, no due date, no customer chip; no product line, health, waiting on, batch, revision, site or split from', () => {
    const band = bandOf(page(RUNNING).html)
    const chips = textOf(chipsOf(band))
    expect(chips).not.toContain('% done')
    expect(chips).not.toMatch(/\bDue\b/)
    expect(chips).not.toContain('ALPHA') // the customer is the band's words (ref), not a chip
    expect(chips).not.toMatch(/\bLate\b/) // not late: no flag
    const row = textOf(rowOf(band))
    for (const gone of [WO.style.code, WO.style.name, WO.batchNumber!, WO.site.code, 'Rev ', 'frozen']) expect(row, gone).not.toContain(gone)
    expect(row).not.toMatch(/\bBatch\b|\bWaiting on\b|Split from/)
    for (const gone of ["t('record.batch'", "'record.revFrozen'", "ts('split.from'", '{workOrder.site.code}</span>', '{workOrder.style.code} {workOrder.style.name}']) expect(VIEW, gone).not.toContain(gone)
  })

  it('the supervisor is a plain chip (no button inside a chip); Change the supervisor… and Ask the supervisor are ⋯ lines, in that order', () => {
    const band = bandOf(page(caseOf('note-ask-band')).html)
    const chips = chipsOf(band)
    expect(textOf(chips)).toContain('Supervisor Bea Esempio · this order')
    expect(chips).not.toMatch(/<button\b/) // the design's chips are flags, never buttons
    expect(textOf(rowOf(band))).not.toMatch(/Change…/)
    const lines = linesOf(band)
    expect(lines.indexOf('changeSupervisor')).toBeGreaterThan(-1)
    expect(lines.indexOf('changeSupervisor')).toBeLessThan(lines.indexOf('askSupervisor'))
    expect(textOf(band)).toContain('Change the supervisor…')
    // Held in words without production.brand.manage (the sales role), as the fact's button was.
    const held = bandOf(page(caseOf('supervisor-default')).html)
    expect(held).toMatch(/<li data-line="changeSupervisor" data-held="true">/)
    // No customer order (no supervisor fact): no chip, no line.
    expect(linesOf(bandOf(page(RUNNING).html))).not.toContain('changeSupervisor')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['production-supervisor']!['fact.changeLine'], locale).toBeTruthy()
  })

  it('the picture: the work order\'s style through the shared record-picture part and the list\'s walled batch read (no new read)', () => {
    expect(VIEW).toContain('picture: <RecordPicture source="workorder" recordId={workOrder.id} number={workOrder.number} size="line" read={actions?.readPictures} />')
    const container = readFileSync(new URL('./WorkOrderRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain('const readPictures = useMemo(() => pictureReader(api), [api])')
    expect(container).toMatch(/actions=\{\{\s*readPictures,/)
    const band = bandOf(page(RUNNING).html)
    expect(band.indexOf('class="fw-rcf-pic"')).toBeGreaterThan(-1)
    expect(band.indexOf('class="fw-rcf-pic"')).toBeLessThan(band.indexOf('class="fw-rcf-dtitle"'))
  })

  // owr-b-14 (14.1, pin moved): was "a held main says why beside it (base.css:122)" — the prototype's JS draws no `heldtxt` in any band
  // (the class is only styled and hidden, base.css:122 / :166), so the held words left; the button keeps its reason.
  it('a held main keeps its reason in its own tooltip and aria-description; no held words beside it (the design draws none)', () => {
    // Complete, held without workorders.manage (production _shared/model nextStep: held.noManage).
    const ready = caseOf('ready-to-complete')
    const main = mainOf(bandOf(page({ ...ready, can: { ...ready.can, manage: false } }).html))
    expect(main).toContain('aria-disabled="true"')
    const why = main.match(/aria-description="([^"]+)"/)?.[1] ?? ''
    expect(why.length).toBeGreaterThan(0)
    expect(main).not.toContain('fw-wob-heldtxt')
    expect(textOf(main.replace(/aria-description="[^"]*"/g, ''))).not.toContain(textOf(why).trim()) // the reason is not written beside it
    expect(VIEW).not.toContain('fw-wob-')
    expect(VIEW).not.toContain("import './work-order-band.css'")
    expect(VIEW).toContain('const primary = mainButton ?? undefined')
  })

  it('the customer leads the band\'s words (prototype rec.js:80 `ref` = the customer): a link with parties.view, else its code; then its orders', () => {
    const owner = bandOf(page(caseOf('band-facts')).html)
    const ref = owner.slice(owner.indexOf('class="fw-rcf-dref"'), owner.indexOf('class="fw-rcf-dchips"'))
    expect(ref).toMatch(/href="[^"]*\/sales\/customers\/[^"]+"/)
    const text = textOf(ref)
    expect(text).toContain('Moto Demo S.r.l. · SO-DEMO-0042')
    expect(text).toContain('PO PO-ESEMPIO-7')
    const manager = bandOf(page(caseOf('band-code')).html)
    const plain = manager.slice(manager.indexOf('class="fw-rcf-dref"'), manager.indexOf('class="fw-rcf-dchips"'))
    expect(textOf(plain)).toContain('ALPHA · SO-DEMO-0042')
    expect(plain).not.toContain('/sales/customers/')
    // A work order made before the one-customer rule: no customer in the words; Mixed customers is its flag.
    const mixed = bandOf(page(caseOf('mixed')).html)
    expect(textOf(chipsOf(mixed))).toContain('Mixed customers (made before the rule)')
    expect(textOf(mixed.slice(mixed.indexOf('class="fw-rcf-dref"'), mixed.indexOf('class="fw-rcf-dchips"')))).not.toContain(' · ')
  })

  it('a late work order: the design\'s Late flag (a clock, "Late") right after the pill, then rush; the due date is a fact of the Overview', () => {
    const value = RUNNING.workOrder.status === 'ready' ? RUNNING.workOrder.value : WO
    const late = bandOf(page({ ...RUNNING, workOrder: { status: 'ready', value: { ...value, daysLate: 3, rush: true } } }).html)
    const chips = chipsOf(late)
    const text = textOf(chips)
    expect(text).toMatch(/\bLate\b/)
    expect(text).not.toMatch(/\bDue\b|days? late/)
    expect(chips.indexOf('class="nds-pill ')).toBeLessThan(chips.indexOf('Late'))
    expect(text.indexOf('Rush')).toBeGreaterThan(text.indexOf('Late'))
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].production!['band.late'], locale).toBeTruthy()
    expect(CATALOGUE.en.production!['band.late']).toBe('Late')
    // gone with the chips (nothing unused stays): the due words, % done
    for (const gone of ['record.due', 'record.dueLate_one', 'record.dueLate_other', 'band.done', 'band.doneUnknown']) {
      for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].production![gone], `${locale} ${gone}`).toBeUndefined()
    }
    const overview = readFileSync(new URL('./view/OverviewTab.tsx', import.meta.url), 'utf8')
    expect(overview).toContain("{ label: t('overview.due'), value: workOrder.dueDate ? formatDate(`${workOrder.dueDate}T12:00:00Z`, { locale }) : '—' },")
  })

  it('the facts that left the band stand on the Overview (style, site, split from, revision; batch before the release too)', () => {
    const overview = readFileSync(new URL('./view/OverviewTab.tsx', import.meta.url), 'utf8')
    expect(overview).toContain("{ label: t('overview.style'), value: `${workOrder.style.code} · ${workOrder.style.name}`")
    expect(overview).toContain("{ label: t('overview.site'), value: `${workOrder.site.code} · ${workOrder.site.name}` }")
    expect(overview).toContain("...(workOrder.splitFrom ? [{ label: ts('split.fromLabel')")
    expect(overview).toContain("...(beforeRelease(workOrder) && workOrder.batchNumber ? [{ label: t('overview.batch'), value: workOrder.batchNumber, hint: t('overview.batchHint') }] : [])")
    expect(overview).toContain("{ label: t('overview.batch'), value: workOrder.batchNumber ?? '—', hint: t('overview.batchHint') }") // the Frozen spec card
    expect(overview).toContain('<HealthCard model={model.health} daysLate={workOrder.daysLate} actions={actions?.health} />') // health + waiting on
  })
})
