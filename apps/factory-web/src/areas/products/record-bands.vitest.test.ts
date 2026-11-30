import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../lib/i18n/messages'
import { ChatPanelContext, type ChatPanel } from '../../lib/record-frame/chat-panel'
import { render, textOf } from '../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../shell/office/band-slot'
import type { RecordBand, RecordFrameProps } from '../_shared/record-frame/RecordFrame'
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
 * today's order with the shell's Print inside and the frame's ONE Keyboard line last (the page's own "Keyboard shortcuts" line gone, its
 * keys in `band.keys`); no Live / "Updated" word; the band object: `design`, no `chatInBand`, no picture, no People, `record` = the
 * thread's type + id where there is a thread; with the office chat panel no Chat in the band; every state before the read draws the
 * design band too.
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
const PRINT: BandSlot = { element: null, print: { href: '/w/DEMO/products/x?print=1', label: 'Print', hint: 'Print view of the record (new tab)' }, claim: () => () => undefined }
const panel = (): ChatPanel => ({ open: () => undefined, offer: () => undefined, release: () => undefined, toggle: () => undefined, showing: null, recordHost: null, isOpen: false, panelId: 'fw-chat-panel-x' })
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
  /** The ⋯ lines that must be there, in this order (Print and Keyboard last). */
  readonly lines: (model: Model) => readonly string[]
  /** The record the page names (its thread's type + id), or undefined: no thread. */
  readonly record: (model: Model) => { type: string; id: string } | undefined
  /** The page's own keys in `band.keys`, in order. */
  readonly keys: readonly string[]
}

const caseOf = (screen: { cases: readonly { id: string; model: unknown }[] }, id: string): unknown => screen.cases.find((item) => item.id === id)!.model
const recordOf = (screen: { cases: readonly { id: string; model: unknown }[] }) => (id: string) => ({ model: (caseOf(screen, id) as { record: Model }).record })
/** The sample's and the change's read (`loaded`: the round, the order or the request). */
const ready = (model: Model): Model => model.loaded as Model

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
    lines: (model) => ['style', 'styleRounds', 'copy', ...(isOpen((ready(model).round as { stage: Parameters<typeof isOpen>[0] }).stage) ? ['cancel'] : []), 'print', 'keys'],
    record: (model) => ({ type: 'SampleRound', id: (ready(model).round as { id: string }).id }),
    keys: [],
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
    lines: (model) => ['style', 'styleChanges', 'copy', ...(isLiveOrderStatus((ready(model).order as { status: Parameters<typeof isLiveOrderStatus>[0] }).status) ? ['cancel'] : []), 'print', 'keys'],
    record: (model) => ({ type: 'ChangeOrder', id: (ready(model).order as { id: string }).id }),
    keys: [],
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
    lines: (model) => ['style', 'styleChanges', ...((ready(model).request as { number: string | null }).number ? ['copy'] : []), 'print', 'keys'],
    record: (model) => ({ type: 'ChangeRequest', id: (ready(model).request as { id: string }).id }),
    keys: [],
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
    lines: () => ['archive', 'copy', 'print', 'keys'],
    record: () => undefined,
    keys: [word('library', 'keys.newColour'), word('library', 'keys.save')],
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
    lines: () => ['archive', 'copy', 'print', 'keys'],
    record: () => undefined,
    keys: [word('library', 'keys.save')],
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
    lines: () => ['edit', 'archive', 'copy', 'print', 'keys'],
    record: () => undefined,
    keys: [word('products-options', 'keys.add'), word('library', 'keys.save')],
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
    lines: () => ['rename', 'archive', 'copy', 'print', 'keys'],
    record: () => undefined,
    keys: [word('library', 'keys.addSizes')],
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
    lines: () => ['rename', 'archive', 'riders', 'copy', 'print', 'keys'],
    record: () => undefined,
    keys: [],
  },
]

function page(entry: Page, id: string, options: { slot?: BandSlot; chatPanel?: boolean } = {}): { html: string; band: RecordBand; record: unknown; model: Model } {
  seen.bands.length = 0
  seen.records.length = 0
  const { view, model } = entry.of(id)
  let node: ReactNode = createElement(view, { model: model as never, thread: THREAD })
  if (options.slot) node = createElement(BandSlotContext.Provider, { value: options.slot }, node)
  if (options.chatPanel) node = createElement(ChatPanelContext.Provider, { value: panel() }, node)
  const html = render(node)
  return { html, band: seen.bands.at(-1) as RecordBand, record: seen.records.at(-1), model }
}
const bandOf = (html: string): string => html.slice(html.indexOf('class="fw-rcf-dband'), html.search(/class="fw-rcf[ "]/))
const chipsOf = (band: string): string => band.slice(band.indexOf('class="fw-rcf-dchips"'), band.indexOf('class="fw-rcf-dacts"'))
const linesOf = (band: string): string[] => [...band.matchAll(/data-line="([^"]+)"/g)].map((match) => match[1]!)
/** The band's ONE main button: its words (from the main's place to the ⋯). */
const mainOf = (band: string): string => {
  if (!band.includes('class="fw-rcf-primary"')) return ''
  const from = band.indexOf('>', band.indexOf('class="fw-rcf-primary"')) + 1
  return textOf(band.slice(from, band.lastIndexOf('<', band.indexOf('class="menu-stand-in"')))).trim()
}
const inOrder = (all: readonly string[], wanted: readonly string[]): boolean => {
  const at = wanted.map((id) => all.indexOf(id))
  return at.every((index) => index >= 0) && at.every((index, i) => i === 0 || index > at[i - 1]!)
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
        expect(classes.length).toBeGreaterThanOrEqual(2) // the status and at least one chip
        // Every DS chip carries the customer sample's flag class in a design tone (band-chip.css `.fw-band-chip.is-<tone>`).
        expect(classes.filter((name) => !/\bfw-band-chip is-(emerald|red|blue|yellow|slate)\b/.test(name)), classes.join(' | ')).toEqual([])
        expect(chips).not.toContain('<button')
        expect(chips).not.toContain('<a ')
      })

      it('the ⋯ lines in today’s order, the shell’s Print inside, the frame’s ONE Keyboard line last; the page’s own keys line gone', () => {
        const { html, band, model } = page(entry, entry.ready, { slot: PRINT })
        const lines = linesOf(bandOf(html))
        expect(inOrder(lines, entry.lines(model)), lines.join(',')).toBe(true)
        expect(lines.at(-1)).toBe('keys')
        expect(lines.filter((id) => id === 'keys')).toHaveLength(1)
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

describe('owr-b-5c — what each page’s chips hold (today’s parts, in today’s order: R3, R4, R11)', () => {
  const chipText = (entry: Page, id: string): string => textOf(chipsOf(bandOf(page(entry, id).html)))
  const byName = (name: string): Page => PAGES.find((entry) => entry.name === name)!

  it('the sample round: its kind, round, for whom, "Made from revision n" (plain words became flags)', () => {
    const text = chipText(byName('sample round'), 'request')
    expect(text).toContain('Made from revision')
    const source = readFileSync(new URL('./samples/record/view/SampleRecordView.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('fw-smp-title-name')
    expect(source).toContain("record={{ type: 'SampleRound', id: r.id }")
  })

  it('the change: kind, priority, its title (one line, the whole words on hover) and a change order’s approvals', () => {
    const source = readFileSync(new URL('./changes/record/view/ChangeRecordView.tsx', import.meta.url), 'utf8')
    expect(source).toContain("record={{ type: model.kind === 'order' ? 'ChangeOrder' : 'ChangeRequest', id }")
    expect(source).toContain("<Tag tone=\"neutral\" className={chipClassOf('neutral')} truncate title={(order ?? request)!.title}>")
    expect(source).not.toContain('fw-chg-title-name')
  })

  it('the material: the approval is a flag (no second pill), the default supplier · base unit the last flag', () => {
    const source = readFileSync(new URL('./materials/record/view/MaterialRecordView.tsx', import.meta.url), 'utf8')
    expect(source).toContain('<Tag tone={APPROVAL_TONE[material.approval]} className={chipClassOf(APPROVAL_TONE[material.approval])}>')
    expect(source).not.toContain('<Pill tone={APPROVAL_TONE')
    const text = chipText(byName('material'), 'overview')
    expect(text).toMatch(/· /) // "supplier · base in …"
  })

  it('the size template: Made-to-measure On / Off left the status for the first flag; the status holds ONE pill only', () => {
    const band = bandOf(page(byName('size template'), 'points').html)
    const chips = chipsOf(band)
    const pillAt = chips.indexOf('class="nds-pill ')
    const firstTagAt = chips.indexOf('class="nds-tag ')
    expect(pillAt).toBeGreaterThan(-1)
    expect(firstTagAt).toBeGreaterThan(pillAt)
    const onOff = [word('products-mtm-templates', 'mtm.on'), word('products-mtm-templates', 'mtm.off')]
    expect(onOff.some((value) => textOf(chips.slice(chips.lastIndexOf('<', firstTagAt))).startsWith(value))).toBe(true)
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
    const viaFlag = ['./samples/parts.tsx', './changes/parts.tsx', './sizes/templates/parts.tsx']
    for (const path of viaFlag) {
      const source = read(path)
      expect(source, path).toContain("import { chipClassOf } from '")
      expect(source, path).toContain('className={flag ? chipClassOf(')
    }
    expect(read('./samples/record/view/SampleRecordView.tsx')).toContain('<StagePill stage={r.stage} flag />')
    expect(read('./changes/record/view/ChangeRecordView.tsx')).toContain('<OrderPill status={order.status} flag />')
    expect(read('./sizes/templates/record/view/TemplateRecordView.tsx')).toContain('<OnOffTag on={template.rulesOn} flag />')
    for (const path of [...views, './samples/record/view/SampleRecordView.tsx', './changes/record/view/ChangeRecordView.tsx']) expect(read(path), path).not.toContain('band-flags')
  })
})
