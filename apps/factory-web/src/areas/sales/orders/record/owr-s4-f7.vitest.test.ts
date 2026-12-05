import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { PROMISE_DAY_PAST, promiseBodyOf, promiseOddOf, promiseProblems } from '../model'
import { ORDER_FLOW_NS } from './flow-words'

/**
 * owr-s4-f7 (S2's F7, given to S4; OFFICE-ORDERS rows 22, 23, 24, 33; the lead's decisions 2026-12-05) — the Lines tab and the promise
 * window as the design:
 *  22 the designer reads the lines: "You read the lines. Sales changes them." (P rec.js:327, :386);
 *  23 ⌘S again while Review and save is open keeps the window (the words typed in it);
 *  24 the design face drops the parts with another door: Ready by, the table foot, the artwork chip, "+ Add a colour" (Q1);
 *  33 Change the promise: a past day or one more than two years away warns first, "Save it anyway"; a past day needs the Why, sent as
 *     the override kit's reason (PROMISE_DAY_PAST; Q3 A).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: (typeof LOCALES)[number], key: string): unknown => CATALOGUE[locale][ORDER_FLOW_NS]?.[key]

describe('row 33: warn, don\'t stop — a past day or one more than two years away', () => {
  it('the odd days: before today is past; after the same day two years on is far; a typo is neither', () => {
    expect(promiseOddOf('2026-12-04', '2026-12-05')).toBe('past')
    expect(promiseOddOf('2026-12-05', '2026-12-05')).toBeNull()
    expect(promiseOddOf('2028-12-05', '2026-12-05')).toBeNull()
    expect(promiseOddOf('2028-12-06', '2026-12-05')).toBe('far')
    expect(promiseOddOf('2026-1-4', '2026-12-05')).toBeNull()
  })
  it('the design face warns about a past day instead of stopping it; the old face still stops it', () => {
    const base = { date: '2026-12-04', reasonCode: null, today: '2026-12-05', current: '2026-12-20', lineIds: [], allLines: true }
    expect(promiseProblems(base).date).toBe('promise.problem.past')
    expect(promiseProblems({ ...base, pastWarns: true }).date).toBeUndefined()
  })
  it('"Save it anyway" on a past day sends the kit\'s override with the Why', () => {
    expect(promiseBodyOf({ date: '2026-12-04', reasonCode: null, note: 'Agreed by phone', lineIds: null, override: { reason: ' Agreed by phone ', codes: [PROMISE_DAY_PAST] } }, 7)).toEqual({ version: 7, promiseDate: '2026-12-04', reason: 'Agreed by phone', override: { reason: 'Agreed by phone', codes: ['PROMISE_DAY_PAST'] } })
    expect(promiseBodyOf({ date: '2026-12-24', reasonCode: null, note: '', lineIds: null }, 7)).toEqual({ version: 7, promiseDate: '2026-12-24' })
  })
  it('the window: the first press warns, the second saves; a past day holds until the Why has 3 letters; no `min` on the design\'s date', () => {
    const dialogs = read('./view/Dialogs.tsx')
    expect(dialogs).toContain('if (odd && warned !== date) return setWarned(date)')
    expect(dialogs).toContain('const whyHeld = whyNeeded && note.trim().length < PROMISE_ANYWAY_WHY_MIN')
    expect(dialogs).toContain("...(odd === 'past' ? { override: { reason: note.trim(), codes: [PROMISE_DAY_PAST] } } : {})")
    expect(dialogs).toContain("warnOn ? f('owr.promise.anyway')")
    expect(dialogs).toContain("<DateField value={date} onChange={setDate} locale={INTL_LOCALE[locale]} ariaLabel={f('owr.promise.date')} />")
    expect(dialogs).toContain('pastWarns: !!model.flow')
    expect(words('en', 'owr.promise.anyway')).toBe('Save it anyway')
    expect(words('en', 'owr.promise.pastTitle')).toBe('{day} is in the past.')
    for (const locale of LOCALES) for (const key of ['owr.promise.anyway', 'owr.promise.whyNeeded', 'owr.promise.whyHeld', 'owr.promise.pastTitle', 'owr.promise.pastBody', 'owr.promise.farTitle', 'owr.promise.farBody']) expect(words(locale, key), `${locale} ${key}`).toBeTruthy()
  })
})

describe('row 22: the designer reads the lines', () => {
  it('the one table of a designer on the design face says it, with its lock; a shipped order keeps the table\'s own words', () => {
    const tab = read('./view/LinesTab.tsx')
    expect(tab).toContain("{model.flow && model.can.viewOwn && oneMode === 'confirmed' ? <Banner tone=\"info\" icon={<Lock size={16} aria-hidden />} title={f('lm.lines.designerReads')} /> : null}")
    expect(words('en', 'lm.lines.designerReads')).toBe('You read the lines. Sales changes them.')
    for (const locale of LOCALES) expect(words(locale, 'lm.lines.designerReads'), locale).toBeTruthy()
  })
})

describe('row 23: ⌘S again while Review and save is open', () => {
  it('keeps the open window (the words typed in it)', () => {
    expect(read('./use-lines-draft.ts')).toContain('if (!order || reviewRef.current) return')
  })
})

describe('row 24: the design face drops the parts with another door', () => {
  it('no Ready by column, no table foot, no artwork chip; "+ Add a colour" goes, "+ Add a size" stays, the keys tip moves to the card foot', () => {
    expect(read('./view/LinesTab.tsx')).toContain('readyBy: !model.flow && ownDatesOf(order),')
    const table = read('./view/lines/StyleTable.tsx')
    expect(table).toContain('{model.flow ? null : <Foot card={card} columns={columns} ctx={ctx} first={first} />}')
    expect(table).toContain('{!model.flow && artwork.count > 0 &&')
    expect(table).toContain('{ctx.boxes && <CardFoot card={card} ctx={ctx} style={style} first={first} />}')
    expect(table).toContain("const keys = design && first ? <InfoTip tip={`${t('lines.keys')}: ${t('lines.keysList')}`} /> : null")
    expect(table).toContain('if (design && keys === null && more.length === 0) return null')
    // "+ Add a size" is drawn on both faces (the only door to a size not on the order yet).
    expect(table).toMatch(/\{more\.length > 0 && \(\n\s+<Menu/)
  })
})
