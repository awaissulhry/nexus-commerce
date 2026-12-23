import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { LOCALES } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { QueueItem } from '../queue/model'
import { FLOOR_GIVE_KIND, FLOOR_ROUTE_KIND, myRecordOf, RECORD_MAX, RECORD_WHATS, recordNamedNow, recordWhatOf, sentAskOf, type RecordRow, type SentAction } from './record'
import { sentEntryOf } from './sent-log'
import { MeView, type MeModel } from './view/MeView'

/**
 * owr-s5-4 F6 (look row F6; P/floor.js floorMe + logRow, P/fplus.js tickOf; design plan.md:787) — Me's "My record": this person's last 12
 * actions on this phone, newest first, from the phone's own queue (nothing new on the server); never another person's, never a discarded
 * one; ONE tick on this phone, TWO at the office; a refused one says why; a row opens nothing; empty: the history mark and "Nothing yet.
 * Your scans show here." (written, run at the end: the Owner's rule). Taps: Me → My record → the queue page = 2 before, Me = 1 now.
 */

type Item = Pick<QueueItem, 'clientEventId' | 'kind' | 'payload' | 'occurredAt' | 'workerId' | 'state' | 'refusal'>
const item = (n: number, extra: Partial<Item> = {}): Item => ({
  clientEventId: `e-${n}`,
  kind: 'production.scan.report',
  payload: { code: `B-04${String(n).padStart(2, '0')}`, workOrderOperationId: 'op-1', good: 1 },
  occurredAt: new Date(Date.UTC(2026, 10, 30, 6, n)).toISOString(),
  workerId: 'w-1',
  state: 'recorded',
  refusal: null,
  ...extra,
})

describe('the rows: this person\'s last 12 on this phone', () => {
  it('newest first, at most 12 (P `.slice(0, 12)`)', () => {
    const rows = myRecordOf(Array.from({ length: 15 }, (_, n) => item(n)), 'w-1')
    expect(RECORD_MAX).toBe(12)
    expect(rows).toHaveLength(12)
    expect(rows[0]!.id).toBe('e-14')
    expect(rows[11]!.id).toBe('e-3')
  })

  it('never another person\'s action (art. 4), never a discarded one; nobody signed in: none', () => {
    const rows = myRecordOf([item(1), item(2, { workerId: 'w-2' }), item(3, { state: 'discarded' })], 'w-1')
    expect(rows.map((row) => row.id)).toEqual(['e-1'])
    expect(myRecordOf([item(1)], null)).toEqual([])
  })

  it('ONE tick on this phone (waiting, refused and kept), TWO at the office (recorded); a refused one carries the office\'s reason', () => {
    const rows = myRecordOf([item(1, { state: 'waiting' }), item(2, { state: 'recorded' }), item(3, { state: 'refused', refusal: { id: 'r-1', code: 'STAY', message: 'The basket moved on.', fix: 'Scan it again.', final: false } })], 'w-1')
    // Pin moved (owr-s5-24 step 9 (b), to the new truth): the row keeps the refusal's CODE; Me says it in the floor's own words.
    expect(rows.map((row) => [row.id, row.ticks, row.refusal])).toEqual([
      ['e-3', 'phone', 'STAY'],
      ['e-2', 'office', null],
      ['e-1', 'phone', null],
    ])
  })

  // owr-s5-19 step 5 (W-84 (3), F6; P/core.js:573–574): moved to the new truth — each kind also says where it came from when it says
  // both (a start Waiting → Working, a resume Paused → Working, a pause "Paused" Working → Paused); a Done keeps only where it went.
  it('what it was, where it came from and where it went, by the phone\'s kinds (P\'s words: Basket · Paused · Problem · Photo · Quality check · Undone …)', () => {
    expect(recordWhatOf('production.scan.start', {})).toEqual({ what: 'basket', from: 'waiting', to: 'working' })
    expect(recordWhatOf('production.scan.resume', {})).toEqual({ what: 'basket', from: 'paused', to: 'working' })
    expect(recordWhatOf('production.scan.pause', {})).toEqual({ what: 'paused', from: 'working', to: 'paused' })
    expect(recordWhatOf('production.scan.report', {})).toEqual({ what: 'basket', from: null, to: 'done' })
    expect(recordWhatOf('production.baskets.move', {})).toEqual({ what: 'moved', from: null, to: null })
    expect(recordWhatOf('production.baskets.moveUndo', {})).toEqual({ what: 'undone', from: null, to: null })
    expect(recordWhatOf('production.scan.undo', {})).toEqual({ what: 'undone', from: null, to: null })
    expect(recordWhatOf('production.baskets.flag', {})).toEqual({ what: 'first', from: null, to: null })
    expect(recordWhatOf('production.baskets.late', {})).toEqual({ what: 'late', from: null, to: null })
    expect(recordWhatOf('production.checklist.tick', {})).toEqual({ what: 'quality', from: null, to: null })
    expect(recordWhatOf('production.floorNote.post', {})).toEqual({ what: 'photo', from: null, to: null })
    expect(recordWhatOf('andon.call.send', {})).toEqual({ what: 'problem', from: null, to: 'told' })
    expect(recordWhatOf('andon.call.answer', { step: 'SOLVED' })).toEqual({ what: 'problem', from: null, to: 'solved' })
    expect(recordWhatOf('andon.call.answer', { step: 'ON_THE_WAY' })).toEqual({ what: 'problem', from: null, to: null })
    expect(recordWhatOf('production.team.ask', {})).toEqual({ what: 'teamAsk', from: null, to: null })
    expect(recordWhatOf('production.team.missing', {})).toEqual({ what: 'teamMissing', from: null, to: null })
    expect(recordWhatOf('floor.suggestion', {})).toEqual({ what: 'tell', from: null, to: null })
    expect(recordWhatOf('production.cut.log', {})).toEqual({ what: 'other', from: null, to: null })
  })

  it('the basket\'s code when the action names one; none for a move by ids, a suggestion, a team ask', () => {
    expect(myRecordOf([item(1)], 'w-1')[0]!.code).toBe('B-0401')
    expect(myRecordOf([item(1, { kind: 'production.baskets.move', payload: { bundleIds: ['b-1'], toOperationId: null, kind: 'TAKEN_HERE' } })], 'w-1')[0]!.code).toBeNull()
    expect(myRecordOf([item(1, { kind: 'floor.suggestion', payload: { kind: 'IDEA', withName: true } })], 'w-1')[0]!.code).toBeNull()
  })

  it('a person hurt: "Someone is hurt", never the code of the call in the place of a basket — kept on the phone, and gone at once', () => {
    const kept = myRecordOf([item(1, { kind: 'andon.call.send', payload: { code: 'SAFETY' } })], 'w-1')[0]!
    expect([kept.code, kept.problemKind]).toEqual([null, 'SAFETY'])
    const went = sentEntryOf('andon.call.send', { code: 'SAFETY' }, 'call-1', 'w-1', new Date(0))
    expect(went).toMatchObject({ code: null, typeCode: 'SAFETY' })
    expect(myRecordOf([], 'w-1', [went])[0]).toMatchObject({ code: null, problemKind: 'SAFETY' })
    expect(CATALOGUE.en['floor-help2']!['problem.code.SAFETY']).toBe('Someone is hurt')
  })
})

describe('the words of My record', () => {
  for (const locale of LOCALES) {
    it(`every word in ${locale}, and in Urdu (the drafts); "Open my record" is gone (a row opens nothing)`, () => {
      const words = CATALOGUE[locale]['floor-help2']!
      for (const what of RECORD_WHATS) expect(words[`me.rec.what.${what}`], what).toBeTruthy()
      // owr-s5-19: + Waiting (a start's from)
      for (const to of ['waiting', 'working', 'paused', 'done', 'told', 'solved']) expect(words[`me.rec.to.${to}`], to).toBeTruthy()
      expect(words['me.rec.onPhone']).toBeTruthy()
      expect(words['me.rec.atOffice']).toBeTruthy()
      expect(words['me.recordOpen']).toBeUndefined()
    })
  }

  it('the Urdu drafts copy the prototype\'s words where it has them (P/floor.js LOGW, P/core.js W)', () => {
    const ur = URDU['floor-help2']!
    expect(ur['me.rec.what.basket']).toBe('ٹوکری')
    expect(ur['me.rec.what.quality']).toBe('کوالٹی چیک')
    expect(ur['me.rec.what.undone']).toBe('واپس لیا')
    expect(ur['me.rec.what.teamAsk']).toBe('ٹیم نے مدد مانگی')
    expect(ur['me.rec.to.working']).toBe('کام جاری')
    // owr-s5-19: P/floor.js LOGW 'Paused', P/core.js:116 W.waiting
    expect(ur['me.rec.what.paused']).toBe('رکا ہوا')
    expect(ur['me.rec.to.waiting']).toBe('انتظار')
    expect(ur['me.rec.to.told']).toBe('بتا دیا')
    expect(ur['me.rec.onPhone']).toBe('یہاں محفوظ') // pin moved (fix round 21 Dec, FR-4 R3 #11): true on a tablet and on a phone
    expect(ur['me.rec.atOffice']).toBe('دفتر میں')
  })
})

describe('Me draws the list (P/floor.js logRow)', () => {
  const model = (record: readonly RecordRow[]): MeModel => ({
    name: 'Omar Operator',
    role: 'WORKER',
    profile: null,
    state: 'ready',
    departments: [],
    department: null,
    languageName: 'English',
    settings: { large: false, sound: true },
    record,
    locale: 'en',
    jobs: [],
  })
  const draw = (m: MeModel, locale: 'en' | 'ur' = 'en') =>
    renderToString(createElement(FloorWordsProvider, { locale }, createElement(I18nProvider, { locale: 'en', messages: messagesFor(locale, ['floor', 'floor-help2']) }, createElement(MeView, { model: m, onAction: () => undefined }))))

  it('a line: what, the code in <bdi>, where it went, the time, the ticks; the count is the lines\'; no button', () => {
    const rows = myRecordOf([item(1, { state: 'waiting', kind: 'production.scan.start' }), item(2)], 'w-1')
    const html = draw(model(rows))
    const record = html.slice(html.indexOf('id="fw-me-record"'))
    expect(record).toContain('<span class="fw-hsec-count">2</span>')
    expect(record.match(/class="fw-me-logi"/g)).toHaveLength(2)
    expect(record).toContain('<bdi class="fw-me-logcode">B-0402</bdi>')
    expect(record).toContain('Basket')
    expect(record).toContain('Done')
    expect(record).toContain('Working')
    expect(record).toContain('At the office')
    expect(record).toContain('Saved here') // pin moved (fix round 21 Dec, FR-4 R3 #11): true on a tablet and on a phone
    expect(record).toContain('data-ticks="office"')
    expect(record).toContain('data-ticks="phone"')
    expect(record).toContain('30/11')
    expect(record).not.toContain('<button')
    // the newest first: e-2 (06:02) above e-1 (06:01)
    expect(record.indexOf('B-0402')).toBeLessThan(record.indexOf('B-0401'))
  })

  it('a refused line says the office\'s reason in the warning line', () => {
    const rows = myRecordOf([item(1, { state: 'refused', refusal: { id: 'r', code: 'X', message: 'The basket moved on.', fix: 'f', final: false } })], 'w-1')
    expect(draw(model(rows))).toContain('fw-me-logwarn')
  })

  it('none yet: the history mark and "Nothing yet. Your scans show here." — no button to the queue page', () => {
    const html = draw(model([]))
    const record = html.slice(html.indexOf('id="fw-me-record"'))
    expect(record).toContain('Nothing yet. Your scans show here.')
    expect(record).toContain('lucide-history')
    expect(record).not.toContain('<button')
    expect(record).toContain('<span class="fw-hsec-count">0</span>')
  })

  it('in Urdu: the Urdu word above its small English word (P\'s FL), times in Latin digits', () => {
    const html = draw(model(myRecordOf([item(1)], 'w-1')), 'ur')
    expect(html).toContain('ٹوکری')
    expect(html).toContain('fw-fwords')
    expect(html).toMatch(/30\/11 \d\d:\d\d/)
  })

  it('the queue page is no longer opened from Me (the offline banner\'s "Open queue" stays); its styles left with it', () => {
    const container = readFileSync(new URL('./Me.tsx', import.meta.url), 'utf8')
    expect(container).not.toContain("router.push('/floor/sync')")
    // Pin moved (owr-s5-20 step 14, look F6, to the new truth): and the actions that went at once, kept on this device (me/sent-log).
    // owr-s5-39 step 8 (pin moved): Me names the record's departments in the floor's language of now (recordNamedNow).
    expect(container).toContain('record: recordNamedNow(myRecordOf(queueSnapshot.items, me.worker.id, sent), factory),')
    expect(readFileSync(new URL('./me.css', import.meta.url), 'utf8')).not.toContain('.fw-me-record')
  })
})

describe('owr-s5-f2 — My record names an ask, a give and a route change (FLOOR finish audit row 4; P core.js:656, fplus.js:229, fsteps.js:101)', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 3, 9, minute)).toISOString()
  const sent = (id: string, minute: number, extra: Partial<SentAction>): SentAction => ({ id, kind: 'andon.call.send', code: 'B-0000CV', step: null, occurredAt: at(minute), workerId: 'w-1', ...extra })
  // Me's model and drawing, as the list's own tests make them ('Me draws the list')
  const model = (record: readonly RecordRow[]): MeModel => ({ name: 'Omar Operator', role: 'WORKER', profile: null, state: 'ready', departments: [], department: null, languageName: 'English', settings: { large: false, sound: true }, record, locale: 'en', jobs: [] })
  const draw = (m: MeModel, locale: 'en' | 'ur' = 'en') =>
    renderToString(createElement(FloorWordsProvider, { locale }, createElement(I18nProvider, { locale: 'en', messages: messagesFor(locale, ['floor', 'floor-help2']) }, createElement(MeView, { model: m, onAction: () => undefined }))))
  const STITCH = { no: 4, name: 'Stitching' }
  const QUALITY = { no: 5, name: 'Quality' }
  const PACK = { no: 6, name: 'Packing' }

  it('an ask is "Ask to the designer" (or the team leader: picked, or by its code) with what was asked — no longer "Problem · Told"', () => {
    expect(sentAskOf({ kind: 'andon.call.send', typeCode: 'ASK_LOGO' })).toEqual({ what: 'askDesigner', to: null, askKind: 'ASK_LOGO' })
    expect(sentAskOf({ kind: 'andon.call.send', typeCode: 'ASK_LOGO', askTo: 'TEAM_LEADER' })).toEqual({ what: 'askLeader', to: null, askKind: 'ASK_LOGO' })
    expect(sentAskOf({ kind: 'andon.call.send', typeCode: 'ASK_ACCESS' })?.what).toBe('askLeader')
    expect(sentAskOf({ kind: 'andon.call.send', typeCode: 'DAMAGED' })).toBeNull()
    const [ask] = myRecordOf([], 'w-1', [sent('s-1', 1, { typeCode: 'ASK_LOGO', askTo: 'DESIGNER' })])
    expect(ask).toMatchObject({ what: 'askDesigner', askKind: 'ASK_LOGO', to: null, problemKind: null, code: 'B-0000CV', ticks: 'office' })
    // a problem stays a problem with its kind
    expect(myRecordOf([], 'w-1', [sent('s-2', 2, { typeCode: 'DAMAGED' })])[0]).toMatchObject({ what: 'problem', problemKind: 'DAMAGED' })
    expect(myRecordOf([], 'w-1', [sent('s-2', 2, { typeCode: 'DAMAGED' })])[0]!.askKind ?? null).toBeNull()
  })

  it('a give names the person; a route change its steps before → after (kept on this device only); a bad stored shape shows nothing of it', () => {
    const rows = myRecordOf([], 'w-1', [
      sent('g-1', 3, { kind: FLOOR_GIVE_KIND, givenTo: 'Petra Printer' }),
      sent('r-1', 4, { kind: FLOOR_ROUTE_KIND, routeFrom: [STITCH, QUALITY, PACK], routeTo: [STITCH, PACK] }),
      sent('r-2', 5, { kind: FLOOR_ROUTE_KIND, routeFrom: 'junk', routeTo: [{ no: 'x' }] }),
    ])
    expect(rows.find((row) => row.id === 'g-1')).toMatchObject({ what: 'given', givenTo: 'Petra Printer', code: 'B-0000CV' })
    expect(rows.find((row) => row.id === 'r-1')).toMatchObject({ what: 'route', routeFrom: [STITCH, QUALITY, PACK], routeTo: [STITCH, PACK] })
    expect(rows.find((row) => row.id === 'r-2')).toMatchObject({ what: 'route', routeFrom: null, routeTo: null })
    expect(recordWhatOf(FLOOR_GIVE_KIND, {}).what).toBe('given')
    expect(recordWhatOf(FLOOR_ROUTE_KIND, {}).what).toBe('route')
    // the steps are named in the floor's language of now (as the other departments of a row)
    const named = recordNamedNow(myRecordOf([], 'w-1', [sent('r-3', 6, { kind: FLOOR_ROUTE_KIND, routeFrom: [{ ...QUALITY, id: 'd-5' }], routeTo: [{ ...PACK, id: 'd-6' }] })]), [{ id: 'd-5', shortName: 'کوالٹی' }, { id: 'd-6', shortName: 'پیکنگ' }])
    expect(named[0]!.routeFrom).toEqual([{ ...QUALITY, id: 'd-5', name: 'کوالٹی' }])
  })

  it('the lines draw P\'s words — in English and in Urdu (the two-line words)', () => {
    const rows = myRecordOf([], 'w-1', [
      sent('s-1', 1, { typeCode: 'ASK_LOGO', askTo: 'DESIGNER' }),
      sent('g-1', 3, { kind: FLOOR_GIVE_KIND, givenTo: 'Petra Printer' }),
      sent('r-1', 4, { kind: FLOOR_ROUTE_KIND, routeFrom: [STITCH, QUALITY, PACK], routeTo: [STITCH, PACK] }),
    ])
    const html = draw(model(rows))
    expect(html).toContain('Ask to the designer')
    expect(html).toContain('Logo missing')
    expect(html).toContain('Given to')
    expect(html).toContain('Petra Printer')
    expect(html).toContain('Route changed')
    expect(html).toContain('Stitching → Quality → Packing')
    expect(html).not.toContain('Told')
    const urdu = draw(model(rows), 'ur')
    for (const word of ['مدد مانگی', 'کس کو دیا', 'راستہ بدلا']) expect(urdu).toContain(word)
  })

  it('the three acts note their line on the device only (never sent): the ask its answerer, the give its person, the route its steps', () => {
    const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(src('../basket/help/HelpWindow.tsx')).toContain("...(group === 'ASK' ? { askTo: whom } : {})")
    expect(src('../leader/GiveWindow.tsx')).toMatch(/addSent\(sentEntryOf\(FLOOR_GIVE_KIND, \{ code \}, answer\.value\.assignment\.id, me\.worker\.id, new Date\(\), \{ code, givenTo: personLabel\(person, index, words\) \}\)\)/)
    expect(src('../basket/steps/StepsWindow.tsx')).toContain('addSent(sentEntryOf(FLOOR_ROUTE_KIND,')
  })
})
