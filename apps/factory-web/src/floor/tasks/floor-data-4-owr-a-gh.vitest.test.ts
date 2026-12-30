import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../lib/api/errors'
import { FLOOR_DATA_NS } from '../../lib/floor-words/data-words'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { baseLocaleOf, type FloorLocale } from '../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { signedInFrame } from '../frame/fixtures'
import { designScreen as scanScreen } from '../scan/fixtures'
import { holdReasonWords } from './final-inspection/Final'
import { designScreen as lineScreen } from './lineview/fixtures'
import { otherKindHere, otherKindStartOf } from './scans/anyway'
import { OperationView, type CountsStep } from './scans/view/OperationView'
import { KIND_REASON_MAX, kindReasonOf, OTHER_KIND, otherKindAlone, otherKindWarnings } from './shared/anyway'
import { taskProblemOf } from './shared/task-api'
import { FLOOR_NAMESPACES } from './routes'

/**
 * owr-a-gh-floor-data-4 (glitch hunt, lane BUILD-A; the leftovers floor-data-3 and walk2-floor named):
 *   words  on an Urdu floor (the page locale is then `en`) the line view's scan-on-behalf scrap / rework tiles, an off-standard block's
 *          code (list, title, card), the scan screen's machine class and the final bench's hold reason said English: they now ask in
 *          the floor's data language — the office's own Urdu first, else the floor-data standard words of a row nobody renamed (SCRAP,
 *          REWORK, CLASS, HOLD), else its English. Italian and English as before.
 *   OTHER_KIND  the Operation screen (a Start; a Done before it is queued) and the line view's scan on behalf refused a step of other
 *          work than the station's with no way on: the floor's "Do it anyway?" window now asks why it is done here, and the act goes
 *          (again) with it as the API's `kindReason` — the basket page's way (owr-a-gh-walk2-floor), one copy in tasks/shared/anyway.
 * Made-up data.
 */

vi.mock('../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), children) : null),
}))

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const ur = (key: string): string => URDU[FLOOR_DATA_NS]![key]!
const URDU_LETTERS = /[؀-ۿ]/

function onFloor(spoken: FloorLocale, view: ComponentType<{ model: unknown }>, model: unknown): string {
  const tree: ReactElement = createElement(I18nProvider, { locale: baseLocaleOf(spoken), messages: messagesFor(spoken, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: spoken }, createElement(view, { model })))
  return renderToString(tree)
}
const caseOf = <M,>(screen: { readonly cases: readonly { readonly id: string; readonly model: M }[] }, id: string): M => screen.cases.find((entry) => entry.id === id)!.model

describe('owr-a-gh-floor-data-4 — the leftover company words in the floor\'s language (through the provider, never a direct "ur")', () => {
  const lineView = lineScreen.view as ComponentType<{ model: unknown }>

  it('the line view\'s scan on behalf: a standard scrap tile in Urdu, a renamed rework tile in its own English; Italian as before', () => {
    const model = caseOf(lineScreen, 'behalf-counts')
    const urdu = onFloor('ur', lineView, model)
    expect(urdu).toContain(ur('SCRAP.STAIN'))
    expect(urdu).toContain('Seam')
    const italian = onFloor('it', lineView, model)
    expect(italian).toContain('Macchia')
    expect(italian).not.toContain(ur('SCRAP.STAIN'))
  })

  it('an off-standard block: the office\'s own Urdu in the list, the title and the card; none: its English; Italian as before', () => {
    type Block = { row: { code: Record<string, unknown> } }
    type Model = { step: { item: Block }; waiting: Block[] }
    const base = caseOf(lineScreen, 'block') as unknown as Model
    const urduWords = 'سامان کا انتظار'
    const item = { ...base.step.item, row: { ...base.step.item.row, code: { ...base.step.item.row.code, labelI18n: { ur: urduWords } } } }
    const withUrdu = { ...base, step: { ...base.step, item } }
    const urdu = onFloor('ur', lineView, withUrdu)
    expect(urdu).toContain(urduWords)
    expect(urdu).not.toContain('Waiting for material')
    expect(onFloor('ur', lineView, base)).toContain('Waiting for material')
    expect(onFloor('it', lineView, withUrdu)).toContain('Attesa materiale')
    const now = caseOf(lineScreen, 'now') as unknown as Model
    const list = { ...now, waiting: now.waiting.map((entry) => (entry.row.code?.code === 'WAIT_MATERIAL' ? { ...entry, row: { ...entry.row, code: { ...entry.row.code, labelI18n: { ur: urduWords } } } } : entry)) }
    expect(onFloor('ur', lineView, list)).toContain(urduWords)
  })

  it('the scan screen\'s machine: a standard class in Urdu, a renamed class in its own English; Italian as before', () => {
    const view = scanScreen.view as ComponentType<{ model: unknown }>
    type Model = { result: { type: Record<string, unknown> } }
    const model = caseOf(scanScreen, 'machine') as unknown as Model
    expect(onFloor('ur', view, model)).toContain(ur('CLASS.LOCKSTITCH'))
    expect(onFloor('it', view, model)).toContain('Lineare')
    const renamed = { ...model, result: { ...model.result, type: { ...model.result.type, labelEn: 'Our flat-bed' } } }
    expect(onFloor('ur', view, renamed)).toContain('Our flat-bed')
  })

  it('the final bench\'s hold reason: a standard reason in Urdu, a renamed one in its English; Italian and English the API\'s own', () => {
    const hold = { reasonCode: 'QUALITY_CHECK', reasonIt: 'Verifica qualità', reasonEn: CATALOGUE.en[FLOOR_DATA_NS]!['HOLD.QUALITY_CHECK']! }
    expect(holdReasonWords(hold, 'ur')).toBe(ur('HOLD.QUALITY_CHECK'))
    expect(holdReasonWords(hold, 'it')).toBe('Verifica qualità')
    expect(holdReasonWords(hold, 'en')).toBe(hold.reasonEn)
    expect(holdReasonWords({ ...hold, reasonEn: 'Our own check' }, 'ur')).toBe('Our own check')
    const final = src('./final-inspection/Final.tsx')
    expect(final).toContain('const lang = useDataLanguage()')
    expect(final).toContain('orderModel(loaded, { online, can, language: lang })')
    expect(final).toContain('setHeld({ reason: holdReasonWords(answer.value.hold, lang)')
  })
})

describe('owr-a-gh-floor-data-4 — OTHER_KIND: a step of other work than the station\'s is done with a reason', () => {
  const refused = (...paths: string[]) => taskProblemOf(new ApiError('conflict', 409, 'conflict', 'Refused.', null, paths.map((path) => ({ path, message: 'CUT-01 is a cutting station; Op 20 Stitch the body is sewing work.' }))))
  const t = createTranslator('en', messagesFor('en', ['floor-scans'])['floor-scans']!)

  it('the one rule and the one cut (shared): OTHER_KIND alone opens the window; with another rule, or any other code, no window', () => {
    expect(otherKindAlone(refused('refusal/OTHER_KIND'))).toBe(true)
    expect(otherKindAlone(refused('refusal/OTHER_KIND', 'refusal/ON_HOLD'))).toBe(false)
    expect(otherKindAlone(refused('refusal/ON_HOLD'))).toBe(false)
    expect(otherKindAlone({ kind: 'offline' })).toBe(false)
    expect(otherKindWarnings(t)).toEqual([{ code: OTHER_KIND, words: t('anyway.OTHER_KIND') }])
    expect(kindReasonOf('  Machine is down  ')).toBe('Machine is down')
    expect(kindReasonOf('x'.repeat(250))).toHaveLength(KIND_REASON_MAX)
  })

  it('the window\'s line in en, it and ur on both screens (Operation: floor-scans; line view: floor-lineview)', () => {
    for (const ns of ['floor-scans', 'floor-lineview']) {
      expect(CATALOGUE.en[ns]!['anyway.OTHER_KIND'], ns).toBeTruthy()
      expect(CATALOGUE.it[ns]!['anyway.OTHER_KIND'], ns).toBeTruthy()
      expect(URDU[ns]!['anyway.OTHER_KIND'], ns).toMatch(URDU_LETTERS)
    }
  })

  it('the Operation screen: a Start refused OTHER_KIND alone keeps the step for the window; a Done asks first from the card\'s own facts', () => {
    const from = { kind: 'counts' } as unknown as CountsStep
    expect(otherKindStartOf(refused('refusal/OTHER_KIND'), from, t)).toEqual({ kind: 'otherKind', act: 'start', from, warnings: [{ code: OTHER_KIND, words: t('anyway.OTHER_KIND') }] })
    expect(otherKindStartOf(refused('refusal/OTHER_KIND', 'refusal/ON_HOLD'), from, t)).toBeNull()
    const station = { id: 's-1', code: 'CUT-01', name: 'Taglio 1', kind: 'CUTTING' }
    expect(otherKindHere({ station }, { workCentreKind: 'SEWING' })).toBe(true)
    expect(otherKindHere({ station }, { workCentreKind: 'CUTTING' })).toBe(false)
    expect(otherKindHere({ station: null }, { workCentreKind: 'SEWING' })).toBe(false) // a tablet with no station: the API never refuses
  })

  it('the Operation screen sends the reason as kindReason with the Start and the Done of that step (source pins)', () => {
    const screen = src('./scans/Operation.tsx')
    expect(screen).toContain("const sent = await timed(from, 'start', { ...members(), ...kindReasonFor(from) })")
    expect(screen.match(/kindReasonFor\(from\)/g)).toHaveLength(1) // no other timing act knows the word: the office would refuse it
    expect(screen).toContain('workOrderOperationId: from.operation.id, ...extra }')
    expect(screen).toContain('...kindReasonFor(step) } }')
    expect(screen).toContain('if (otherKindHere(card, operation) && !kindReasonFor(step).kindReason) {')
    expect(screen).toContain("const kind = sent?.route === 'start' ? otherKindStartOf(found, from, t) : null")
    expect(screen).toContain('kindReason.current = { bundleId: held.from.card.bundle.id, operationId: held.from.operation.id, reason: kindReasonOf(override.reason) }')
    expect(screen).toContain("return held.act === 'start' ? startWork(held.from) : finish()")
    // the window opens over the screen whatever the network: the act queues with its reason
    expect(screen).toContain("if (held.kind === 'otherKind') return sendOtherKind(held, override)\n")
  })

  it('the Operation screen\'s window: the line, the reason tiles, the step\'s own Finish', () => {
    const html = renderToString(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-scans', 'floor-tasks', 'floor-reasons', 'reason-kit', 'ds-words']) }, createElement(OperationView, { model: { frame: signedInFrame('tile.operation'), step: { kind: 'scan' as const }, online: true, anyway: { warnings: otherKindWarnings(t), words: 'Finish · 20 good', busy: false, done: true } } })),
    )
    expect(html).toContain('data-window="open"')
    expect(html).toContain('This operation is other work than this station does: it is done here, with a reason.')
    expect(html).toContain('>Finish · 20 good<')
  })

  it('the line view: an entry refused OTHER_KIND alone opens the window over the reason step; its Enter it sends the entry again with kindReason', () => {
    type Model = { step: Record<string, unknown> }
    const base = caseOf(lineScreen, 'behalf-reason') as unknown as Model
    const open = { ...base, step: { ...base.step, kindAnyway: true, problem: { kind: 'refused', code: 'OTHER_KIND', message: '', fix: null } } }
    const html = onFloor('en', lineScreen.view as ComponentType<{ model: unknown }>, open)
    expect(html).toContain('data-window="open"')
    expect(html).toContain(CATALOGUE.en['floor-lineview']!['anyway.OTHER_KIND']!)
    expect(onFloor('ur', lineScreen.view as ComponentType<{ model: unknown }>, open)).toContain(URDU['floor-lineview']!['anyway.OTHER_KIND']!)
    expect(onFloor('en', lineScreen.view as ComponentType<{ model: unknown }>, base)).not.toContain('data-window="open"')
    const container = src('./lineview/LineView.tsx')
    expect(container).toContain('const body = { ...behalfPayload(shown.draft, shown.options.subject), ...(kindReason ? { kindReason } : {}) }')
    expect(container).toContain('if (!kindReason && otherKindAlone(done.problem)) {')
    expect(container).toContain("if (shown.kind === 'behalf' && shown.kindAnyway) void sendEntry(kindReasonOf(action.override.reason), shown.passed?.override)")
  })
})
