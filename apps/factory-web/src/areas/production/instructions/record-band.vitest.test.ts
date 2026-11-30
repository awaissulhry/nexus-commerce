import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { ChatPanelContext } from '../../../lib/record-frame/chat-panel'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../../_shared/record-frame/RecordFrame'
import { bandOf, chipsOf, linesOf, mainOf, PANEL, PRINT } from '../../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import { NS } from './model'
import { designScreen } from './record/fixtures'
import { InstructionRecordView, type RecordModel } from './record/view/InstructionRecordView'

/**
 * owr-b-5c (plan § 3 D12; brief owr-b-5 § 4 row 18, § 1 R1–R11, § 6) — the work instruction moved onto the shared record frame (pattern
 * M): ‹ Work instructions · the operation's code · its name as the ref · ONE pill (In force vN / None / Archived) · the draft (was a second
 * pill), the instruction's number, for whom and the version shown as flags · the save words in `save` · ONE main (Approve version N, or
 * Start version N+1) · ONE ⋯ after it: Floor preview · Instruction sheet PDF (the two quiet buttons left the band: they ARE these lines) ·
 * Start version N+1 (not while it is the main) · Discard · Archive / Restore (owr-b-21: no Print, no Keyboard line). No thread, no Live.
 * owr-b-22a (brief owr-b-22 B2–B4): the chips = the ONE pill + the draft "vN · Draft" only (a version word, only while a draft exists);
 * the instruction's number joins the ref (the list row's "name · number"); for whom moved to the Steps tab's version card, where its
 * "Version N" and pill already say the version shown.
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[], records: [] as unknown[] }))
vi.mock('../../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
      seen.records.push(props.record)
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

const words = CATALOGUE.en[NS]!
const stem = (key: string): string => words[key]!.split('{')[0]!.trim()
const modelOf = (id: string): RecordModel => (designScreen.cases.find((item) => item.id === id)!.model as unknown as { model: RecordModel }).model

function page(id: string, options: { slot?: BandSlot; chatPanel?: boolean } = {}): { html: string; band: RecordBand; record: unknown; model: RecordModel } {
  seen.bands.length = 0
  seen.records.length = 0
  const model = modelOf(id)
  let node: ReactNode = createElement(InstructionRecordView, { model })
  if (options.slot) node = createElement(BandSlotContext.Provider, { value: options.slot }, node)
  if (options.chatPanel) node = createElement(ChatPanelContext.Provider, { value: PANEL }, node)
  return { html: render(node), band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1), model }
}
const instructionOf = (model: RecordModel) => (model.record.status === 'ready' ? model.record.value.instruction : null)!

describe('owr-b-5c — the work instruction on the design band (D12, pattern M)', () => {
  it('the design band, never the DS DetailHeader: ‹ Work instructions · the code · its name · ONE pill · the chips · ONE main · ONE ⋯ after it', () => {
    const { html, model } = page('steps-draft', { slot: PRINT })
    const band = bandOf(html)
    expect(band).toContain('class="fw-rcf-dband"')
    expect(html).not.toContain('nds-detailhdr')
    const instruction = instructionOf(model)
    const text = textOf(band)
    const parts = [words['record.back']!, instruction.operation.code, `${instruction.operation.name} · ${instruction.number}`, stem('record.approve')]
    const at = parts.map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), `${parts.join(' | ')} → ${at.join(',')}`).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(band.slice(band.indexOf('class="fw-rcf-dtitle"'), band.indexOf('</h1>'))).not.toContain(instruction.operation.name) // R2
    expect(band.match(/class="nds-pill /g)).toHaveLength(1) // R3: the draft is a flag now
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(mainOf(band).startsWith(stem('record.approve'))).toBe(true)
    expect(band.indexOf('aria-haspopup="menu"')).toBeGreaterThan(band.indexOf('class="fw-rcf-primary"'))
  })

  // owr-b-22a (brief owr-b-22 B2–B4; pin moved from "the draft first, then the number, for whom, the version shown — all flags"): the ONE
  // pill + the draft flag only; the number in the ref; for whom in the Steps tab's version card; "Showing vN" gone (its card says it).
  it('the chips: the ONE pill + the draft "vN · Draft" only (the same words as its old pill); the number in the ref; for whom in the Steps tab', () => {
    const { html, model, band } = page('steps-draft')
    const chips = chipsOf(bandOf(html))
    expect(chips.match(/class="nds-pill /g)).toHaveLength(1)
    // Every chip the design's flag in a design tone (owr-b-12's chipClassOf: band-chip.css `.fw-band-chip.is-<tone>`).
    const classes = [...chips.matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].map((match) => match[1]!)
    expect(classes.filter((name) => !/\bfw-band-chip is-(emerald|red|blue|yellow|slate)\b/.test(name)), classes.join(' | ')).toEqual([])
    expect(chips.match(/class="nds-tag /g)).toHaveLength(1) // the draft, the ONE flag
    expect(chips).not.toContain('<button')
    expect(chips).not.toContain('<a ')
    const instruction = instructionOf(model)
    const text = textOf(chips)
    expect(text).toContain(words['status.DRAFT']!)
    expect(text).not.toContain(instruction.number)
    expect(text).not.toContain(words['record.everyStyle']!)
    if (instruction.style) expect(text).not.toContain(instruction.style.code)
    expect(text).not.toContain('Showing v') // no "Showing vN" flag (record.showing is gone)
    expect(textOf(render(createElement('div', null, band.ref as ReactNode)))).toBe(`${instruction.operation.name} · ${instruction.number}`)
    // the Steps tab's version card: the number and for whom, under its "Version N" and pill
    const body = html.slice(html.indexOf(bandOf(html)) + bandOf(html).length)
    const card = textOf(body)
    expect(card).toContain(instruction.number)
    expect(card).toContain(instruction.style ? instruction.style.code : words['record.everyStyle']!)
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale][NS]!['record.showing'], locale).toBeUndefined()
    const source = readFileSync(new URL('./record/view/InstructionRecordView.tsx', import.meta.url), 'utf8')
    expect(source).toContain('<Tag tone={STATUS_TONE.DRAFT} className={chipClassOf(STATUS_TONE.DRAFT)}>')
    expect(source).toContain("{t('version.pill', { number: draft.number, status: t('status.DRAFT') })}")
    expect(source).not.toContain('<VersionPill status="DRAFT"')
  })

  it('the save words are the band’s `save` (never folded, never in the status)', () => {
    const { band } = page('saved')
    expect(band.save).toBeTruthy()
    const status = render(createElement('div', null, band.status as ReactNode))
    expect(status).not.toContain('role="status"')
  })

  it('the ⋯: Floor preview · Instruction sheet PDF first (the two quiet buttons left the band), then Start version N+1 · Discard · Archive last (owr-b-21: no Print, no Keyboard line)', () => {
    const { html } = page('steps-draft', { slot: PRINT })
    const band = bandOf(html)
    const lines = linesOf(band)
    const order = ['preview', 'pdf', 'newVersion', 'discard', 'archive']
    expect(order.map((id) => lines.indexOf(id))).toEqual([...order.map((id) => lines.indexOf(id))].sort((a, b) => a - b))
    expect(order.every((id) => lines.includes(id)), lines.join(',')).toBe(true)
    expect(lines.at(-1)).toBe('archive') // owr-b-21 (pin moved)
    expect(lines.filter((id) => id === 'keys' || id === 'print')).toHaveLength(0)
    // No quiet link-buttons in the band any more (they opened a new tab): only the main and the ⋯.
    expect(band).not.toMatch(/<a [^>]*target="_blank"/)
  })

  it('R6: Start version N+1 is not a ⋯ line while it is the ONE main', () => {
    const { html } = page('new-version', { slot: PRINT })
    const band = bandOf(html)
    expect(mainOf(band).startsWith(stem('record.newVersion'))).toBe(true)
    expect(linesOf(band)).not.toContain('newVersion')
  })

  it('no Live word; the band object: design, no chatInBand, no picture, no People, no record (no thread); no Chat with the panel', () => {
    const { html, band, record } = page('steps-draft')
    expect(textOf(bandOf(html))).not.toMatch(/\bLive\b/)
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBeUndefined()
    expect(band.picture).toBeUndefined()
    expect(band.people).toBeUndefined()
    expect(record).toBeUndefined()
    expect(textOf(bandOf(page('steps-draft', { chatPanel: true }).html))).not.toMatch(/\bChat\b/)
  })

  it('every state before the read (loading, failed, not found, no right) draws the design band', () => {
    for (const id of ['loading', 'error', 'not-found', 'no-permission']) {
      const { html, band } = page(id)
      expect(band.design, id).toBe(true)
      expect(html, id).toContain('class="fw-rcf-dband"')
      expect(html, id).not.toContain('nds-detailhdr')
    }
  })
})

describe('owr-b-5c — pattern M source pins: the instruction’s own frame is gone', () => {
  it('the view imports the shared RecordFrame; view/parts.tsx exports no RecordFrame and no RecordState; their CSS and words are gone', () => {
    const view = readFileSync(new URL('./record/view/InstructionRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'")
    expect(view).not.toContain('RecordState')
    expect(view).not.toContain('previewShort')
    expect(view).not.toContain('sheetShort')
    const parts = readFileSync(new URL('./view/parts.tsx', import.meta.url), 'utf8')
    expect(parts).not.toContain('export function RecordFrame')
    expect(parts).not.toContain('export function RecordState')
    expect(parts).not.toContain('DetailHeader')
    // owr-b-19 (19.1, pin moved): the pre-read is the ONE pattern-M part (_shared/record-frame/pattern-m.tsx); the instruction keeps its look.
    expect(parts).not.toContain('export function RecordWaiting')
    expect(parts).toContain("export const INSTRUCTION_WAITING: WaitingLook = { ns: NS, hint: 'fw-wi-hint fw-wi-inline', stack: 'fw-wi-skeleton', skeletonWidth: 240 }")
    expect(view).toContain("import { RecordWaiting } from '../../../../_shared/record-frame/pattern-m'")
    expect(view).toContain('<RecordWaiting look={INSTRUCTION_WAITING} recordType="WorkInstruction" back={back}')
    const css = readFileSync(new URL('./instructions.css', import.meta.url), 'utf8')
    for (const gone of ['.fw-wi-band', '.fw-wi-facts {', '.fw-wi-meta', '.fw-wi-record']) expect(css, gone).not.toContain(gone)
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale][NS]!['record.previewShort'], locale).toBeUndefined()
      expect(CATALOGUE[locale][NS]!['record.sheetShort'], locale).toBeUndefined()
      expect(CATALOGUE[locale][NS]!['record.preview'], locale).toBeTruthy()
      expect(CATALOGUE[locale][NS]!['record.sheet'], locale).toBeTruthy()
    }
  })
})
