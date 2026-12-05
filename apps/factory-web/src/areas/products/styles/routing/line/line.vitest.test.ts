import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { fixedDepartments } from '../../../../../lib/department/model'
import { departmentWordsFor } from '../../../../../lib/department/words'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { DEPT_ROWS, MODEL_ROUTE } from '../route/fixtures'
import { deptLooksOf } from '../route/model'
import { lineRoutesAnswer, type LineRoutes } from './api'
import { answerOfLines, exceptionStartOf, lineMayOf, lineRowsOf, pickValueOf, readProblemKeyOf, showsRouteName, sourceOf } from './model'
import { LineRoutesView, type LineRoutesViewModel } from './view/LineRoutesView'

/**
 * owb-pd6 step 6.4 (S4; design plan § 5v, § 5z) — "Route of each line" on the office order's Production tab: where each line's route
 * comes from in words (From the product · Model · For this customer · Its order structure · By a rule · Only this order — owr-s4-28
 * RL-5, prototype js/prod.js:279), once the basket cards are
 * printed every route is read only, sales picks a model only with `may.pick`, the production manager's exception and its way back.
 * Written, not run (Owner rule). Made-up data only.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const en = departmentWordsFor('en')
const fixed = fixedDepartments(en)
const looks = deptLooksOf(DEPT_ROWS, 'en')
const unknown = (no: number) => en('unknown', { no })
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-route'] ?? {}
const has = (locale: (typeof LOCALES)[number], key: string) => key in words(locale) || (`${key}_one` in words(locale) && `${key}_other` in words(locale))
const say = (key: string) => words('en')[key]

const jacket = { id: 'style-demo-1', code: 'DEMO-JKT-01', name: 'Demo jacket' }
const leather = [1, 2, 3, 4, 5, 6].map((number) => ({ departmentId: `dept-${number}`, number, minutes: null }))
const molded = [7, 8, 5, 6].map((number) => ({ departmentId: `dept-${number}`, number, minutes: '5' }))

const answer = (over: Partial<LineRoutes> = {}): LineRoutes =>
  lineRoutesAnswer.parse({
    frozen: false,
    may: { pick: true, exception: true },
    lines: [
      { lineId: 'line-1', seq: 1, product: jacket, source: 'REVISION', routeName: null, steps: leather, choices: [{ routeId: MODEL_ROUTE.id, name: MODEL_ROUTE.name }], pickedRouteId: null, exception: null, version: 1 },
      { lineId: 'line-2', seq: 2, product: jacket, source: 'MODEL', routeName: MODEL_ROUTE.name, steps: MODEL_ROUTE.steps, choices: [{ routeId: MODEL_ROUTE.id, name: MODEL_ROUTE.name }], pickedRouteId: MODEL_ROUTE.id, exception: null, version: 2 },
      { lineId: 'line-3', seq: 3, product: { id: 'style-2', code: 'DEMO-KNS-01', name: 'Knee slider, molded' }, source: 'EXCEPTION', routeName: null, steps: molded, choices: [], pickedRouteId: null, exception: { reason: 'The customer sends the finished shells', by: 'Otto Demo', at: '2026-11-20T09:00:00.000Z' }, version: 3 },
      { lineId: 'line-4', seq: 4, product: null, source: 'REVISION', routeName: null, steps: [], choices: [], pickedRouteId: null, exception: null, version: null },
    ],
    ...over,
  })

describe('where a line\'s route comes from, in words', () => {
  // owr-s4-28 RL-5 (look S3.md "S2 round 7" RL-5; prototype js/prod.js:279 FROM): the pin moved from "Order structure" for both
  // STRUCTURE and RULE (neutral) and EXCEPTION in the warning tone, to the design's words and flag tones.
  it('From the product · Model · For this customer · Its order structure · By a rule · Only this order; a new source: "Its route"', () => {
    expect(['REVISION', 'MODEL', 'CUSTOMER', 'STRUCTURE', 'RULE', 'EXCEPTION', 'LATER'].map((source) => say(sourceOf(source).key))).toEqual(['From the product', 'Model', 'For this customer', 'Its order structure', 'By a rule', 'Only this order', 'Its route'])
    expect(['REVISION', 'MODEL', 'CUSTOMER', 'STRUCTURE', 'RULE', 'EXCEPTION', 'LATER'].map((source) => sourceOf(source).tone)).toEqual(['slate', 'blue', 'violet', 'orange', 'violet', 'orange', 'slate'])
    // `toString` is no source: an own key only.
    expect(sourceOf('toString').key).toBe('line.source.other')
  })

  it('the route\'s own name beside a model, a customer\'s route and an order structure, never beside the product\'s', () => {
    expect(showsRouteName({ source: 'MODEL', routeName: 'With molded sliders' })).toBe(true)
    expect(showsRouteName({ source: 'STRUCTURE', routeName: 'Brand Alpha standard' })).toBe(true)
    expect(showsRouteName({ source: 'REVISION', routeName: 'Leather garment' })).toBe(false)
    expect(showsRouteName({ source: 'MODEL', routeName: null })).toBe(false)
  })

  it('the answer keeps working on a source the server adds later (read as text)', () => {
    expect(answer({ lines: [{ ...answer().lines[0]!, source: 'SOMETHING_NEW' }] }).lines[0]!.source).toBe('SOMETHING_NEW')
  })
})

describe('who may do what on a line', () => {
  it('before the print: sales picks a model where there is one; the production manager makes an exception, or takes one back', () => {
    const [first, second, third, fourth] = answer().lines
    expect(lineMayOf(answer(), first!)).toEqual({ pick: true, exception: true, back: false })
    expect(lineMayOf(answer(), second!)).toEqual({ pick: true, exception: true, back: false })
    expect(lineMayOf(answer(), third!)).toEqual({ pick: false, exception: false, back: true })
    expect(lineMayOf(answer(), fourth!)).toEqual({ pick: false, exception: false, back: false })
  })

  it('the pick is hidden without may.pick (the production manager alone), and without a model route to pick', () => {
    const managerOnly = answer({ may: { pick: false, exception: true } })
    expect(managerOnly.lines.map((line) => lineMayOf(managerOnly, line).pick)).toEqual([false, false, false, false])
    expect(lineMayOf(answer(), { ...answer().lines[0]!, choices: [] }).pick).toBe(false)
    const salesOnly = answer({ may: { pick: true, exception: false } })
    expect(salesOnly.lines.map((line) => lineMayOf(salesOnly, line))).toEqual([
      { pick: true, exception: false, back: false },
      { pick: true, exception: false, back: false },
      { pick: false, exception: false, back: false },
      { pick: false, exception: false, back: false },
    ])
  })

  it('frozen (the basket cards are printed): every line read only, "The pages and the cards are printed"', () => {
    const frozen = answer({ frozen: true })
    for (const line of frozen.lines) expect(lineMayOf(frozen, line)).toEqual({ pick: false, exception: false, back: false })
    expect(say(answerOfLines(frozen).key)).toContain('The pages and the cards are printed')
    expect(answerOfLines(answer()).key).toBe('line.answer.open')
  })

  it('owr-s4-ec (BLOCKS E23): frozen, and the person prints and starts the work (may.anyway): the changes they hold stay, each asks "Do it anyway…"', () => {
    const anyway = answer({ frozen: true, may: { pick: true, exception: true, anyway: true } })
    expect(anyway.lines.map((line) => lineMayOf(anyway, line))).toEqual(answer().lines.map((line) => lineMayOf(answer(), line)))
    expect(answerOfLines(anyway).key).toBe('line.answer.frozenAnyway')
    expect(say(answerOfLines(anyway).key)).toContain('print the changed papers again (Print again)')
    for (const locale of LOCALES) for (const key of ['line.answer.frozenAnyway', 'line.anyway.ask', 'line.anyway.go']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
  })

  it('the pick shows the picked model, or the normal route; an exception starts from the route the line has now', () => {
    expect(answer().lines.map(pickValueOf)).toEqual(['', MODEL_ROUTE.id, '', ''])
    expect(pickValueOf({ pickedRouteId: 'gone', choices: [] })).toBe('')
    expect(exceptionStartOf(answer().lines[2]!)).toEqual(molded.map((step) => ({ departmentId: step.departmentId, minutes: '5' })))
  })
})

describe('the rows', () => {
  it('each line: its title, its steps as departments, where it comes from, the exception with its reason', () => {
    const rows = lineRowsOf(answer(), looks, fixed, unknown)
    expect(rows.map((row) => row.route.map((dept) => dept.shortName).join(' → '))).toEqual([
      'Pattern → Cutting → Patch & print → Stitching → Quality → Packing',
      'Pattern → Cutting → Molding → Stitching → Packing',
      'Design → Molding → Quality → Packing',
      '',
    ])
    expect(rows[1]).toMatchObject({ routeName: 'With molded sliders', source: { key: 'line.source.MODEL' } })
    expect(rows[2]!.exception).toEqual({ reason: 'The customer sends the finished shells', by: 'Otto Demo', at: '2026-11-20T09:00:00.000Z' })
    expect(rows[3]!.title).toEqual({ key: 'line.titleNoProduct', params: { seq: 4 } })
  })

  // owr-a-f15b (F15 W10; P prod.js:284 `lineLabel(it, i)`): the order page gives each line's name — the title says it ("Race suit 1"); a line
  // it does not name, and a page that gives none, keep "1 · DEMO-JKT-01 Demo jacket" / "4 · No product yet"
  it('the order page\'s line names: given for a line, its title; none given, the title as before', () => {
    const labels = new Map([['line-1', 'Jacket 1'], ['line-3', 'Race suit 3']])
    const rows = lineRowsOf(answer(), looks, fixed, unknown, labels)
    expect(rows.map((row) => row.title)).toEqual([
      { key: 'line.label', params: { label: 'Jacket 1' } },
      { key: 'line.title', params: { seq: 2, product: 'DEMO-JKT-01 Demo jacket' } },
      { key: 'line.label', params: { label: 'Race suit 3' } },
      { key: 'line.titleNoProduct', params: { seq: 4 } },
    ])
    expect(lineRowsOf(answer(), looks, fixed, unknown).map((row) => row.title.key)).toEqual(['line.title', 'line.title', 'line.title', 'line.titleNoProduct'])
    for (const locale of LOCALES) expect(CATALOGUE[locale]['products-route']?.['line.label'], locale).toBe('{label}')
    const html = render(createElement(LineRoutesView, { model: { state: 'ready', problem: null, answer: answerOfLines(answer()), rows, busyLine: null, exceptionHeld: null, actProblem: null }, actions: { onPick: () => undefined, onException: () => undefined, onBack: () => undefined, onRetry: () => undefined } }))
    const text = textOf(html)
    for (const part of ['Jacket 1', 'Race suit 3', '2 · DEMO-JKT-01 Demo jacket']) expect(text, part).toContain(part)
    expect(text).not.toContain('1 · DEMO-JKT-01 Demo jacket')
    expect(html).toContain('aria-label="The model of Jacket 1"')
  })

  it('a department no list names is "Department n", never a crash', () => {
    const odd = answer({ lines: [{ ...answer().lines[0]!, steps: [{ departmentId: 'gone', number: 40, minutes: null }] }] })
    expect(lineRowsOf(odd, looks, fixed, unknown)[0]!.route[0]!.shortName).toBe('Department 40')
  })

  it('a failed read in the section kit\'s words (orders problem.read.*)', () => {
    expect(readProblemKeyOf({ kind: 'forbidden' })).toBe('problem.read.forbidden')
    expect(readProblemKeyOf({ kind: 'step_up' })).toBe('problem.read.forbidden')
    expect(readProblemKeyOf({ kind: 'conflict' })).toBe('problem.read.internal')
    for (const locale of LOCALES) for (const kind of ['signed_out', 'forbidden', 'not_found', 'unavailable', 'rate_limited', 'internal']) expect(CATALOGUE[locale]['orders']?.[`problem.read.${kind}`], `${locale} ${kind}`).toBeTruthy()
  })
})

describe('the section draws its model', () => {
  const model = (from: LineRoutes, over: Partial<LineRoutesViewModel> = {}): LineRoutesViewModel => ({
    state: 'ready',
    problem: null,
    answer: answerOfLines(from),
    rows: lineRowsOf(from, looks, fixed, unknown),
    busyLine: null,
    exceptionHeld: null,
    actProblem: null,
    ...over,
  })
  const actions = { onPick: () => undefined, onException: () => undefined, onBack: () => undefined, onRetry: () => undefined }

  // owb-pd-lm10 (LOOK MATCH, prototype lineRoutesSec): the steps as words "A → B → …", the model as chips "Normal | <model>".
  it('before the print: the source words, the steps as words, the model chips, "Another route for this order…", "Back to the normal route"', () => {
    const html = render(createElement(LineRoutesView, { model: model(answer()), actions }))
    const text = textOf(html)
    // owr-s4-28 RL-5 (prototype js/prod.js:284 `· why: ${r.why}`): the pin moved from "Why: …" to the design's small "why: …".
    for (const part of ['Route of each line', 'From the product', 'Model', 'Only this order', ' · why: The customer sends the finished shells', 'Another route for this order…', 'Back to the normal route', 'Normal', ' → ']) expect(text, part).toContain(part)
    expect(text).not.toContain('Why: ')
    expect(html.match(/class="fw-lr-steps"/g)?.length).toBe(4)
    expect(html.match(/class="fw-lr-pick" role="group"/g)?.length).toBe(2)
    expect(html).not.toContain('fw-dept-bar')
  })

  it('without may.pick no select is drawn', () => {
    const html = render(createElement(LineRoutesView, { model: model(answer({ may: { pick: false, exception: true } })), actions }))
    expect(html).not.toContain('<select')
    expect(textOf(html)).toContain('Another route for this order…')
  })

  it('frozen: read only — no select, no button, the words say why', () => {
    const html = render(createElement(LineRoutesView, { model: model(answer({ frozen: true })), actions }))
    expect(html).not.toContain('<select')
    expect(textOf(html)).not.toContain('Another route for this order…')
    expect(textOf(html)).not.toContain('Back to the normal route')
    expect(textOf(html)).toContain('The pages and the cards are printed')
  })

  it('in both languages with no key left on screen', () => {
    for (const locale of LOCALES) expect(textOf(render(createElement(LineRoutesView, { model: model(answer()), actions }), locale))).not.toMatch(/\b(line|held|builder)\.[a-zA-Z]/)
  })
})

describe('the slot', () => {
  const part = readFileSync(join(HERE, '../../../_shared/parts/RouteOfEachLinePart.tsx'), 'utf8')

  it('keeps the base\'s export name, props and header (the order\'s Production tab mounts it)', () => {
    expect(part).toContain('SLOT — owner: S4 (owb-pd6)')
    expect(part).toContain('export function RouteOfEachLinePart(')
    expect(part).toContain('export interface RouteOfEachLinePartProps {')
    expect(part).toContain('readonly companyId: string')
    expect(part).toContain('readonly orderId: string')
  })

  it('draws nothing outside the office (the design index, a test\'s render of the tab), as before it was filled', () => {
    expect(part).toContain('if (!api) return null')
  })

  it('office only: no portal file reads it', () => {
    expect(part).not.toMatch(/portal\//)
  })
})

// owb-pd-lm12 (LOOK MATCH, prototype lineRoutesSec: itemPic(it, 28) and the flag "Changed on the floor"; server owb-pd-lm11s).
describe('the line\'s picture and "Changed on the floor"', () => {
  const withExtras = () =>
    lineRoutesAnswer.parse({
      frozen: true,
      may: { pick: false, exception: false },
      lines: [
        { lineId: 'line-1', seq: 1, product: jacket, source: 'REVISION', steps: leather, picture: { fileId: 'file-1', url: 'https://files.example.com/small/file-1.webp?sig=demo' }, floorChanged: true, floorChange: { baskets: [{ name: 'B-0405', steps: ['Pattern', 'Cutting', 'Stitching'] }], why: 'REDO', by: 'Tilde Team-leader', byHidden: false } },
        { lineId: 'line-2', seq: 2, product: jacket, source: 'REVISION', steps: leather, picture: null, floorChanged: false },
        // an answer from before owb-pd-lm11s: no picture, no flag
        { lineId: 'line-3', seq: 3, product: jacket, source: 'REVISION', steps: leather },
      ],
    })
  const model = (from: LineRoutes): LineRoutesViewModel => ({ state: 'ready', problem: null, answer: answerOfLines(from), rows: lineRowsOf(from, looks, fixed, unknown), busyLine: null, exceptionHeld: null, actProblem: null })
  const actions = { onPick: () => undefined, onException: () => undefined, onBack: () => undefined, onRetry: () => undefined }
  it('read with this web\'s zod (an older answer without them still reads); the row carries the small address and the flag', () => {
    const rows = lineRowsOf(withExtras(), looks, fixed, unknown)
    expect(rows.map((row) => row.picture)).toEqual(['https://files.example.com/small/file-1.webp?sig=demo', null, null])
    expect(rows.map((row) => row.floorChanged)).toEqual([true, false, false])
    // owr-s5-f2 (FLOOR finish audit row 6): the change itself, its steps joined as P's stepsWord
    expect(rows.map((row) => row.floorChange)).toEqual([{ baskets: [{ name: 'B-0405', steps: 'Pattern → Cutting → Stitching' }], why: 'REDO', by: 'Tilde Team-leader' }, null, null])
  })
  it('owr-s5-f2 — drawn under the route: "Changed on the floor: B-0405 ‹steps› · why: work again · ‹who›" (P fsteps.js:197)', () => {
    const html = render(createElement(LineRoutesView, { model: model(withExtras()), actions }))
    expect(html).toContain('Changed on the floor: B-0405 Pattern → Cutting → Stitching · why: work again')
    expect(html).toContain('<bdi>Tilde Team-leader</bdi>')
  })
  it('drawn: the picture (or a quiet tile) first in each row; the orange flag only on the line the floor changed', () => {
    const html = render(createElement(LineRoutesView, { model: model(withExtras()), actions }))
    expect(html).toContain('src="https://files.example.com/small/file-1.webp?sig=demo"')
    expect(html.match(/class="fw-lr-pic"/g)?.length).toBe(3)
    // owr-s5-f2 (pin moved; FLOOR finish audit row 6): the flag once, and the floor's change line under the route of that line
    expect(textOf(html).match(/Changed on the floor(?!:)/g)?.length).toBe(1)
    expect(textOf(html).match(/Changed on the floor:/g)?.length).toBe(1)
    expect(textOf(html)).toContain('It shows here.')
  })
})

describe('words and looks', () => {
  it('every key the section names exists in both languages', () => {
    const sources = ['model.ts', 'view/LineRoutesView.tsx', '../../../_shared/parts/RouteOfEachLinePart.tsx'].map((file) => readFileSync(join(HERE, file), 'utf8')).join('\n')
    const keys = [...sources.matchAll(/['"`]((?:line|held|builder)\.[A-Za-z_.]+[A-Za-z_])['"`]/g)].map((match) => match[1]!)
    const named = [...new Set([...keys, ...['REVISION', 'MODEL', 'CUSTOMER', 'STRUCTURE', 'RULE', 'EXCEPTION', 'other'].map((source) => `line.source.${source}`)])]
    expect(named.length).toBeGreaterThan(15)
    for (const locale of LOCALES) expect(named.filter((key) => !has(locale, key)), locale).toEqual([])
  })

  it('layout only, DS tokens only, nothing scrolls sideways', () => {
    const css = readFileSync(join(HERE, 'line.css'), 'utf8')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
    expect(css).not.toContain('@media')
  })
})

// owr-s4-28 (look S3.md "S2 round 7 — S3's parts (M-3, S2-14)", rows RL-1 … RL-5; shots look/S3/owr/S2-14*-real-s2r7*): the row, the
// name, the steps, the picture tile and the source flags exactly as the design. Pins name DS tokens only (no raw colour).
describe('owr-s4-28 — "Route of each line" as the design (RL-1 … RL-5)', () => {
  const css = readFileSync(join(HERE, 'line.css'), 'utf8')
  /** The declarations of the rule whose line starts with `selector {` (one block; the file's own rules, no comment inside a block). */
  const declsOf = (selector: string): Record<string, string> => {
    const rows = css.split('\n')
    const start = rows.findIndex((row) => row.startsWith(`${selector} {`))
    expect(start, selector).toBeGreaterThanOrEqual(0)
    const rest = rows.slice(start).join('\n')
    const block = rest.slice(rest.indexOf('{') + 1, rest.indexOf('}'))
    return Object.fromEntries(
      block
        .split(';')
        .map((decl) => decl.trim())
        .filter(Boolean)
        .map((decl) => [decl.slice(0, decl.indexOf(':')).trim(), decl.slice(decl.indexOf(':') + 1).trim()]),
    )
  }
  const sources = ['REVISION', 'MODEL', 'CUSTOMER', 'STRUCTURE', 'RULE', 'EXCEPTION'] as const
  const allSources = (): LineRoutes =>
    lineRoutesAnswer.parse({
      frozen: false,
      may: { pick: false, exception: false },
      lines: sources.map((source, at) => ({
        lineId: `line-${at + 1}`,
        seq: at + 1,
        product: jacket,
        source,
        routeName: source === 'REVISION' || source === 'EXCEPTION' ? null : `Route ${at + 1}`,
        steps: leather,
        exception: source === 'EXCEPTION' ? { reason: 'The customer sends the finished shells', by: null, at: '2026-11-20T09:00:00.000Z' } : null,
        floorChanged: source === 'REVISION',
      })),
    })
  const drawn = (locale?: (typeof LOCALES)[number]) =>
    render(
      createElement(LineRoutesView, {
        model: { state: 'ready', problem: null, answer: answerOfLines(allSources()), rows: lineRowsOf(allSources(), looks, fixed, unknown), busyLine: null, exceptionHeld: null, actProblem: null },
        actions: { onPick: () => undefined, onException: () => undefined, onBack: () => undefined, onRetry: () => undefined },
      }),
      locale,
    )

  it('RL-1: the row in the raised fill (prototype css/v2.css:884 `.reqrow`), corner 10, padding 8 10, 10 between its parts, 8 between rows', () => {
    expect(declsOf('.fw-lr-row')).toMatchObject({
      background: 'var(--nds-surface-raised)',
      'border-radius': 'var(--nds-radius-xl)',
      padding: 'var(--nds-space-8) var(--nds-space-10)',
      gap: 'var(--nds-space-10)',
      border: '1px solid var(--nds-border-subtle)',
      'flex-wrap': 'wrap',
    })
    expect(css).not.toContain('var(--nds-surface-sunken)')
    expect(declsOf('.fw-lr-list')).toMatchObject({ gap: 'var(--nds-space-8)' })
    // the `<b>` and the block `<small>` touch at the design's line height (base.css:58): the row 54 high as the design's
    expect(declsOf('.fw-lr-main')).toMatchObject({ gap: '0', 'line-height': '1.45' })
  })

  it('RL-1: the source chip and "Changed on the floor" are the design\'s flag (css/v2.css:78 `.flag`): a pill with a line, 11.5 px / 700', () => {
    expect(declsOf('.fw-lr-row .nds-tag.fw-lr-flag')).toEqual({
      padding: '1px var(--nds-space-8)',
      border: '1px solid var(--fw-lr-flag-rule)',
      background: 'var(--fw-lr-flag-bg)',
      color: 'var(--fw-lr-flag-fg)',
      'font-size': 'var(--nds-font-size-xs-plus)',
      'font-weight': 'var(--nds-font-weight-bold)',
      'line-height': '1.45',
    })
    for (const tone of ['slate', 'blue', 'violet', 'orange'])
      expect(declsOf(`.fw-lr-flag.is-${tone}`), tone).toEqual({
        '--fw-lr-flag-bg': `var(--nds-grid-tone-${tone}-bg)`,
        '--fw-lr-flag-fg': `var(--nds-grid-tone-${tone}-fg)`,
        '--fw-lr-flag-rule': `var(--nds-grid-tone-${tone}-rule)`,
      })
    const html = drawn()
    expect(html).toContain('<span class="nds-tag neutral fw-lr-flag is-slate">From the product</span>')
    expect(html).toContain('<span class="nds-tag neutral fw-lr-flag is-orange">Changed on the floor</span>')
    expect(html).not.toContain('nds-tag warning')
    expect(html).not.toContain('nds-tag info')
  })

  it('RL-2: the line\'s name (and its route\'s name) in the first text colour (prototype js/prod.js:284 `<b>`, v2.css:884 `.reqrow`)', () => {
    expect(declsOf('.fw-lr-name')).toMatchObject({ color: 'var(--nds-text)' })
    expect(declsOf('.fw-lr-name').color).not.toBe('var(--nds-text-strong)')
    // " · its route's name" has no colour of its own: the design writes it in the row's words
    expect(css).not.toMatch(/\.fw-lr-route\b/)
  })

  it('RL-3: the steps 11.5 px / 500 in the second text colour (prototype css/v2.css:926 `.payrow small`)', () => {
    expect(declsOf('.fw-lr-steps')).toMatchObject({ 'font-size': 'var(--nds-font-size-xs-plus)', 'font-weight': 'var(--nds-font-weight-medium)', color: 'var(--nds-text-2)' })
  })

  it('RL-4: the picture tile 28, corner 8, no fill of its own, its subtle line (prototype css/v2.css:60 `.pic`, itemPic 28)', () => {
    expect(declsOf('.fw-lr-pic')).toMatchObject({ width: '1.75rem', height: '1.75rem', 'border-radius': 'var(--nds-radius-lg)', background: 'none', border: '1px solid var(--nds-border-subtle)' })
    expect(declsOf('.fw-lr-pic').background).not.toBe('var(--nds-surface)')
  })

  it('RL-5: each source in its own words and the design\'s tone — "Its order structure" orange, "By a rule" violet, "Only this order" orange', () => {
    const html = drawn()
    for (const [tone, label] of [
      ['slate', 'From the product'],
      ['blue', 'Model'],
      ['violet', 'For this customer'],
      ['orange', 'Its order structure'],
      ['violet', 'By a rule'],
      ['orange', 'Only this order'],
    ] as const)
      expect(html, label).toContain(`<span class="nds-tag neutral fw-lr-flag is-${tone}">${label}</span>`)
    expect(textOf(html)).not.toContain('Order structure')
    expect(textOf(html)).toContain(' · why: The customer sends the finished shells')
    for (const locale of LOCALES) expect(textOf(drawn(locale)), locale).not.toMatch(/\b(line|held|builder)\.[a-zA-Z]/)
  })

  it('RL-5: the words in en AND it — the sources, " · why: …" and the info as the design (prototype js/prod.js:279-280, :284)', () => {
    const it_ = (key: string) => words('it')[key]
    expect(['REVISION', 'MODEL', 'CUSTOMER', 'STRUCTURE', 'RULE', 'EXCEPTION'].map((source) => say(`line.source.${source}`))).toEqual(['From the product', 'Model', 'For this customer', 'Its order structure', 'By a rule', 'Only this order'])
    expect(['REVISION', 'MODEL', 'CUSTOMER', 'STRUCTURE', 'RULE', 'EXCEPTION'].map((source) => it_(`line.source.${source}`))).toEqual(['Dal prodotto', 'Modello', 'Per questo cliente', "La sua struttura d'ordine", 'Da una regola', 'Solo questo ordine'])
    expect(say('line.why')).toBe('why: {reason}')
    expect(it_('line.why')).toBe('perché: {reason}')
    expect(say('line.info')).toBe('Which departments each line goes through, and where that route comes from: the product, a model, the customer, or only this order.')
    expect(it_('line.info')).toBe('Quali reparti attraversa ogni riga e da dove viene il percorso: il prodotto, un modello, il cliente o solo questo ordine.')
  })
})
