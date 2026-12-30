import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { EmergencyNumber } from '../frame/view/EmergencyLine'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { designScreen } from './fixtures'
import { overtakenCalls, type QueueItem } from './model'
import { SyncView, type RefusedRowModel, type SyncViewModel } from './view/SyncView'

const AT = '2026-12-22T09:31:00.000Z'
const row = (extra: Partial<RefusedRowModel>): RefusedRowModel => ({ key: 'a', kind: 'andon.call.send', summary: { code: 'type-1' }, at: AT, code: 'SOMETHING_NEW', message: 'The office says this in English.', fix: 'Do that.', final: true, ...extra })
const base = designScreen.cases.find((entry) => entry.id === 'synced')!.model as SyncViewModel
const draw = (refused: readonly RefusedRowModel[], locale: 'en' | 'it' | 'ur' = 'en', online = true) =>
  renderToString(
    createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale, children: createElement(EmergencyNumber, { number: '1122', children: createElement(SyncView, { model: { ...base, online, refused, counts: { ...base.counts, refused: refused.length } } }) }) })),
  )
const HURT = row({ summary: { code: 'SAFETY' } })

describe('a call the office did not take can be put away', () => {
  it('has its button in the list; one that is sent again by itself has none', () => {
    expect(draw([row({})])).toContain('Put away')
    expect(draw([row({ final: false })])).not.toContain('Put away')
  })

  it('says why in the language of the phone: a known code in its words, any other in one sentence, the office\'s English only in English', () => {
    expect(draw([row({})])).toContain('The office says this in English.')
    for (const locale of ['it', 'ur'] as const) expect(draw([row({})], locale), locale).not.toContain('The office says this in English.')
    expect(draw([row({ code: 'NO_STATION' })], 'ur')).toContain('آپ کی کال نہیں گئی')
    expect(draw([row({})], 'it')).toContain('L&#x27;ufficio non l&#x27;ha presa.')
  })

  it('for a person hurt it says what to do now, with the number of the site above it', () => {
    const html = draw([HURT])
    for (const words of ['A person is hurt: the call', 'The call did not go out.', 'Press Help, then the red button.', 'class="fw-emergency-line"', '1122']) expect(html, words).toContain(words)
    expect(draw([row({})])).not.toContain('fw-emergency-line')
  })
})

describe('a refused call that went out after all', () => {
  const item = (id: string, minute: number, extra: Partial<QueueItem> = {}): QueueItem => ({ clientEventId: id, seq: minute, kind: 'andon.call.send', payload: { typeId: 'type-1', bundleId: 'basket-1' }, occurredAt: `2026-12-22T09:${String(minute).padStart(2, '0')}:00.000Z`, workerId: 'worker-1', deviceId: 'phone-1', state: 'refused', attempts: 1, refusal: { id: `kept-${id}`, code: 'NO_STATION', message: 'x', fix: 'y', final: true }, recordedAt: null, result: null, numbered: null, ...extra })
  const went = (extra: Partial<QueueItem> = {}) => [item('new', 40, { state: 'recorded', refusal: null, ...extra })]
  const left = (items: readonly QueueItem[], sent: readonly QueueItem[]) => overtakenCalls(items, sent).map((entry) => entry.clientEventId)

  it('leaves by itself: the same person, the same kind, the same basket, later', () => {
    expect(left([item('old', 31)], went())).toEqual(['old'])
  })

  it('stays for another basket, another kind, another person, an earlier call, an act that is no call', () => {
    for (const other of [{ payload: { typeId: 'type-1', bundleId: 'basket-2' } }, { payload: { typeId: 'type-2', bundleId: 'basket-1' } }, { workerId: 'worker-2' }, { occurredAt: '2026-12-22T09:05:00.000Z' }, { kind: 'production.scan.report' as const }]) expect(left([item('old', 31)], went(other)), JSON.stringify(other)).toEqual([])
    expect(left([item('old', 31, { refusal: { id: 'k', code: 'BUSY', message: 'x', fix: 'y', final: false } })], went())).toEqual([])
  })

  it('never for a person hurt: that one says what to do', () => {
    const hurt = { payload: { code: 'SAFETY' } }
    expect(left([item('old', 31, hurt)], went(hurt))).toEqual([])
  })
})
