import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { mayAskProof, proofLinesOf } from './model'
import { ProofAskDoor } from './view/ProofAskDoor'

/** owr-s3-asks (Owner round 2026-12-17, N14 item 7) — "Ask to approve the proof…" of a made-to-measure line, on the order. */

const line = (id: string, seq: number, kind = 'MADE_TO_MEASURE') => ({ id, seq, kind })
const RIGHTS = ['partners.approvals.ask', 'partners.approvals.view', 'orders.manage']

describe('which lines, and who', () => {
  it('the made-to-measure lines of an order that goes on', () => {
    const lines = [line('a', 10), line('b', 20, 'SIZE_GRID'), line('c', 30)]
    expect(proofLinesOf({ status: 'CONFIRMED', lines })).toEqual([{ id: 'a', seq: 10 }, { id: 'c', seq: 30 }])
    for (const status of ['CLOSED', 'CANCELLED']) expect(proofLinesOf({ status, lines }), status).toEqual([])
  })
  it('only with every right', () => {
    expect(mayAskProof(RIGHTS)).toBe(true)
    for (const right of RIGHTS) expect(mayAskProof(RIGHTS.filter((entry) => entry !== right)), right).toBe(false)
  })
})

describe('the door', () => {
  const drawn = (lines: { id: string; seq: number }[]) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: CATALOGUE.en } as never, createElement(ProofAskDoor, { lines })))
  it('nothing without a line; one line: the button; several: a menu of them', () => {
    expect(drawn([])).toBe('')
    expect(drawn([{ id: 'a', seq: 10 }])).toContain('Ask to approve the proof…')
    expect(drawn([{ id: 'a', seq: 10 }, { id: 'c', seq: 30 }])).toContain('aria-haspopup')
  })
  it('the window is the ONE "Ask a partner to approve" window, on the line', () => {
    const source = readFileSync(new URL('./ProofAsk.tsx', import.meta.url), 'utf8')
    expect(source).toContain('<ApprovalsWindow model={model} actions={actions}')
    expect(source).toContain("type: 'SalesOrderLine'")
    for (const locale of ['en', 'it'] as const) for (const key of ['proof.ask', 'proof.line']) expect(CATALOGUE[locale]['order-record-flow']?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
