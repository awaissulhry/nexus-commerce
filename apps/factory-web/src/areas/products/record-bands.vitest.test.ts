import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../lib/i18n/messages'
import { ChatPanelContext } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
import { bandOf, chipsOf, inOrder, linesOf, mainOf, PANEL, PRINT } from '../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import { isLiveOrderStatus } from './changes/model'
import { designScreen as changeScreen } from './changes/record/fixtures'
import { ChangeRecordView } from './changes/record/view/ChangeRecordView'
import { designScreen as materialScreen } from './materials/record/fixtures'
import { designScreen as operationScreen } from './operations/record/fixtures'
import { designScreen as groupScreen } from './options/record/fixtures'
import { isOpen } from './samples/model'
import { designScreen as sampleScreen } from './samples/record/fixtures'
import { SampleRecordView } from './samples/record/view/SampleRecordView'
import { designScreen as scaleScreen } from './sizes/record/fixtures'
import { designScreen as templateScreen } from './sizes/templates/record/fixtures'

/**
 * owr-b-5c (plan § 3 D12 "one band rule for every record"; brief owr-b-5 § 4 rows 11–17, § 1 R1–R11, § 6) — the Products records on the
 * design band: the sample round and the change (already on the shared frame) and the five library records moved onto it (pattern M:
 * material, operation, option group, size scale, size template). Per page: the design band (`fw-rcf-dband`, never the DS DetailHeader);
 * ‹ back · title · ref · ONE pill · the chips as the design's flags (no button inside a chip) · ONE main · ONE ⋯ after it; the ⋯ lines in
 * today's order (owr-b-21: no shell Print, no Keyboard line; the page's own "Keyboard shortcuts" line gone, its keys in `band.keys`);
 * no Live / "Updated" word; the band object: `design`, no `chatInBand`, no picture, no People, `record` = the
 * thread's type + id where there is a thread; with the office chat panel no Chat in the band; every state before the read draws the
 * design band too.
 * owr-b-22a (brief owr-b-22 B1–B6, the band diet; it replaces owr-b-5 R4): the chips are the ONE status pill + at most 2 STATE flags, as
 * the list row shows them, each only while it is true (none at 0); every other old chip left the band for the page's body facts (the
 * tests below read each moved part there); ONE row at PC, at most 3 on a phone.
 */

const seen = vi.hoisted(() => ({ bands: [] as unknown[], records: [] as unknown[] }))
vi.mock('../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../_shared/record-frame/RecordFrame')>()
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

const EN = CATALOGUE.en
const word = (ns: string, key: string): string => EN[ns]![key]!
/** owr-b-22a: a word with its {params} filled (a counted word: its _one / _other form). */
const fill = (ns: string, key: string, params: Readonly<Record<string, string | number>> = {}): string => {
  const count = typeof params.count === 'number' ? params.count : null
  const template = EN[ns]![key] ?? EN[ns]![`${key}_${count === 1 ? 'one' : 'other'}`]!
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
}
/** owr-b-22a: the words of each DS Tag among the chips, in order (a Tag is ONE span around its words: packages/ui primitives/Tag.tsx). */
const tagsOf = (chips: string): string[] => chips.split('class="nds-tag ').slice(1).map((part) => textOf(part.slice(part.indexOf('>') + 1, part.indexOf('</span>'))).trim())
/** owr-b-22a: the page after its band (the body: the tabs, the notices, the tab's facts). */
const bodyOf = (html: string): string => {
  const band = bandOf(html)
  return html.slice(html.indexOf(band) + band.length)
}
const THREAD = createElement('div', { className: 'stand-in-thread' }, 'messages')

type Model = Record<string, unknown>
interface Page {
  readonly name: string
  /** The view and its model of a case (the sample and the change: their record model; the library: the case's model). */
  readonly of: (id: string) => { view: ComponentType<{ model: never; thread?: ReactNode }>; model: Model }
  readonly ready: string
  readonly waiting: readonly string[]
  readonly back: string
  readonly title: (model: Model) => string
  readonly ref: (model: Model) => string
  /** The ONE main's words (its start), or null: no main. */
  readonly main: string | null
  /** The ⋯ lines that must be there, in this order (owr-b-21: no Print, no Keyboard line). */
  readonly lines: (model: Model) => readonly string[]
  /** The record the page names (its thread's type + id), or undefined: no thread. */
  readonly record: (model: Model) => { type: string; id: string } | undefined
  /** The page's own keys in `band.keys`, in order. */
  readonly keys: readonly string[]
  /** owr-b-22a (B2): the STATE flags the model asks for, in order (each only while true; at most 2): the chips' Tags say exactly these. */
  readonly flags: (model: Model) => readonly string[]
  /** owr-b-22a (B2): the same record with its flags true, and with them false (none at 0). */
  readonly on: (model: Model) => Model
  readonly off: (model: Model) => Model
}

const caseOf = (screen: { cases: readonly { id: string; model: unknown }[] }, id: string): unknown => screen.cases.find((item) => item.id === id)!.model
const recordOf = (screen: { cases: readonly { id: string; model: unknown }[] }) => (id: string) => ({ model: (caseOf(screen, id) as { record: Model }).record })
/** The sample's and the change's read (`loaded`: the round, the order or the request). */
const ready = (model: Model): Model => model.loaded as Model
/** owr-b-22a: the record with some of its fields changed — the library's `<key>.value`, the sample's / change's `loaded.<key>`. */
const patchValue = (key: string, patch: Model) => (model: Model): Model => ({ ...model, [key]: { ...(model[key] as Model), value: { ...((model[key] as Model).value as Model), ...patch } } })
const patchLoaded = (key: string, patch: Model) => (model: Model): Model => ({ ...model, loaded: { ...ready(model), [key]: { ...(ready(model)[key] as Model), ...patch } } })
const URGENT = ['HIGH', 'URGENT']

const PAGES: readonly Page[] = [
  {
    name: 'sample round',
    of: (id) => ({ view: SampleRecordView as never, ...recordOf(sampleScreen)(id) }),
    ready: 'request',
    waiting: ['loading', 'not-found', 'error', 'no-permission'],
    back: word('products-samples', 'record.back'),
    title: (model) => (ready(model).round as { number: string }).number,
    ref: (model) => (ready(model).round as { style: { code: string } }).style.code,
    main: word('products-samples', 'record.decide'),
    lines: (model) => ['style', 'styleRounds', 'copy', ...(isOpen((ready(model).round as { stage: Parameters<typeof isOpen>[0] }).stage) ? ['cancel'] : [])],
    record: (model) => ({ type: 'SampleRound', id: (ready(model).round as { id: string }).id }),
    keys: [],
    flags: (model) => {
      const decision = (ready(model).round as { decision: string | null }).decision
      return decision ? [word('products-samples', `decision.${decision}`)] : []
    },
    on: patchLoaded('round', { stage: 'DECIDED', decision: 'APPROVED' }),
    off: patchLoaded('round', { decision: null }),
  },
  {
    name: 'change order',
    of: (id) => ({ view: ChangeRecordView as never, ...recordOf(changeScreen)(id) }),
    ready: 'order',
    waiting: ['loading', 'not-found', 'error', 'no-permission'],
    back: word('products-changes', 'record.back'),
    title: (model) => (ready(model).order as { number: string }).number,
    ref: (model) => (ready(model).order as { style: { code: string } }).style.code,
    main: word('products-changes', 'order.decide'),
    lines: (model) => ['style', 'styleChanges', 'copy', ...(isLiveOrderStatus((ready(model).order as { status: Parameters<typeof isLiveOrderStatus>[0] }).status) ? ['cancel'] : [])],
    record: (model) => ({ type: 'ChangeOrder', id: (ready(model).order as { id: string }).id }),
    keys: [],
    flags: (model) => {
      const order = ready(model).order as { priority: string; status: string; approvals: { approved: number; required: number } }
      return [...(URGENT.includes(order.priority) ? [word('products-changes', `priority.${order.priority}`)] : []), ...(order.status === 'SUBMITTED' && order.approvals.required > 0 ? [fill('products-changes', 'approvals.count', order.approvals)] : [])]
    },
    on: patchLoaded('order', { priority: 'URGENT', status: 'SUBMITTED', approvals: { approved: 1, required: 2 } }),
    off: patchLoaded('order', { priority: 'NORMAL', status: 'DRAFT' }),
  },
  {
    name: 'change request',
    of: (id) => ({ view: ChangeRecordView as never, ...recordOf(changeScreen)(id) }),
    ready: 'request',
    waiting: [],
    back: word('products-changes', 'record.back'),
    title: (model) => (ready(model).request as { number: string | null }).number ?? word('products-changes', 'row.floorNoNumber'),
    ref: (model) => (ready(model).request as { style: { code: string } }).style.code,
    main: word('products-changes', 'request.decide'),
    lines: (model) => ['style', 'styleChanges', ...((ready(model).request as { number: string | null }).number ? ['copy'] : [])],
    record: (model) => ({ type: 'ChangeRequest', id: (ready(model).request as { id: string }).id }),
    keys: [],
    flags: (model) => {
      const priority = (ready(model).request as { priority: string }).priority
      return URGENT.includes(priority) ? [word('products-changes', `priority.${priority}`)] : []
    },
    on: patchLoaded('request', { priority: 'HIGH' }),
    off: patchLoaded('request', { priority: 'LOW' }),
  },
  {
    name: 'material',
    of: (id) => ({ view: materialScreen.view as never, model: caseOf(materialScreen, id) as Model }),
    ready: 'overview',
    waiting: ['loading', 'error', 'not-found', 'no-permission'],
    back: word('library', 'material.back'),
    title: (model) => ((model.material as Model).value as { code: string }).code,
    ref: (model) => ((model.material as Model).value as { name: string }).name,
    main: word('library', 'material.action.newColour'),
    lines: () => ['archive', 'copy'],
    record: () => undefined,
    keys: [word('library', 'keys.newColour'), word('library', 'keys.save')],
    flags: (model) => {
      const approval = ((model.material as Model).value as { approval?: string }).approval
      // owr-b-28 (28.3, pin moved): a pending approval says what waits ("Approval pending"); Conditional / Blocked their state words.
      if (approval === 'PENDING') return [word('products-materials-depth', 'approval.pendingFlag')]
      return approval && approval !== 'APPROVED' ? [word('products-materials-depth', `approval.state.${approval}`)] : []
    },
    on: patchValue('material', { approval: 'PENDING' }),
    off: patchValue('material', { approval: 'APPROVED' }),
  },
  {
    name: 'operation',
    of: (id) => ({ view: operationScreen.view as never, model: caseOf(operationScreen, id) as Model }),
    ready: 'definition',
    waiting: ['loading', 'error', 'not-found', 'no-permission'],
    back: word('library', 'operation.back'),
    title: (model) => ((model.operation as Model).value as { code: string }).code,
    ref: (model) => {
      const operation = (model.operation as Model).value as { name: string; nameI18n?: { en?: string } | null }
      return operation.nameI18n?.en ?? operation.name
    },
    main: null,
    lines: () => ['archive', 'copy'],
    record: () => undefined,
    keys: [word('library', 'keys.save')],
    flags: (model) => {
      const differing = ((model.operation as Model).value as { differing: number }).differing
      return differing > 0 ? [fill('library', 'operations.list.differing', { count: differing })] : []
    },
    on: patchValue('operation', { differing: 3 }),
    off: patchValue('operation', { differing: 0 }),
  },
  {
    name: 'option group',
    of: (id) => ({ view: groupScreen.view as never, model: caseOf(groupScreen, id) as Model }),
    ready: 'options',
    waiting: ['loading', 'error', 'not-found', 'no-permission'],
    back: word('products-options', 'record.back'),
    title: (model) => ((model.group as Model).value as { code: string }).code,
    ref: (model) => ((model.group as Model).value as { name: string }).name,
    main: word('products-options', 'options.add'),
    lines: () => ['edit', 'archive', 'copy'],
    record: () => undefined,
    keys: [word('products-options', 'keys.add'), word('library', 'keys.save')],
    flags: (model) => {
      const outside = ((model.group as Model).value as { outsideCertificate: number }).outsideCertificate
      return outside > 0 ? [fill('products-options', 'record.outside', { count: outside })] : []
    },
    on: patchValue('group', { outsideCertificate: 2 }),
    off: patchValue('group', { outsideCertificate: 0 }),
  },
  {
    name: 'size scale',
    of: (id) => ({ view: scaleScreen.view as never, model: caseOf(scaleScreen, id) as Model }),
    ready: 'sizes',
    waiting: ['loading', 'error', 'not-found', 'no-permission'],
    back: word('library', 'scale.back'),
    title: (model) => ((model.scale as Model).value as { code: string }).code,
    ref: (model) => ((model.scale as Model).value as { name: string }).name,
    main: word('library', 'scale.action.add'),
    lines: () => ['rename', 'archive', 'copy'],
    record: () => undefined,
    keys: [word('library', 'keys.addSizes')],
    flags: (model) => (((model.scale as Model).value as { styleCount: number }).styleCount > 0 ? [word('library', 'scale.orderFixedTag')] : []),
    on: patchValue('scale', { styleCount: 3 }),
    off: patchValue('scale', { styleCount: 0 }),
  },
  {
    name: 'size template',
    of: (id) => ({ view: templateScreen.view as never, model: caseOf(templateScreen, id) as Model }),
    ready: 'points',
    waiting: ['loading', 'error', 'not-found', 'no-permission'],
    back: word('products-mtm-templates', 'record.back'),
    title: (model) => ((model.template as Model).value as { code: string }).code,
    ref: (model) => {
      const template = (model.template as Model).value as { name: string; nameI18n?: { en?: string } | null }
      return template.nameI18n?.en ?? template.name
    },
    main: null,
    lines: () => ['rename', 'archive', 'riders', 'copy'],
    record: () => undefined,
    keys: [],
    flags: (model) => (((model.template as Model).value as { rulesOn: boolean }).rulesOn ? [word('products-mtm-templates', 'record.mtmOn')] : []),
    on: patchValue('template', { rulesOn: true }),
    off: patchValue('template', { rulesOn: false }),
  },
]

function page(entry: Page, id: string, options: { slot?: BandSlot; chatPanel?: boolean; edit?: (model: Model) => Model } = {}): { html: string; band: RecordBand; record: unknown; model: Model } {
  seen.bands.length = 0
  seen.records.length = 0
  const { view, model: read } = entry.of(id)
  const model = options.edit ? options.edit(read) : read // owr-b-22a: the same record with its flags true or false
  let node: ReactNode = createElement(view, { model: model as never, thread: THREAD })
  if (options.slot) node = createElement(BandSlotContext.Provider, { value: options.slot }, node)
  if (options.chatPanel) node = createElement(ChatPanelContext.Provider, { value: PANEL }, node)
  const html = render(node)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1), model }
}

describe('owr-b-5c — the Products records on the design band (D12)', () => {
  for (const entry of PAGES) {
    describe(entry.name, () => {
      it('the design band, never the DS DetailHeader: ‹ back · title · ref · ONE pill · the chips · ONE main · ONE ⋯ after it', () => {
        const { html, model } = page(entry, entry.ready, { slot: PRINT })
        const band = bandOf(html)
        expect(band).toContain('class="fw-rcf-dband"')
        expect(html).not.toContain('nds-detailhdr')
        const text = textOf(band)
        const parts = [entry.back, entry.title(model), entry.ref(model), ...(entry.main ? [entry.main] : [])]
        const at = parts.map((part) => text.indexOf(part))
        expect(at.every((index) => index >= 0), `${parts.join(' | ')} → ${at.join(',')}`).toBe(true)
        expect([...at].sort((a, b) => a - b)).toEqual(at)
        // R2: the sub-part left the title for the ref (no "· <ref>" after the title).
        expect(band.slice(band.indexOf('class="fw-rcf-dtitle"'), band.indexOf('</h1>'))).not.toContain(entry.ref(model))
        expect(band.match(/class="nds-pill /g)).toHaveLength(1) // R3: ONE status
        expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
        if (entry.main) {
          expect(mainOf(band).startsWith(entry.main), mainOf(band)).toBe(true)
          expect(band.indexOf('aria-haspopup="menu"')).toBeGreaterThan(band.indexOf('class="fw-rcf-primary"'))
        } else expect(band).not.toContain('class="fw-rcf-primary"')
      })

      it('the chips are the design’s flags (owr-b-12: the outline in its own tone): every pill and tag a flag, no button and no link inside a chip', () => {
        const chips = chipsOf(bandOf(page(entry, entry.ready).html))
        expect(chips.match(/class="nds-pill /g)).toHaveLength(1)
        const classes = [...chips.matchAll(/class="(nds-(?:pill|tag) [^"]*)"/g)].map((match) => match[1]!)
        // owr-b-22a (B2, pin moved from "the status and at least one chip"): the status and at most 2 flags.
        expect(classes.length).toBeGreaterThanOrEqual(1)
        expect(classes.length).toBeLessThanOrEqual(3)
        // Every DS chip carries the customer sample's flag class in a design tone (band-chip.css `.fw-band-chip.is-<tone>`).
        expect(classes.filter((name) => !/\bfw-band-chip is-(emerald|red|blue|yellow|slate)\b/.test(name)), classes.join(' | ')).toEqual([])
        expect(chips).not.toContain('<button')
        expect(chips).not.toContain('<a ')
      })

      it('owr-b-22a (B2): the chips = the ONE status pill + at most 2 STATE flags, exactly the ones the model asks for, in order', () => {
        const { html, model } = page(entry, entry.ready)
        const chips = chipsOf(bandOf(html))
        expect(chips.match(/class="nds-pill /g)).toHaveLength(1)
        expect(entry.flags(model).length).toBeLessThanOrEqual(2)
        expect(tagsOf(chips)).toEqual(entry.flags(model))
      })

      it('owr-b-22a (B2): a flag shows only while it is true (none at 0)', () => {
        const on = page(entry, entry.ready, { edit: entry.on })
        expect(entry.flags(on.model).length).toBeGreaterThan(0)
        expect(tagsOf(chipsOf(bandOf(on.html)))).toEqual(entry.flags(on.model))
        const off = page(entry, entry.ready, { edit: entry.off })
        expect(entry.flags(off.model)).toEqual([])
        expect(tagsOf(chipsOf(bandOf(off.html)))).toEqual([])
        expect(chipsOf(bandOf(off.html)).match(/class="nds-pill /g)).toHaveLength(1) // the status stays
      })

      it('the ⋯ lines in today’s order; owr-b-21: no shell Print, no Keyboard line; the page’s own keys line gone', () => {
        const { html, band, model } = page(entry, entry.ready, { slot: PRINT })
        const lines = linesOf(bandOf(html))
        expect(inOrder(lines, entry.lines(model)), lines.join(',')).toBe(true)
        expect(lines.filter((id) => id === 'print' || id === 'keys')).toEqual([]) // owr-b-21 (pin moved)
        expect((band.more ?? []).map((line) => line.id)).not.toContain('keys') // R10: its keys line left; its keys are band.keys
        expect((band.keys ?? []).map((entryKey) => entryKey.label)).toEqual(entry.keys)
      })

      it('no Live / "Updated" word in the band (W12)', () => {
        const band = bandOf(page(entry, entry.ready).html)
        expect(band).not.toContain('fw-rcf-live')
        expect(textOf(band)).not.toMatch(/\bLive\b/)
        expect(textOf(band)).not.toMatch(/\bUpdated\b/)
      })

      it('the band object: design; no chatInBand, no picture, no People; the record named only where there is a thread', () => {
        const { band, record, model } = page(entry, entry.ready)
        expect(band.design).toBe(true)
        expect(band.chatInBand).toBeUndefined()
        expect(band.picture).toBeUndefined()
        expect(band.people).toBeUndefined()
        expect(band.noMore).toBeUndefined()
        expect(band.doorsOnPage).toBeUndefined()
        expect(record).toEqual(entry.record(model))
      })

      it('with the office chat panel: no Chat in the band (the top bar’s Chat opens the record’s conversation)', () => {
        const band = bandOf(page(entry, entry.ready, { chatPanel: true }).html)
        expect(textOf(band)).not.toMatch(/\bChat\b/)
        expect(band).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
      })

      it('every state before the read draws the design band (no jump once it is read)', () => {
        for (const id of entry.waiting) {
          const { html, band } = page(entry, id)
          expect(band.design, id).toBe(true)
          expect(html, id).toContain('class="fw-rcf-dband"')
          expect(html, id).not.toContain('nds-detailhdr')
        }
      })
    })
  }
})

// owr-b-22a (brief owr-b-22 B3, B4, B6; pins moved from owr-b-5c's "what each page's chips hold (today's parts, in today's order)"):
// every old chip that is no STATE flag left the band, and the page's body says it (the first tab's facts), never lost.
describe('owr-b-22a — what left each band is in the page’s body (B3), said once (B6)', () => {
  const byName = (name: string): Page => PAGES.find((entry) => entry.name === name)!
  const chipText = (html: string): string => textOf(chipsOf(bandOf(html)))
  const escaped = (words: string): string => words.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  /** In the body as words, or as a field's value (an editable tab draws its value in the field). */
  const inBody = (html: string, words: string): boolean => textOf(bodyOf(html)).includes(words) || bodyOf(html).includes(escaped(words))
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('the sample round: kind and round, for whom and the revision left the band for the Request tab; "Fit · Fit · round n" never', () => {
    const { html, model } = page(byName('sample round'), 'request')
    const round = ready(model).round as { kind: string; roundNo: number; party: { code: string; name: string } | null }
    const kind = word('products-samples', `kind.${round.kind}`)
    const roundWords = fill('products-samples', 'round.label', { kind, n: round.roundNo })
    for (const gone of [kind, roundWords, 'Made from revision', word('products-samples', 'row.internal')]) expect(chipText(html), gone).not.toContain(gone)
    if (round.party) expect(chipText(html)).not.toContain(round.party.name)
    expect(inBody(html, roundWords)).toBe(true) // the Request tab's Kind fact
    if (round.party) expect(inBody(html, `${round.party.code} · ${round.party.name}`)).toBe(true) // its For fact
    expect(textOf(html)).not.toContain(`${kind} · ${kind}`)
    const source = read('./samples/record/view/SampleRecordView.tsx')
    expect(source).not.toContain('fw-smp-title-name')
    expect(source).not.toContain('<KindTag')
    expect(source).not.toContain("t('record.pinned'")
    expect(source).toContain("record={{ type: 'SampleRound', id: r.id }")
  })

  it('the change: its kind word and its title left the band for the Change tab (Kind fact, the title above the reason)', () => {
    for (const [name, id, key] of [['change order', 'order', 'order'], ['change request', 'request', 'request']] as const) {
      const { html, model } = page(byName(name), id)
      const change = ready(model)[key] as { title: string }
      const kind = word('products-changes', `kind.${key}`)
      expect(chipText(html), name).not.toContain(change.title)
      expect(chipText(html), name).not.toContain(kind)
      expect(inBody(html, change.title), name).toBe(true)
      expect(inBody(html, kind), name).toBe(true)
    }
    const source = read('./changes/record/view/ChangeRecordView.tsx')
    expect(source).toContain("record={{ type: model.kind === 'order' ? 'ChangeOrder' : 'ChangeRequest', id }")
    expect(source).not.toContain('truncate title={(order ?? request)!.title}')
    expect(source).not.toContain('<KindTag')
    expect(source).not.toContain('fw-chg-title-name')
  })

  it('owr-b-22a (22a.5; the BASE lead): a submitted change order\'s approvals "n of m" is the design\'s yellow flag (rec.js:171 asks, prod.js:64)', () => {
    const source = read('./changes/record/view/ChangeRecordView.tsx')
    expect(source).toMatch(/order\.approvals\.required > 0 && \(\s+<Tag tone="warning" className=\{chipClassOf\('warning'\)\}>\s+\{t\('approvals\.count'/)
    const on = page(byName('change order'), 'order', { edit: patchLoaded('order', { priority: 'NORMAL', status: 'SUBMITTED', approvals: { approved: 1, required: 2 } }) })
    expect(chipsOf(bandOf(on.html))).toMatch(/class="nds-tag warning [^"]*fw-band-chip is-yellow/)
  })

  it('owr-b-28 (28.3; look B-14c): a pending material approval is the design\'s yellow "what waits" flag, its words "Approval pending" (en + it)', () => {
    const pending = page(byName('material'), 'overview', { edit: patchValue('material', { approval: 'PENDING' }) })
    const chips = chipsOf(bandOf(pending.html))
    expect(chips).toMatch(/class="nds-tag warning [^"]*fw-band-chip is-yellow/)
    expect(chips).not.toContain('fw-band-chip is-slate')
    expect(tagsOf(chips)).toEqual(['Approval pending'])
    expect(chipText(pending.html)).not.toContain('Pending') // no lone "Pending" (B6)
    expect(CATALOGUE.en['products-materials-depth']!['approval.pendingFlag']).toBe('Approval pending')
    expect(CATALOGUE.it['products-materials-depth']!['approval.pendingFlag']).toBe('Approvazione in attesa')
    // Conditional and Blocked keep their state words in their own tones (the list's Approval column).
    const blocked = chipsOf(bandOf(page(byName('material'), 'overview', { edit: patchValue('material', { approval: 'BLOCKED' }) }).html))
    expect(tagsOf(blocked)).toEqual([word('products-materials-depth', 'approval.state.BLOCKED')])
    expect(blocked).toMatch(/class="nds-tag danger [^"]*fw-band-chip is-red/)
    // The list keeps its own Approval pill (neutral for Pending): only the band's flag changed.
    expect(read('./materials/view/MaterialsListView.tsx')).toContain('<Pill tone={APPROVAL_TONE[data.approval]}>{td(`approval.state.${data.approval}`)}</Pill>')
  })

  it('the material: kind, tracking, Cr VI, PPE, the default supplier and the base unit left the band; the Overview says them (kind first at a glance)', () => {
    const { html, model } = page(byName('material'), 'overview')
    const material = (model.material as Model).value as { kind: string; tracking: string; defaultSupplier: { name: string } | null }
    const kind = word('library', `kind.${material.kind}`)
    for (const gone of [kind, word('library', `tracking.${material.tracking}`), ...(material.defaultSupplier ? [material.defaultSupplier.name] : []), 'Cr VI', ' · ']) expect(chipText(html), gone).not.toContain(gone)
    expect(inBody(html, word('library', 'material.side.kind'))).toBe(true)
    expect(inBody(html, kind)).toBe(true)
    if (material.defaultSupplier) expect(inBody(html, material.defaultSupplier.name)).toBe(true)
    const source = read('./materials/record/view/MaterialRecordView.tsx')
    expect(source).toContain('<Tag tone={APPROVAL_TONE[material.approval]} className={chipClassOf(APPROVAL_TONE[material.approval])}>')
    expect(source).not.toContain('<Pill tone={APPROVAL_TONE')
    expect(source).not.toContain("t('material.baseIn'")
    expect(read('./materials/record/view/OverviewTab.tsx')).toContain("{ label: t('material.side.kind'), value: t(`kind.${material.kind}`) },")
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale].library!['material.side.kind'], locale).toBeTruthy()
      expect(CATALOGUE[locale].library!['material.baseIn'], locale).toBeUndefined()
    }
  })

  it('the operation: minutes, where used, department and machine left the band (the Definition and Minutes tabs say them)', () => {
    const { html, model } = page(byName('operation'), 'definition')
    const operation = (model.operation as Model).value as { workCentreKind: string; machineType: string | null; usedIn: number }
    const department = word('library', `department.${operation.workCentreKind}`)
    for (const gone of [department, fill('library', 'operations.list.usedIn', { count: operation.usedIn }), ...(operation.machineType ? [operation.machineType] : [])]) expect(chipText(html), gone).not.toContain(gone)
    expect(inBody(html, department)).toBe(true)
    if (operation.machineType) expect(inBody(html, operation.machineType)).toBe(true)
    const source = read('./operations/record/view/OperationRecordView.tsx')
    expect(source).toContain("<ReadField label={t('operation.smv')} value={t('operations.list.minutes'") // the Minutes tab
    expect(source).toContain("{ label: t('operation.minutes.used'), value: t('operations.list.usedIn', { count: operation.usedIn }) }")
  })

  it('the option group: its description and "kind · picks · company" left the band for the facts above the Options tab', () => {
    const { html, model } = page(byName('option group'), 'options')
    const group = (model.group as Model).value as { kind: string; picks: { en: string }; description: string | null; companyId: string | null }
    const picks = fill('products-options', 'record.picks', { picks: group.picks.en })
    expect(chipText(html)).not.toContain(picks)
    if (group.description) expect(chipText(html)).not.toContain(group.description)
    expect(inBody(html, `${word('products-options', `kind.${group.kind}`)} · ${picks}`)).toBe(true)
    expect(inBody(html, group.companyId ? ((model.companyName as string | null | undefined) ?? word('products-options', 'record.ownCompany')) : word('products-options', 'list.everyCompany'))).toBe(true)
    if (group.description) expect(inBody(html, group.description)).toBe(true)
    const body = bodyOf(html)
    expect(body.indexOf(picks)).toBeGreaterThan(-1)
    expect(body.indexOf(picks)).toBeLessThan(body.indexOf('class="fw-opt-cardhead"')) // first in the body, above the Options card
  })

  it('the size scale: how many sizes, the range and how many styles left the band for the head of the Sizes tab', () => {
    const { html, model } = page(byName('size scale'), 'sizes')
    const scale = (model.scale as Model).value as { codes: readonly string[]; styleCount: number }
    const sizes = fill('library', 'sizes.list.sizeCount', { count: scale.codes.length })
    const styles = fill('library', 'sizes.list.styles', { count: scale.styleCount })
    expect(chipText(html)).not.toContain(sizes)
    expect(chipText(html)).not.toContain(styles)
    // owr-b-28 (28.4; look B-14f, B6; pin moved): while the lock line says "n styles use this scale …", the hint leaves its style count out.
    expect(inBody(html, `${sizes} · ${scale.codes[0]}–${scale.codes.at(-1)}`)).toBe(true)
    expect(inBody(html, `${sizes} · ${scale.codes[0]}–${scale.codes.at(-1)} · ${styles}`)).toBe(false)
    expect(inBody(html, fill('library', 'scale.held.order', { count: scale.styleCount }))).toBe(true)
    // A reader (no lock line: their held reason is the right): the hint says the style count itself.
    const reader = page(byName('size scale'), 'sizes-quality').html
    expect(inBody(reader, `${sizes} · ${scale.codes[0]}–${scale.codes.at(-1)} · ${styles}`)).toBe(true)
    expect(inBody(reader, fill('library', 'scale.held.order', { count: scale.styleCount }))).toBe(false)
  })

  it('owr-b-28 (28.4; look B-14f, B6): the size scale says its style count ONCE on the Sizes tab — in the hint or in the lock line, never both', () => {
    for (const id of ['sizes', 'sizes-quality']) {
      const { html, model } = page(byName('size scale'), id)
      const scale = (model.scale as Model).value as { styleCount: number }
      const styles = fill('library', 'sizes.list.styles', { count: scale.styleCount })
      const said = textOf(bodyOf(html)).split(styles).length - 1
      expect(said, id).toBe(1)
    }
    expect(read('./sizes/record/view/ScaleRecordView.tsx')).toContain("...(lockLine ? [] : [t('sizes.list.styles', { count: scale.styleCount })])")
  })

  it('the measurement template: "Made-to-measure on" says what it is (never a lone "On" / "Off"); product type and company head the Points tab', () => {
    const on = page(byName('size template'), 'points', { edit: byName('size template').on })
    expect(tagsOf(chipsOf(bandOf(on.html)))).toEqual([word('products-mtm-templates', 'record.mtmOn')])
    const { html, model } = page(byName('size template'), 'points', { edit: byName('size template').off })
    const tags = tagsOf(chipsOf(bandOf(html)))
    for (const lone of [word('products-mtm-templates', 'mtm.on'), word('products-mtm-templates', 'mtm.off')]) expect(tags, lone).not.toContain(lone)
    const template = (model.template as Model).value as { productType: string; companyId: string | null }
    const type = word('products-mtm-templates', `type.${template.productType}`)
    const company = word('products-mtm-templates', template.companyId ? 'record.ownCompany' : 'record.everyCompany')
    expect(chipText(html)).not.toContain(type)
    expect(chipText(html)).not.toContain(company)
    expect(inBody(html, `${type} · ${company}`)).toBe(true)
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['products-mtm-templates']!['record.mtmOn'], locale).toBeTruthy()
  })

  it('the words only the old chips said are gone in en and it (nothing unused stays)', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale]['products-samples']!['record.for'], locale).toBeUndefined()
      expect(CATALOGUE[locale]['products-samples']!['record.pinned'], locale).toBeUndefined()
    }
  })
})

describe('owr-b-5c — pattern M: the five library records moved onto the shared frame; the library frame is gone', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
  const views = ['./materials/record/view/MaterialRecordView.tsx', './operations/record/view/OperationRecordView.tsx', './options/record/view/GroupRecordView.tsx', './sizes/record/view/ScaleRecordView.tsx', './sizes/templates/record/view/TemplateRecordView.tsx']

  it('each view imports the shared RecordFrame; none draws the library’s own band, state or keys dialog', () => {
    for (const path of views) {
      const source = read(path)
      expect(source, path).toMatch(/import \{ RecordFrame[^}]*\} from '(\.\.\/)+_shared\/record-frame\/RecordFrame'/)
      expect(source, path).not.toContain('RecordState')
      expect(source, path).not.toContain('KeysDialog')
      expect(source, path).not.toContain("kind: 'help'")
      expect(source, path).not.toContain('DetailHeader')
      expect(source, path).toContain('design: true')
    }
  })

  it('library/parts.tsx exports no RecordFrame and no RecordState (its band CSS gone); the pre-read and the tabs are the shared frame’s', () => {
    const parts = read('./library/parts.tsx')
    expect(parts).not.toContain('export function RecordFrame')
    expect(parts).not.toContain('export function RecordState')
    expect(parts).not.toContain('DetailHeader')
    // owr-b-19 (19.1, pin moved): the pre-read, the tabs and the doors are the ONE pattern-M parts (_shared/record-frame/pattern-m.tsx);
    // the library keeps only its look (its words and classes) — no copy of its own.
    expect(parts).toContain("import type { WaitingLook } from '../../_shared/record-frame/pattern-m'")
    expect(parts).toContain("export const LIBRARY_WAITING: WaitingLook = { ns: 'library', hint: 'fw-lib-hint fw-lib-inline', stack: 'fw-lib-skeleton', skeletonWidth: 240 }")
    expect(parts).not.toMatch(/export function (RecordWaiting|RecordTabs|FrameDoors)\b/)
    const shared = read('../_shared/record-frame/pattern-m.tsx')
    expect(shared).toContain('export function RecordWaiting')
    expect(shared).toContain('export function RecordTabs')
    for (const path of views) expect(read(path), path).toContain("_shared/record-frame/pattern-m'")
    const css = read('./library/library.css')
    expect(css).not.toContain('.fw-lib-band')
    expect(css).not.toContain('.fw-lib-facts')
    expect(css).not.toContain('.fw-lib-title-name')
  })

  it('a page’s ? opens the frame’s Keyboard window (FrameDoors → openKeys), never its own dialog', () => {
    for (const path of views.slice(0, 4)) {
      const source = read(path)
      expect(source, path).toContain('<FrameDoors into={doors} />')
      expect(source, path).toContain('doors.current?.openKeys?.()')
    }
  })

  it('the record models carry no "help" dialog any more; the library’s keys.menu / keys.help words are gone in en and it', () => {
    expect(read('./materials/record/record-model.ts')).not.toContain("kind: 'help'")
    expect(read('./options/view-model.ts')).not.toContain("| { kind: 'help' }")
    expect(read('./sizes/record/view/ScaleRecordView.tsx')).not.toContain("{ kind: 'help' }")
    expect(read('./operations/record/view/OperationRecordView.tsx')).not.toContain("'archive' | 'help'")
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale].library!['keys.menu'], locale).toBeUndefined()
      expect(CATALOGUE[locale].library!['keys.help'], locale).toBeUndefined()
      expect(CATALOGUE[locale].library!['keys.title'], locale).toBeTruthy() // the list pages' keys dialog keeps its title
    }
  })

  it('ONE flag mechanism: the chip parts take an optional `flag` (owr-b-12’s chipClassOf), the views use it, no second flag CSS', () => {
    const viaFlag = ['./samples/parts.tsx', './changes/parts.tsx']
    for (const path of viaFlag) {
      const source = read(path)
      expect(source, path).toContain("import { chipClassOf } from '")
      expect(source, path).toContain('className={flag ? chipClassOf(')
    }
    expect(read('./samples/record/view/SampleRecordView.tsx')).toContain('<StagePill stage={r.stage} flag />')
    expect(read('./samples/record/view/SampleRecordView.tsx')).toContain('meta: r.decision ? <DecisionTag decision={r.decision} flag /> : undefined,')
    expect(read('./changes/record/view/ChangeRecordView.tsx')).toContain('<OrderPill status={order.status} flag />')
    expect(read('./changes/record/view/ChangeRecordView.tsx')).toContain('{urgent((order ?? request)!.priority) && <PriorityTag priority={(order ?? request)!.priority} flag />}')
    // owr-b-22a (B6, pin moved from `<OnOffTag on={template.rulesOn} flag />`): the template's ONE flag is its own words, drawn with the
    // same chipClassOf; OnOffTag (the list's and the Made-to-measure tab's) has no flag face any more.
    const template = read('./sizes/templates/record/view/TemplateRecordView.tsx')
    expect(template).toContain("<Tag tone=\"success\" className={chipClassOf('success')}>")
    expect(template).toContain("{t('record.mtmOn')}")
    expect(template).not.toContain('<OnOffTag')
    expect(read('./sizes/templates/parts.tsx')).not.toContain('chipClassOf')
    for (const path of [...views, './samples/record/view/SampleRecordView.tsx', './changes/record/view/ChangeRecordView.tsx']) expect(read(path), path).not.toContain('band-flags')
  })
})
