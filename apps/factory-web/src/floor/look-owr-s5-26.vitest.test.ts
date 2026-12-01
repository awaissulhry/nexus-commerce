import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { keptDeptOf, myRecordOf, recordDeptOf, sentStepsOf } from './me/record'
import { sentEntryOf } from './me/sent-log'
import { MeView, type MeModel } from './me/view/MeView'
import { onlineFirst } from './queue/online-first'

/**
 * owr-s5-26 — the floor's look round 7 leftovers (look/S5.md rows named per block; look7-A's findings). Written, run at the end (Owner
 * rule "checks only at the end"). Made-up codes only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A rule's body as written in a sheet (the text between `selector {` and its `}`). */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at + selector.length + 2, css.indexOf('}', at))
}

describe('step 1 — the chat\'s Find box typed in: a white pill with a blue edge, no ring, no glow (S5-3b (3); P v2.css:691 `.cd-q:focus-within`)', () => {
  const css = src('./chat/chat.css')

  it('the focused box: the blue edge on white, and the DS field\'s outline + glow taken off', () => {
    const rule = ruleOf(css, '.fw-fchat .nds-field.fw-fchat-q:focus-within')
    expect(rule).toContain('border-color: var(--nds-primary);')
    expect(rule).toContain('background: var(--nds-surface);')
    expect(rule).toContain('outline: none;')
    expect(rule).toContain('box-shadow: none;')
    // Never a ring of its own (P `.cd-q input{outline:0}`): the input inside draws none either.
    expect(rule).not.toMatch(/outline: \d/)
    expect(ruleOf(css, '.fw-fchat .nds-field.fw-fchat-q > input:focus-visible')).toContain('outline: none;')
  })

  it('the rule is one class above the DS field\'s own focus (it wins whatever the load order)', () => {
    const ds = src('../../../../packages/ui/src/styles/primitives.css')
    // The DS draws its ring on `.nds-field:focus-within` (0,2,0); the chat's rule is (0,4,0).
    expect(ruleOf(ds, '.nds-field:focus-within')).toContain('box-shadow: var(--nds-focus-ring);')
    expect(css).toContain('.fw-fchat .nds-field.fw-fchat-q:focus-within {')
  })

  it('BASE\'s floor ring still leaves the chat\'s own boxes out', () => {
    expect(src('../shell/base.css')).toContain(":root[data-density='floor'] :is(.nds-field:focus-within, .nds-textarea:focus):not(.fw-fchat *) {")
  })
})

describe('step 2 — My record: a sent step move and a sent Done say "Basket B-0001J2" and from → to, as the prototype (F6 (3); P/core.js:577, :584, P/floor.js:88)', () => {
  const CODE = 'BN-EX-0001J2-2'
  const at = new Date(Date.parse('2026-12-01T09:00:00.000Z'))
  const CUT = { no: 2, shortName: 'Cutting' }
  const STITCH = { no: 4, shortName: 'Stitching' }
  const MOVE = { bundleIds: ['b-1'], toOperationId: 'op-4', kind: 'FORWARD' }
  const model = (record: MeModel['record']): MeModel => ({ name: 'Omar Example', role: 'WORKER', profile: null, state: 'ready', departments: [], department: null, languageName: 'English', settings: { large: false, sound: true }, record, locale: 'en', jobs: [] })
  const draw = (m: MeModel) => renderToString(createElement(FloorWordsProvider, { locale: 'en' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2', 'floor-basket']) }, createElement(MeView, { model: m, onAction: () => undefined }))))
  const recordOf = (html: string) => html.slice(html.indexOf('id="fw-me-record"'))
  /** The words in their order in the line (each found after the one before). */
  const inOrder = (line: string, words: readonly string[]) => words.reduce<number[]>((found, word) => [...found, line.indexOf(word, (found[found.length - 1] ?? -1) + 1)], []).every((index) => index >= 0)

  it('the note\'s department: its number and its ONE short name; Ready to ship as READY; none: null', () => {
    expect(recordDeptOf(CUT)).toEqual({ no: 2, name: 'Cutting' })
    expect(recordDeptOf(null, true)).toBe('READY')
    expect(recordDeptOf(STITCH, true)).toBe('READY')
    expect(recordDeptOf(null)).toBeNull()
    expect(recordDeptOf({ no: 3, shortName: '  ' })).toBeNull()
    // what the device keeps is read back by its shape (its storage may hold anything)
    expect(keptDeptOf({ no: 2, name: 'Cutting' })).toEqual({ no: 2, name: 'Cutting' })
    expect(keptDeptOf('READY')).toBe('READY')
    for (const junk of [null, undefined, 'Cutting', 7, { no: '2', name: 'Cutting' }, { no: 2.5, name: 'Cutting' }, { no: 2, name: '' }, { no: 2 }]) expect(keptDeptOf(junk)).toBeNull()
  })

  it('the device keeps the departments only when the screen gave them (an entry with none keeps its old shape)', () => {
    expect(sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE, fromDept: recordDeptOf(CUT), toDept: recordDeptOf(STITCH) })).toEqual({ id: 'e-1', kind: 'production.baskets.move', code: CODE, step: null, fromDept: { no: 2, name: 'Cutting' }, toDept: { no: 4, name: 'Stitching' }, occurredAt: at.toISOString(), workerId: 'w-1' })
    expect(sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE })).toEqual({ id: 'e-1', kind: 'production.baskets.move', code: CODE, step: null, occurredAt: at.toISOString(), workerId: 'w-1' })
    expect(sentEntryOf('production.scan.report', { code: CODE }, 'e-2', 'w-1', at, { fromDept: recordDeptOf(STITCH), toDept: 'READY' })).toMatchObject({ code: CODE, fromDept: { no: 4, name: 'Stitching' }, toDept: 'READY' })
  })

  it('the row: "Basket" with the code and from → to for a sent move and a sent Done; only those two kinds; a queued one stays as before', () => {
    const moved = myRecordOf([], 'w-1', [sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE, fromDept: recordDeptOf(CUT), toDept: recordDeptOf(STITCH) })])[0]
    expect(moved).toMatchObject({ what: 'basket', code: CODE, from: null, to: null, fromDept: { no: 2, name: 'Cutting' }, toDept: { no: 4, name: 'Stitching' }, ticks: 'office' })
    const done = myRecordOf([], 'w-1', [sentEntryOf('production.scan.report', { code: CODE, good: 1 }, 'e-2', 'w-1', at, { fromDept: recordDeptOf(STITCH), toDept: 'READY' })])[0]
    expect(done).toMatchObject({ what: 'basket', code: CODE, to: null, fromDept: { no: 4, name: 'Stitching' }, toDept: 'READY' })
    // no departments noted (an older entry): as before — a move "Moved", a Done "Done"
    expect(myRecordOf([], 'w-1', [sentEntryOf('production.baskets.move', MOVE, 'e-3', 'w-1', at, { code: CODE })])[0]).toMatchObject({ what: 'moved', fromDept: null, toDept: null })
    expect(myRecordOf([], 'w-1', [sentEntryOf('production.scan.report', { code: CODE }, 'e-4', 'w-1', at)])[0]).toMatchObject({ what: 'basket', to: 'done', fromDept: null, toDept: null })
    // another kind never takes them; a junk department is no department
    expect(sentStepsOf({ kind: 'production.scan.pause', toDept: { no: 4, name: 'Stitching' } })).toBeNull()
    expect(sentStepsOf({ kind: 'production.baskets.move', toDept: { no: 'x' } })).toBeNull()
    expect(sentStepsOf({ kind: 'production.baskets.move', fromDept: 'junk', toDept: 'READY' })).toEqual({ what: 'basket', from: null, to: null, fromDept: null, toDept: 'READY' })
    // a move kept in the queue: its payload holds ids only — "Moved", no departments (nothing is read from the server)
    const queued = { clientEventId: 'q-1', kind: 'production.baskets.move' as const, payload: MOVE, occurredAt: at.toISOString(), workerId: 'w-1', state: 'waiting' as const, refusal: null }
    expect(myRecordOf([queued], 'w-1')[0]).toMatchObject({ what: 'moved', code: null, fromDept: null, toDept: null, ticks: 'phone' })
  })

  it('Me draws a move: the basket\'s picture part · "Basket" · "B-0001J2" · Cutting → Stitching · "At the office" — never "Moved", never the card code', () => {
    const line = recordOf(draw(model(myRecordOf([], 'w-1', [sentEntryOf('production.baskets.move', MOVE, 'e-1', 'w-1', at, { code: CODE, fromDept: recordDeptOf(CUT), toDept: recordDeptOf(STITCH) })]))))
    expect(line).toContain('class="fw-me-logpic"')
    expect(line).not.toContain('class="fw-me-logic"')
    expect(line).toContain('<bdi class="fw-me-logcode">B-0001J2</bdi>')
    expect(line).not.toContain('Moved')
    expect(line).not.toContain(CODE)
    expect(line).toContain('<span class="fw-me-logfrom"><bdi>Cutting</bdi></span>')
    expect(inOrder(line, ['Basket', 'B-0001J2', 'fw-me-logfrom', 'Cutting', 'lucide-arrow-right', 'Stitching', 'At the office'])).toBe(true)
  })

  it('Me draws a Done to the last step: Stitching → "Ready to ship" (floor-basket state.READY), never "Done"', () => {
    const line = recordOf(draw(model(myRecordOf([], 'w-1', [sentEntryOf('production.scan.report', { code: CODE, good: 1 }, 'e-2', 'w-1', at, { fromDept: recordDeptOf(STITCH), toDept: 'READY' })]))))
    expect(inOrder(line, ['Basket', 'B-0001J2', 'Stitching', 'lucide-arrow-right', 'Ready to ship'])).toBe(true)
    expect(line).not.toContain('>Done<')
  })

  it('the note rides the online-first path to remember only (the body the office gets is the same); the three screens give it', async () => {
    const kept: unknown[] = []
    const queue = { enqueue: async () => { throw new Error('not queued') }, remember: (...args: unknown[]) => void kept.push(args) }
    const note = { code: CODE, fromDept: recordDeptOf(CUT), toDept: recordDeptOf(STITCH) }
    await onlineFirst(queue as never, { online: true, kind: 'production.baskets.move', payload: MOVE, attempt: async () => ({ ok: true as const }), note })
    expect((kept[0] as unknown[])[1]).toEqual(MOVE)
    expect((kept[0] as unknown[])[3]).toEqual(note)
    const api = src('./basket/api.ts')
    expect(api).toContain('export function reportDone(api: ApiClient, queue: KeepsActions, online: boolean, body: { readonly code: string; readonly workOrderOperationId: string; readonly good: number }, note?: SentNote) {')
    expect(api).toContain('export function moveBaskets(api: ApiClient, queue: KeepsActions, online: boolean, body: MoveBody, note?: SentNote) {')
    expect(api.match(/\.\.\.\(note \? \{ note \} : \{\}\),/g)).toHaveLength(2)
    expect(api).toContain("body: { ...body, clientScanId }")
    expect(api).toContain("body: { ...body, clientEventId }")
    const steps = src('./basket/steps/StepsWindow.tsx')
    expect(steps).toContain('const note = { code: one.basket.code, fromDept: recordDeptOf(from?.dept ?? null), toDept: recordDeptOf(row.dept, row.key === READY_KEY) }')
    expect(steps).toMatch(/moveBaskets\(api, queue, online, \{ bundleIds: \[one\.basket\.id\][^\n]*\}, note\)/)
    const page = src('./basket/page/BasketPage.tsx')
    expect(page).toContain('{ fromDept: recordDeptOf(fromDept), toDept: recordDeptOf(nextDept, nextDept === null) })')
    expect(page).toContain('{ code: view.basket.code, fromDept: recordDeptOf(bar.now?.dept ?? null), toDept: recordDeptOf(to) })')
  })
})
