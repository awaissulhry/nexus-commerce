import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { FLOOR_NAMESPACES } from '../../tasks/routes'
import { I18nProvider } from '../../../lib/i18n/provider'
import { isPieceCall } from '../../tasks/help/six'
import type { TickState } from '../../tasks/shared/view/TaskParts'
import { FLOOR_REFUSALS, problemWordsOf } from '../refusal'
import { openPieceCallOf } from './tell'

/** A count says "sent" only when it is sent, a basket called bad is asked about once, and a basket that came back tells the team leader. */

vi.mock('../../../lib/i18n/ds-parts', () => ({ Modal: ({ title, footer, children }: { title: ReactNode; footer: ReactNode; children: ReactNode }) => createElement('div', null, title, children, footer) }))
vi.mock('./use-reasons', () => ({ useCountReasons: () => ({ tiles: () => [], labelOf: () => null }) }))

const { CorrectionSent } = await import('./CorrectionSent')
const { GoodNow } = await import('./GoodNow')
const { countWords } = await import('./CountWaits')
const { NotAllGood } = await import('./NotAllGood')
const draw = (element: ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: 'en', children: element }))).replace(/<!-- -->/g, '')
const nothing = () => undefined

describe('a correction after its press', () => {
  const said = (ticks: TickState | null, online: boolean) => draw(createElement(CorrectionSent, { view: ticks ? { ticks } : null, online }))

  it('is "sent to your team leader" only when the office has it', () => {
    expect(said('recorded', true)).toContain('Sent to your team leader')
    for (const [ticks, online] of [['saved', false], ['saved', true], ['sending', true], ['refused', true], [null, false]] as const) expect(said(ticks, online), `${ticks} ${online}`).not.toContain('Sent to your team leader')
    expect(said('saved', false)).toContain('Not sent yet')
    expect(said('refused', true)).toContain('The office did not take it.')
  })
})

describe('"Is it good now?"', () => {
  it('is asked of a basket whose call says "a piece is bad", also one still on the phone; no other call asks it', () => {
    expect(openPieceCallOf({ callId: 'call-1', typeCode: 'DAMAGED' }, null)).toBe('call-1')
    expect(openPieceCallOf(null, 'kept-1')).toBe('kept-1')
    expect(openPieceCallOf(null, null)).toBeNull()
    for (const code of ['MACHINE', 'MATERIAL', 'TEAM_LEADER', 'SAFETY']) expect([isPieceCall(code), openPieceCallOf({ callId: 'call-1', typeCode: code }, null)], code).toEqual([false, null])
  })

  it('names the basket and has both answers', () => {
    const html = draw(createElement(GoodNow, { code: 'Basket 431', busy: false, onYes: nothing, onNo: nothing }))
    for (const words of ['Is it good now?', 'Basket 431', 'Yes, all good', 'Not yet']) expect(html).toContain(words)
  })
})

describe('"Not all good" of a basket that came back', () => {
  const drawn = (cameBack: boolean) =>
    draw(createElement(NotAllGood, { open: true, code: 'B-0431', size: '52', toMeasure: false, cameBack, garments: 2, next: null, busy: false, problem: null, onClose: nothing, onSend: nothing, onTell: nothing }))

  it('says that the good ones go on after the team leader\'s yes, and the garments stay until then', () => {
    expect(drawn(true)).toContain('This basket came back.')
    expect(drawn(true)).toContain('stay here until the team leader says yes')
    expect(drawn(true)).toContain('Send to the team leader')
    for (const words of ['This basket came back.', 'stay here until', 'Send to the team leader']) expect(drawn(false), words).not.toContain(words)
  })

  it('the office\'s refusal has the floor\'s own words', () => {
    for (const code of ['COUNT_STANDS', 'ASKED_ALREADY']) {
      expect(FLOOR_REFUSALS).toContain(code)
      expect(problemWordsOf({ kind: 'refused', code, message: 'raw', fix: null }, ((key: string) => key) as never)).toContain(code)
    }
  })
})

describe('the new count that waits for the team leader\'s yes', () => {
  const words = (waits: Parameters<typeof countWords>[0]) => {
    const t = createTranslator('en', messagesFor('en', ['floor-counts'])['floor-counts']!)
    return countWords(waits, (_, reason) => ({ TEAR: 'Tear or hole', STAIN: 'Stain', SEAM: 'Seam' })[reason] ?? reason, t)
  }

  it('says every number with its reason; the number of a reason only where there are several', () => {
    expect(words({ good: 1, scrap: 1, rework: 0, lines: [{ kind: 'SCRAP', reason: 'TEAR', quantity: 1 }] })).toBe('1 good · 1 bad: Tear or hole')
    expect(words({ good: 7, scrap: 3, rework: 2, lines: [{ kind: 'SCRAP', reason: 'TEAR', quantity: 2 }, { kind: 'SCRAP', reason: 'STAIN', quantity: 1 }, { kind: 'REWORK', reason: 'SEAM', quantity: 2 }] })).toBe('7 good · 3 bad: 2 × Tear or hole, 1 × Stain · 2 to repair: Seam')
  })
})
