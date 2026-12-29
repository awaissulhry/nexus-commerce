import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIFT_WORDS, yesWords } from '@nexus/factory-domain/shipping/holds/system'
import { ApiError } from '../../../../lib/api/errors'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { STANDS_MS } from '../../../../lib/read-first/read-first'
import type { CreditYes, Hold } from './api'
import { CREDIT_STATE, CREDIT_YES } from './fixtures'
import { creditEndOf, movesCredit } from './model'
import { useAddedWord } from './use-added-word'
import { creditProblem, useCreditYes } from './use-credit-yes'
import { CREDIT_NS, CreditYesPart, leadOf, type CreditYesState } from './view/CreditYes'

/**
 * Goods that the app holds for the customer's credit: what each reader sees where the hold stands, and what one press does. The hook runs in React's
 * client renderer (a bare "DOM"); the server, the messages and the Undo bar are probes. Made-up people only.
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return {
    sent: [] as unknown[],
    rights: ['users.invite'] as string[],
    said: [] as string[],
    bar: null as null | { message: string; undone: string; undo: (key: string) => Promise<unknown>; onAnswer: () => void },
    asks: [] as unknown[],
    answer: null as null | ((path: string) => unknown),
    container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }),
  }
})
const api = { post: async (path: string, options: { body: unknown }) => (h.sent.push([path, options.body]), h.answer!(path)) }
vi.mock('../../../../lib/session/context', () => ({ useOfficeApi: () => api, useOfficeSession: () => ({ company: { id: 'c1', code: 'SCA' }, permissions: h.rights }) }))
vi.mock('../../../../lib/undo/use-undo', () => ({ useUndo: () => ({ doneWithUndo: (ask: never) => ((h.bar = ask), { end() {} }) }) }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), useToast: () => ({ toast: (words: string) => h.said.push(words) }) }))
vi.mock('../../leaving/ask-again', () => ({ useAskAgain: () => ({ ask: (rows: unknown) => h.asks.push(rows), window: null }) }))

const draw = (yes: CreditYes, state: Partial<CreditYesState> = {}, locale: 'en' | 'it' = 'en') => render(createElement(CreditYesPart, { yes, state: { ...CREDIT_STATE, ...state } }), locale)
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((match) => textOf(match[1]!).trim())

describe('what stands beside the hold', () => {
  it('who may say yes has the one press, whether somebody asked or not; nobody else has it', () => {
    expect(buttons(draw(CREDIT_YES.may))).toEqual(['Yes, let it go'])
    expect(buttons(draw(CREDIT_YES.mayAsked))).toEqual(['Yes, let it go'])
    expect(buttons(draw(CREDIT_YES.mayAsked, {}, 'it'))).toEqual(['Sì, lasciala partire'])
    for (const yes of [CREDIT_YES.toAsk, CREDIT_YES.asked, CREDIT_YES.no, CREDIT_YES.own, CREDIT_YES.nobody]) expect(draw(yes)).not.toContain('Yes, let it go')
  })

  it('who sends the goods asks once, and again only after a no; with nobody to ask, or no right to send, there is no such press', () => {
    expect(buttons(draw(CREDIT_YES.toAsk))).toEqual(['Ask for a yes'])
    expect(buttons(draw(CREDIT_YES.asked))).toEqual([])
    expect(buttons(draw(CREDIT_YES.no))).toEqual(['Ask again…'])
    expect(buttons(draw(CREDIT_YES.nobody))).toEqual([])
    expect(buttons(draw(CREDIT_YES.toAsk, { mayAsk: false }))).toEqual([])
  })

  it('it says who asked, who said no and why, and who can say yes, in the reader’s language', () => {
    expect(textOf(draw(CREDIT_YES.asked))).toMatch(/Marta Demo asked for a yes, .*Fiona Finanza or Otto Demo can say yes\./)
    expect(textOf(draw(CREDIT_YES.asked, {}, 'it'))).toMatch(/Marta Demo ha chiesto il sì, .*Può dire di sì: Fiona Finanza o Otto Demo\./)
    expect(textOf(draw(CREDIT_YES.no, {}, 'it'))).toContain('Fiona Finanza ha detto di no: «Due fatture sono in ritardo di 60 giorni.»')
    expect(textOf(draw(CREDIT_YES.own))).toContain('somebody else says yes: Otto Demo.')
    expect(textOf(draw(CREDIT_YES.nobody))).toContain('Nobody else can say yes to them.')
    // The word of who asked, for who decides.
    expect(textOf(draw(CREDIT_YES.mayAsked))).toContain('“They pay on Friday.”')
    // Who has the press needs no list of others.
    expect(textOf(draw(CREDIT_YES.may))).not.toContain('can say yes')
    expect(textOf(draw(CREDIT_YES.may, { problem: 'You cannot say yes to these goods.' }))).toContain('You cannot say yes to these goods.')
  })

  it('how much is open and since when stands before the yes, only for who may see prices', () => {
    expect(textOf(draw(CREDIT_YES.mayAsked)).replaceAll('\u00a0', ' ')).toMatch(/€ ?25,195\.76 is open in orders and invoices: € ?5,195\.76 over the limit of € ?20,000\.00\..*Not paid: € ?2,542\.80, the oldest invoice is late since 12\/10\/2026\./)
    expect(textOf(draw(CREDIT_YES.may, {}, 'it')).replaceAll('\u00a0', ' ')).toMatch(/Non ancora pagati: 2\.?542,80 €, la fattura più vecchia è del 03\/11\/2026\./)
    // Late invoices alone hold them too: nothing is said to be over a limit.
    expect(textOf(draw(CREDIT_YES.own)).replaceAll('\u00a0', ' ')).toContain('the limit is € 30,000.00.')
    for (const yes of [CREDIT_YES.toAsk, CREDIT_YES.asked, CREDIT_YES.no]) expect(textOf(draw(yes))).not.toMatch(/€|EUR|limit of/)
    expect([CREDIT_YES.may, CREDIT_YES.own].map(leadOf)).toEqual(['lead.OVER_LIMIT', 'lead.OVERDUE'])
    // How a customer pays is not for everybody who sees a shipment: they read that Finance holds it.
    expect([CREDIT_YES.toAsk, CREDIT_YES.asked, CREDIT_YES.no].map(leadOf)).toEqual(Array(3).fill('lead.held'))
  })

  it('pieces that were added after the yes are counted before the next one; goods nobody known planned are asked for first', () => {
    expect(textOf(draw(CREDIT_YES.added))).toMatch(/^3 pieces were added after the yes: they need a new one\./)
    expect(textOf(draw({ ...CREDIT_YES.added, added: 1 }, {}, 'it'))).toMatch(/^Dopo il sì è stato aggiunto 1 capo: serve un nuovo sì\./)
    expect(textOf(draw(CREDIT_YES.askFirst))).toContain('Somebody who sends the goods asks first; then you can say yes.')
    expect(buttons(draw(CREDIT_YES.askFirst))).toEqual([])
  })

  it('one person alone reads that they are the only one, and the ways that are open; never that somebody was asked', () => {
    const html = draw(CREDIT_YES.alone)
    expect(textOf(html)).toContain('You are the only one who may say yes, and nobody says yes to their own ask.')
    expect(textOf(html)).toContain('Nobody was asked yet.')
    expect(html).toMatch(/href="\/w\/SCA\/sales\/customers\/party-1\?tab=money"[^>]*>Change the limit…/)
    expect(html).toMatch(/href="\/w\/SCA\/admin\/users\?new=invite"[^>]*>Add a second person…/)
    expect(buttons(html)).toEqual([])
    // Without a right to either: the words alone, and no dead button.
    expect(draw(CREDIT_YES.alone, { ways: { limit: null, second: null } })).not.toContain('<a')
    expect(textOf(draw(CREDIT_YES.alone, {}, 'it'))).toContain('Solo tu puoi dire di sì')
  })

  it('a hold that ended says how in the reader’s language; any other hold keeps its own words', () => {
    const ended = { reason: 'CREDIT', bySystem: true, releasedBySystem: true } as const
    expect(creditEndOf({ ...ended, releaseWords: yesWords('Fiona Finanza') })).toEqual({ yes: 'Fiona Finanza' })
    expect(creditEndOf({ ...ended, releaseWords: LIFT_WORDS.CREDIT })).toBe('credit')
    expect(creditEndOf({ ...ended, bySystem: false, releaseWords: 'Fiona said yes.' })).toBeNull()
    expect(creditEndOf({ ...ended, releasedBySystem: false, releaseWords: 'They pay on Friday.' })).toBeNull()
  })

  it('every word of it is there in both languages', () => {
    const keys = (locale: 'en' | 'it') => Object.keys(CATALOGUE[locale][CREDIT_NS]!).sort()
    expect(keys('en')).toEqual(keys('it'))
    expect(keys('en').length).toBeGreaterThan(30)
  })
})

describe('one press', () => {
  let root: Root | null = null
  let press: ReturnType<typeof useCreditYes>
  let reads: number
  const Probe = ({ yes }: { yes: CreditYes }) => {
    press = useCreditYes({ id: 's1', number: 'SH-1', customer: 'Seed Racing' }, { id: 'h1', yes } as Hold, true, () => void (reads += 1))
    return null
  }
  const show = async (yes: CreditYes) => {
    await act(async () => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', CREDIT_NS]) }, createElement(Probe, { yes }))))
    await act(async () => void (await vi.advanceTimersByTimeAsync(STANDS_MS)))
  }
  const refused = (path: string) => () => {
    throw new ApiError('conflict', 409, 'conflict', 'Server words.', 'req-1', [{ path, message: 'Server words.' }] as never)
  }
  beforeEach(() => {
    vi.useFakeTimers()
    Object.assign(h, { sent: [], said: [], bar: null, asks: [], answer: () => ({ held: false }), rights: ['users.invite'] })
    reads = 0
    root = createRoot(h.container() as unknown as Element)
  })
  afterEach(async () => {
    await act(async () => root?.unmount())
    vi.useRealTimers()
  })

  it('is the yes: sent once, the page reads again, and Undo takes it back', async () => {
    h.answer = () => ({ holds: { held: false }, said: { by: 'Fiona Finanza', mine: true } }) as never
    await show(CREDIT_YES.mayAsked)
    await act(async () => {
      press.actions.onYes!()
    })
    expect(h.sent.map((one) => (one as [string])[0])).toEqual(['/shipping/shipments/s1/holds/h1/let-go'])
    expect(h.bar).toMatchObject({ message: 'SH-1 may go.', undone: 'Taken back: SH-1 is on hold again.' })
    expect(reads).toBe(1)
    await act(async () => void (await h.bar!.undo('key-1')))
    expect(h.sent.map((one) => (one as [string])[0]).at(-1)).toBe('/shipping/shipments/s1/holds/h1/let-go/undo')
  })

  it('goods that another hold keeps here are not said to go', async () => {
    h.answer = () => ({ holds: { held: true }, said: { by: 'Fiona Finanza', mine: true } }) as never
    await show(CREDIT_YES.may)
    await act(async () => press.actions.onYes!())
    expect(h.bar!.message).toBe('Your yes is in, but SH-1 is on hold for another reason too.')
  })

  it('somebody else pressed in the same moment: it says whose yes it is, and offers no Undo of it; the credit alone is said too', async () => {
    h.answer = () => ({ holds: { held: false, holds: [] }, said: { by: 'Otto Demo', mine: false } }) as never
    await show(CREDIT_YES.may)
    await act(async () => press.actions.onYes!())
    expect([h.said, h.bar, press.state.problem]).toEqual([['Otto Demo said yes already: SH-1 may go.'], null, null])
    h.answer = () => ({ holds: { held: false, holds: [] }, said: null }) as never
    await act(async () => press.actions.onYes!())
    expect(h.said.at(-1)).toBe('SH-1 may go: the credit is fine again.')
  })

  it('goods that still wait are never said to go: another hold keeps them, or more pieces came on in this moment', async () => {
    await show(CREDIT_YES.may)
    h.answer = () => ({ holds: { held: true, holds: [{ inForce: true, yes: null }] }, said: { by: 'Otto Demo', mine: false } }) as never
    await act(async () => press.actions.onYes!())
    expect(h.said.at(-1)).toBe('Otto Demo said yes already, but SH-1 is on hold for another reason too.')
    h.answer = () => ({ holds: { held: true, holds: [{ inForce: true, yes: null }] }, said: null }) as never
    await act(async () => press.actions.onYes!())
    expect(h.said.at(-1)).toBe('The credit is fine again, but SH-1 is on hold for another reason too.')
    h.answer = () => ({ holds: { held: true, holds: [{ inForce: true, yes: { added: 5 } }] }, said: null }) as never
    await act(async () => press.actions.onYes!())
    expect(h.said.at(-1)).toBe('5 pieces were added after the yes: they need a new one.')
    expect(h.bar).toBeNull()
  })

  it('the press sends the pieces the page shows; others by then: it says so, and the page reads again', async () => {
    h.answer = refused('refusal/CHANGED')
    await show(CREDIT_YES.may)
    await act(async () => press.actions.onYes!())
    expect(h.sent).toEqual([['/shipping/shipments/s1/holds/h1/let-go', { seen: 'line-1|M=6' }]])
    expect(press.state.problem).toBe('Pieces came or went since you read this. Here is how it stands now.')
    expect(reads).toBe(1)
  })

  it('Undo says how many parts had left already', async () => {
    h.answer = (path) => (path.endsWith('/undo') ? { holds: { held: true }, left: 1 } : { holds: { held: false }, said: { by: 'Fiona Finanza', mine: true } })
    await show(CREDIT_YES.may)
    await act(async () => press.actions.onYes!())
    await act(async () => void (await h.bar!.undo('key-1')))
    expect(h.said).toEqual(['1 part of it had left already: it does not come back.'])
  })

  it('the ways that are open to one person alone hang on their own rights', async () => {
    await show(CREDIT_YES.alone)
    expect(press.state.ways).toEqual({ limit: '/w/SCA/sales/customers/p1?tab=money', second: '/w/SCA/admin/users?new=invite' })
    h.rights = []
    await show({ ...CREDIT_YES.alone, raiseLimitOf: null })
    expect(press.state.ways).toEqual({ limit: null, second: null })
  })

  it('a refusal is said beside the button in the reader’s words, and who can say yes is read again', async () => {
    h.answer = refused('refusal/NOT_YOUR_YES') as never
    await show(CREDIT_YES.may)
    await act(async () => press.actions.onYes!())
    expect([press.state.problem, h.bar, reads]).toEqual(['You cannot say yes to these goods. Here is who can.', null, 1])
    expect([creditProblem(new Error('network')), creditProblem(new ApiError('conflict', 409, 'conflict', 'x', 'r', [{ path: 'credit/NOBODY', message: 'x' }] as never))]).toEqual(['refusal.failed', 'refusal.NOBODY'])
  })

  it('asking is one press and no word; after a no the window that wants a word opens, and nothing is sent', async () => {
    h.answer = () => ({ answer: 'ASKED' }) as never
    await show(CREDIT_YES.toAsk)
    await act(async () => press.actions.onAsk!())
    expect(h.sent).toEqual([['/shipping/shipments/s1/ask-credit', {}]])
    expect(h.said).toEqual(['The yes for SH-1 is asked.'])
    await show(CREDIT_YES.no)
    await act(async () => press.actions.onAsk!())
    expect(h.sent).toHaveLength(1)
    expect(h.asks).toEqual([[{ id: 's1', number: 'SH-1', customer: 'Seed Racing', no: CREDIT_YES.no.no }]])
  })

  it('pieces added after the yes are said with the press, whichever reading arrives; fewer pieces and readings nobody pressed for say nothing', async () => {
    let pressed: (before: number) => void = () => {}
    const Added = ({ reading, added }: { reading: object; added: number | null }) => {
      pressed = useAddedWord(reading, added)
      return null
    }
    const read = (added: number | null) =>
      act(async () => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', CREDIT_NS]) }, createElement(Added, { reading: {}, added }))))
    await read(null)
    await read(1) // somebody else's piece, read live
    expect(h.said).toEqual([])
    pressed(1)
    await read(2) // a live reading that overtook the press's own
    await read(2)
    expect(h.said).toEqual(['2 pieces were added after the yes: they need a new one.'])
    pressed(2)
    await read(1)
    pressed(1)
    await read(null)
    expect(h.said).toHaveLength(1)
  })
})

describe('what moves a yes over the credit limit', () => {
  it('every step of such a request, and no other', () => {
    const moved = (type: string, kind: string) => movesCredit({ type, fields: { kind } })
    expect(['approval.requested', 'approval.decided', 'approval.withdrawn'].map((type) => moved(type, 'CREDIT_OVERRIDE'))).toEqual([true, true, true])
    expect([moved('approval.decided', 'DISCOUNT'), moved('shipment.hold_placed', 'CREDIT_OVERRIDE'), movesCredit({ type: 'approval.decided', fields: {} })]).toEqual([false, false, false])
  })
})
