import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../../../lib/i18n/messages'
import type { TakeBackAct, TakeBacks } from '../../draft/look-api'
import { ORDER_FLOW_NS } from '../flow-words'
import { undoRefusalSaid } from '../../../../../lib/undo/model'
import { ApiError } from '../../../../../lib/api/errors'
import { actsSaid, confirmLeaves, leavesOf, needsWindow, refusalText } from './model'

const door = { offered: true, held: null, stands: [], asksReason: false }
const act = (kind: TakeBackAct['kind'], over: Partial<TakeBackAct> = {}): TakeBackAct => ({ kind, at: '2026-12-01T10:00:00.000Z', by: 'Seed Sales', from: null, to: null, told: false, print: null, door, ...over }) as TakeBackAct
const read = (acts: TakeBackAct[], confirm: Partial<TakeBacks['confirm']> = {}): TakeBacks => ({ orderId: 'o', number: 'SEED-SO-1', version: 3, acts, confirm: { paperSent: [], depositAsked: false, teamsStay: false, draftWorkOrders: [], ...confirm }, asksEnded: 0 })
const f = createTranslator('en', CATALOGUE.en[ORDER_FLOW_NS] ?? {})

describe('"Take back…" of an order', () => {
  it('"Open the order again": one press while nothing was asked; what ended with it is counted and said first', () => {
    expect(needsWindow(act('CLOSE'), leavesOf(act('CLOSE'), read([act('CLOSE')]), f))).toBe(false)
    const leaves = leavesOf(act('CLOSE'), { ...read([act('CLOSE')]), asksEnded: 2 }, f)
    expect(leaves).toEqual(['2 questions ended with the order and stay ended. Ask again what you still need.'])
    expect(needsWindow(act('CLOSE'), leaves)).toBe(true)
  })
  it('says each act in words, in both languages', () => {
    for (const locale of LOCALES) {
      const words = createTranslator(locale, CATALOGUE[locale][ORDER_FLOW_NS] ?? {})
      const said = actsSaid(read([act('PROMISE', { from: '2026-12-23', to: '2026-12-18', told: true }), act('PRIORITY', { from: 'NORMAL', to: 'HIGH' }), act('PRINT'), act('CONFIRM'), act('CANCEL'), act('CLOSE')]), words, locale)
      for (const row of said) expect(`${row.title} ${row.line}`, locale).not.toMatch(/tb\.|[{}]|undefined|Invalid/)
      expect(said.map((row) => row.held)).toEqual([null, null, null, null, null, null])
    }
  })
  it('an order that started in parts: the row says which part goes back; the whole order says nothing more', () => {
    const title = (of: string[]) => actsSaid(read([act('PRINT', { print: { id: 'p-1', of } })]), f, 'en')[0]!.title
    expect([title(['Race suit · Red']), title([])]).toEqual(['Print and start: only Race suit · Red', 'Print and start'])
  })
  it('names what stands in the way, with the record to open; without the right it says so', () => {
    const words = { en: 'B-0405 was scanned', it: 'B-0405 è stato letto' }
    const standing = act('PRINT', { door: { ...door, held: words, stands: [{ type: 'Basket', id: 'b-1', label: 'B-0405', words }] } } as unknown as Partial<TakeBackAct>)
    const [said] = actsSaid(read([standing]), f, 'en')
    expect(said?.held).toContain('B-0405 was scanned')
    expect(said?.record).toEqual({ type: 'Basket', id: 'b-1', label: 'B-0405' })
    expect(actsSaid(read([act('PRINT', { door: { ...door, offered: false } })]), f, 'en')[0]?.held).toBe('your role may not')
  })
  it('asks a second step only for a reason, or for what a confirm leaves behind', () => {
    const quiet = read([act('CONFIRM')])
    expect(needsWindow(quiet.acts[0]!, confirmLeaves(quiet, f))).toBe(false)
    const sent = read([act('CONFIRM')], { paperSent: ['seed@example.test'], depositAsked: true })
    expect(confirmLeaves(sent, f)).toHaveLength(2)
    expect(needsWindow(sent.acts[0]!, confirmLeaves(sent, f))).toBe(true)
    expect(needsWindow(act('PROMISE', { told: true, door: { ...door, asksReason: true } }), [])).toBe(true)
  })
  it('a cancel says what stays closed before it goes back; a close is one press', () => {
    const ended = read([act('CANCEL'), act('CLOSE')], { teamsStay: true })
    expect(leavesOf(ended.acts[0]!, ended, f)).toHaveLength(2)
    expect(needsWindow(ended.acts[0]!, leavesOf(ended.acts[0]!, ended, f))).toBe(true)
    expect(needsWindow(ended.acts[1]!, leavesOf(ended.acts[1]!, ended, f))).toBe(false)
  })
  it('a refused take-back says why in one readable sentence', () => {
    const refused = new ApiError('conflict', 409, 'conflict', 'made up')
    const words = refusalText(undoRefusalSaid(refused, 'en', (key) => (key === 'changed' ? 'Somebody changed it.' : 'It was refused.')))
    expect(words).toMatch(/^[A-Z].+\.$/)
    expect(words).not.toContain('undefined')
    expect(refusalText([{ text: 'Basket ', record: null }, { text: 'B-0405', record: { type: 'Bundle', id: 'b', label: 'B-0405' } }, { text: ' was started.', record: null }])).toBe('Basket B-0405 was started.')
  })
})
