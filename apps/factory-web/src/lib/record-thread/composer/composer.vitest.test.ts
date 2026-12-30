import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { BRAND_ALPHA, BRAND_BETA } from '../../testing/two-brands'
import { scanText } from '../../testing/brand-scan'
import { OFFICE_PEOPLE } from '../demo-data'
import { everyCase, leftKeys, render, textOf } from '../parts/testing'
import { designScreen } from './fixtures'
import { boxState, composerModes, draftForAudience, floorOffered, floorTooLong, heldReason, keyMode, mentionsOf, startDraft, switchMode, type ComposerContext, type ComposerDraft } from './model'
// B-TH-236 / B-TH-237
import { floorLocked, sendKey, toCustomer, trayModeOf } from './model'
import { replyAudienceOf, swapNumbers, withSavedReply } from './model' // th-backend-g step 1
import { aboutOf, aboutRefOf, aboutWords, bodyWithAbout, OFFICE_ONLY_ABOUT, withAbout, withoutAbout } from './model' // F-SA-265
import { Composer } from './view/Composer'

// The made-up days below are of this year for the page: it adds the year to a day of another one, so its clock stands on their December.
beforeAll(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-17T10:00:00Z') }))
afterAll(() => void vi.useRealTimers())

/** B-TH-205 — the composer's audience switch (T5): starts on Office note, the switch keeps the text, the floor tick, every state. */

const ORDER: ComposerContext = { recordType: 'SalesOrder', recordLabel: 'SO-2026-0101', party: { name: BRAND_ALPHA.tradeName }, can: { post: true, email: true, manage: false }, people: OFFICE_PEOPLE }
const draft = (more: Partial<ComposerDraft> = {}): ComposerDraft => ({ mode: 'note', body: '', forFloor: false, ...more })
const composer = (context: ComposerContext, value: ComposerDraft, locale: 'en' | 'it' = 'en') => render(createElement(Composer, { context, draft: value, onDraft: () => undefined, onSend: () => undefined }), locale)

describe('starts on Office note, safe by default (P3)', () => {
  it('every visit starts on the note; one who may only send mail starts on the reply', () => {
    expect(startDraft(ORDER)).toEqual({ mode: 'note', body: '', forFloor: false })
    expect(startDraft({ ...ORDER, can: { post: false, email: true, manage: false } }).mode).toBe('reply')
  })

  // tw- fx2 (walk G-15): without a customer the one audience chip says it ("Office note", no menu) — no extra line under the box.
  it('the reply needs a customer and email.send; without a customer the note only, said by the chip', () => {
    expect(composerModes(ORDER)).toEqual(['note', 'reply'])
    expect(composerModes({ ...ORDER, can: { ...ORDER.can, email: false } })).toEqual(['note'])
    expect(composerModes({ ...ORDER, party: null })).toEqual(['note'])
    // No customer: the office's tab is pressed and no customer's tab is there.
    const alone = composer({ ...ORDER, party: null }, draft())
    expect(alone).toContain('class="fw-rt-cx-tab is-yellow" aria-pressed="true"')
    expect(alone).not.toContain('is-emerald')
    expect(textOf(alone)).toContain('Office only')
    expect(textOf(composer({ ...ORDER, recordType: 'Quote', party: null }, draft()))).toContain('Office only')
    expect(composer({ ...ORDER, recordType: 'Quote', party: null }, draft())).toContain('class="fw-rt-cx-tab is-yellow is-alone"') // one reader: its name, no button
    expect(textOf(alone)).not.toContain('This record has no customer: notes only.')
  })

  it('a record about one person (a rider’s measurements): a note or an e-mail, and the line says why there is no chat with the customer', () => {
    const measures: ComposerContext = { ...ORDER, recordType: 'MeasurementProfile', byMailOnly: { before: false } }
    expect(composerModes(measures)).toEqual(['note', 'reply'])
    for (const mode of ['note', 'reply'] as const) expect(textOf(composer(measures, draft({ mode })))).toContain('Measurements are about one person')
    expect(textOf(composer(measures, draft()))).not.toContain('was never shown to them')
    expect(textOf(composer({ ...measures, byMailOnly: { before: true } }, draft()))).toContain('what was shared here before was never shown to them')
    expect(textOf(composer(measures, draft(), 'it'))).toContain('Le misure riguardano una persona sola')
    expect(textOf(composer(ORDER, draft()))).not.toContain('Measurements are about one person')
  })

  it('“Reply to <customer>” names only this record’s customer (W20)', () => {
    const text = textOf(composer(ORDER, draft()))
    expect(text).toContain('Office only')
    expect(text).toContain('Add note')
    // tw- W2.3: the audiences are the chip's rows (a closed menu on the server render); the reply names this record's customer.
    expect(composerModes(ORDER)).toEqual(['note', 'reply'])
    // The customer's tab carries the customer's own name, and is pressed.
    const reply = composer(ORDER, draft({ mode: 'reply' }))
    expect(reply).toMatch(new RegExp(`class="fw-rt-cx-tab is-emerald is-name" aria-pressed="true"[^>]*>.*?${BRAND_ALPHA.tradeName}`))
    expect(reply).toContain(`aria-label="Reply to ${BRAND_ALPHA.tradeName}"`)
    const beta = textOf(composer({ ...ORDER, recordLabel: BRAND_BETA.numbers.order, party: { name: BRAND_BETA.tradeName } }, draft({ mode: 'reply' })))
    expect(beta).toContain(`Send to ${BRAND_BETA.tradeName}`)
    expect(scanText(beta, BRAND_ALPHA)).toEqual([])
  })

  it('who reads it is always whole words: only the customer’s name may get shorter, whole in the hint and for a screen reader', () => {
    const LONG = 'Seed Brand Golden Eagle Racing Associates' // 41 letters
    for (const locale of ['en', 'it'] as const) {
      const html = composer({ ...ORDER, party: { name: LONG } }, draft({ mode: 'reply' }), locale)
      const tabs = [...html.matchAll(/<button[^>]*class="(fw-rt-cx-tab[^"]*)"[^>]*>(.*?)<\/button>/g)].map((match) => ({ look: match[1]!, inside: match[2]!, whole: match[0]! }))
      expect(tabs).toHaveLength(3)
      expect(tabs.map((tab) => tab.look.includes('is-name'))).toEqual([true, false, false])
      expect(tabs[0]!.inside).toContain(`<span class="fw-rt-cx-tab-name">${LONG}</span>`)
      expect(tabs[0]!.whole).toContain(`title="${LONG}"`)
      expect(tabs[1]!.inside).toContain(`<span class="fw-rt-cx-tab-w">${locale === 'it' ? 'Solo ufficio' : 'Office only'}</span>`)
      expect(tabs[2]!.inside).toContain(`<span class="fw-rt-cx-tab-w">${locale === 'it' ? 'Reparto' : 'Floor'}</span>`)
    }
    // What stands behind the name says who reads it too: it never goes with the name.
    const tab = { id: 'customer', tone: 'emerald' as const, icon: null, pressed: true, onPick: () => undefined, label: `${LONG} and the floor`, name: LONG }
    expect(render(createElement(ReaderTabs, { label: 'Who reads it', tabs: [tab, { ...tab, id: 'office', label: 'Office only', name: undefined }] }))).toContain(`<span class="fw-rt-cx-tab-name">${LONG}</span><span> and the floor</span>`)
    const css = readFileSync(new URL('./composer.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-rt-cx-tab \{\s*flex: none;/)
    expect(css).toMatch(/\.fw-rt-cx-tab\.is-name \{\s*flex: 0 1 auto;/)
  })

  // tw- W2.3 (10-design §10): the audience chip takes the audience's colour and says it; Send (an arrow) names it for a screen reader.
  it('the whole box takes the reader’s colour: the tab and the shape under it, its word, and Send names it', () => {
    expect(composer(ORDER, draft())).toContain('data-mode="note"')
    expect(composer(ORDER, draft())).toContain('class="fw-rt-cx-tab is-yellow" aria-pressed="true"')
    expect(composer(ORDER, draft())).toContain('class="fw-rt-cx-reader is-yellow has-tabs"')
    const reply = composer(ORDER, draft({ mode: 'reply', body: 'Hi' }))
    expect(reply).toContain('data-mode="reply"')
    expect(reply).toContain('class="fw-rt-cx-tab is-emerald is-name" aria-pressed="true"')
    expect(reply).toContain('class="fw-rt-cx-reader is-emerald has-tabs"')
    expect(reply).toContain(`aria-label="Reply to ${BRAND_ALPHA.tradeName}"`)
    expect(reply).toContain(`aria-label="Send to ${BRAND_ALPHA.tradeName}"`)
    expect(textOf(reply)).toContain(`Send to ${BRAND_ALPHA.tradeName}`)
    expect(textOf(composer(ORDER, draft({ body: 'x' }), 'it'))).toContain('Solo ufficio')
    expect(composer(ORDER, draft())).not.toContain('fw-rt-cx-mark')
  })
})

describe('the text survives a switch', () => {
  it('keeps the text; leaving the note takes each @mention out of the mail and names it; the floor tick goes', () => {
    const before = draft({ body: 'Cutting on Thursday. @Bea Esempio please tell the warehouse.', forFloor: true })
    const after = switchMode(before, 'reply', OFFICE_PEOPLE)
    expect(after.draft).toEqual({ mode: 'reply', body: 'Cutting on Thursday. please tell the warehouse.', forFloor: false })
    expect(after.notes).toEqual([{ key: 'switch.mentions', params: { names: '@Bea Esempio' } }])
    expect(switchMode(after.draft, 'note', OFFICE_PEOPLE)).toEqual({ draft: { ...after.draft, mode: 'note' }, notes: [] })
    expect(switchMode(draft({ body: 'Hello' }), 'reply', OFFICE_PEOPLE).draft.body).toBe('Hello')
    // owr-s1-31: in the chat panel a note's @ wrote the first name ("@Bea", the person's word): it goes the same way, said as written.
    const panel = OFFICE_PEOPLE.map((person) => (person.name === 'Bea Esempio' ? { ...person, word: 'Bea' } : person))
    const short = switchMode(draft({ body: 'Cutting on Thursday. @Bea please tell the warehouse.' }), 'reply', panel)
    expect(short.draft.body).toBe('Cutting on Thursday. please tell the warehouse.')
    expect(short.notes).toEqual([{ key: 'switch.mentions', params: { names: '@Bea' } }])
  })

  it('a mention is a colleague’s whole name after @, not an address or part of a word', () => {
    expect(mentionsOf('@alex demo, ok', OFFICE_PEOPLE).map((person) => person.name)).toEqual(['Alex Demo'])
    expect(mentionsOf('mail alex@Alex Demonstration', OFFICE_PEOPLE)).toEqual([])
  })
})

describe('Send waits with its reason', () => {
  it('offline first (the text stays), then sending, a prospect, an empty message, too long; files alone may go', () => {
    expect(heldReason(draft({ body: 'x' }), { ...ORDER, offline: true })).toEqual({ key: 'held.offline' })
    expect(heldReason(draft({ body: 'x' }), ORDER, { sending: true })).toEqual({ key: 'held.sending' })
    expect(heldReason(draft({ mode: 'reply', body: 'x' }), { party: null, prospect: { name: 'Nova' } })).toEqual({ key: 'held.prospect' })
    expect(heldReason(draft(), ORDER)).toEqual({ key: 'held.empty' })
    expect(heldReason(draft(), ORDER, { hasFiles: true })).toBeNull()
    expect(heldReason(draft({ body: 'x'.repeat(20_003) }), ORDER)).toEqual({ key: 'held.tooLong', params: { count: 3 } })
    expect(textOf(composer({ ...ORDER, offline: true }, draft({ body: 'x' })))).toContain('You are offline · your text stays on this device')
  })
})

describe('held box states and the floor', () => {
  it('closed replaces the box (Reopen for who manages threads); no right says why', () => {
    expect(boxState({ ...ORDER, closed: { by: 'Bea Esempio', at: '2026-11-12T15:00:00Z' } })).toBe('closed')
    const closed = textOf(render(createElement(Composer, { context: { ...ORDER, can: { ...ORDER.can, manage: true }, closed: { by: 'Bea Esempio', at: '2026-11-12T15:00:00Z' } }, draft: draft(), now: '2026-11-17T10:00:00Z', onDraft: () => undefined, onSend: () => undefined, onReopen: () => undefined })))
    // tw- W2.3: one line — "Closed by Bea Esempio, 12 Nov · Reopen".
    expect(closed).toContain('Closed by Bea Esempio, 12 Nov')
    expect(closed).toContain('Reopen')
    expect(closed).not.toContain('The customer cannot write here')
    expect(boxState({ ...ORDER, can: { post: false, email: false, manage: false } })).toBe('noRight')
    expect(textOf(composer({ ...ORDER, can: { post: false, email: false, manage: false } }, draft()))).toContain('You can read this thread; writing in it needs another role.')
  })

  it('“For the floor” on a work order’s note only, off by default; the line says the floor’s rules', () => {
    expect(floorOffered({ recordType: 'WorkOrder' }, 'note')).toBe(true)
    expect(floorOffered({ recordType: 'WorkOrder' }, 'reply')).toBe(false)
    expect(floorOffered({ recordType: 'SalesOrder' }, 'note')).toBe(false)
    // The floor is a reader of its own: the third tab on an order's chat (and on a work order's), never a row of the "+".
    expect(composer(ORDER, draft())).toContain('class="fw-rt-cx-tab is-orange" aria-pressed="false"')
    const wo = { ...ORDER, recordType: 'WorkOrder', recordLabel: 'WO-2026-0311', party: null }
    expect(textOf(composer(wo, draft()))).toMatch(/Office only.*Floor/)
    expect(composer(wo, draft())).toContain('placeholder="Write to the office…"')
    const on = composer(wo, draft({ forFloor: true }))
    expect(on).toContain('class="fw-rt-cx-tab is-orange" aria-pressed="true"')
    expect(on).toContain('class="fw-rt-cx-reader is-orange has-tabs"')
    expect(on).toContain('placeholder="Write to the floor. No prices."')
    expect(on).toContain('aria-label="To the floor"') // the box never calls a message for the floor an office note
    const source = readFileSync(new URL('./view/Composer.tsx', import.meta.url), 'utf8')
    expect(source).toContain("t('floor.on', { record: context.recordLabel, limit: FLOOR_TEXT })")
    expect(source).not.toContain("{ id: 'floor', label: t('floor.label')")
    expect(floorTooLong(draft({ forFloor: true, body: 'x'.repeat(1001) }))).toBe(true)
  })

  it('R and N switch from outside the box; inside a field they type', () => {
    expect(keyMode('r', ['note', 'reply'], false)).toBe('reply')
    expect(keyMode('N', ['note', 'reply'], false)).toBe('note')
    expect(keyMode('r', ['note'], false)).toBeNull()
    expect(keyMode('r', ['note', 'reply'], true)).toBeNull()
  })
})

describe('SCR-006-composer in both languages', () => {
  it('every case draws, with no message key left on screen', () => {
    for (const [locale, id, html] of everyCase(designScreen)) expect(leftKeys(html, ['mode', 'mark', 'placeholder', 'send', 'live', 'held', 'box', 'prospect', 'switch', 'floor', 'drop', 'leave']), `${locale} ${id}`).toEqual([])
  })

  it('the brand wall: Brand Beta’s copy names only Brand Beta (B-TH-203)', () => {
    for (const [, id, html] of everyCase(designScreen)) if (id === 'brand-beta') expect(scanText(textOf(html), BRAND_ALPHA)).toEqual([])
  })
})

// ---- B-TH-237 (B-TH-044): reply in the portal without e-mail; B-TH-236: Reply / Correct links, the amount, the floor's price check.
describe('B-TH-237: “In the portal only” — offered by the customer’s portal, the default stays Office note', () => {
  const PORTAL: ComposerContext = { ...ORDER, portal: true }

  it('the third audience needs a customer, threads.post and the portal offered; every visit still starts on Office note', () => {
    expect(composerModes(PORTAL)).toEqual(['note', 'reply', 'portal'])
    expect(composerModes(ORDER)).toEqual(['note', 'reply'])
    expect(composerModes({ ...PORTAL, party: null })).toEqual(['note'])
    expect(composerModes({ ...PORTAL, can: { ...PORTAL.can, email: false } })).toEqual(['note', 'portal'])
    expect(composerModes({ ...PORTAL, can: { ...PORTAL.can, post: false } })).toEqual(['reply'])
    expect(startDraft(PORTAL).mode).toBe('note')
    // owr-s1-13 (look r8; prototype core.js defaultUI `thread:'customer'`): in the chat panel the box starts on "Customer sees it" —
    // the portal when offered; never the e-mail (without the portal: Office note); one who may only mail: the reply, as before.
    expect(startDraft(PORTAL, { chat: true })).toEqual({ mode: 'portal', body: '', forFloor: false })
    expect(startDraft(ORDER, { chat: true }).mode).toBe('note')
    expect(startDraft({ ...PORTAL, party: null }, { chat: true }).mode).toBe('note')
    expect(startDraft({ ...ORDER, can: { post: false, email: true, manage: false } }, { chat: true }).mode).toBe('reply')
    expect(toCustomer('portal')).toBe(true)
    expect(toCustomer('note')).toBe(false)
  })

  it('where nobody of the customer signs in and mail can go, what is written for them begins as an e-mail; the portal stays a choice', () => {
    const first: ComposerContext = { ...PORTAL, byMailFirst: true }
    expect(startDraft(first, { chat: true }).mode).toBe('reply')
    expect(composerModes(first)).toEqual(['note', 'reply', 'portal'])
    // Every other visit starts where it did, and so does who may send no mail.
    expect(startDraft(first).mode).toBe('note')
    expect(startDraft({ ...first, can: { ...first.can, email: false } }, { chat: true }).mode).toBe('portal')
    expect(startDraft({ ...first, party: null }, { chat: true }).mode).toBe('note')
    // The customer's tab leads there too, with the words; who chose the portal keeps it.
    expect(draftForAudience(draft({ body: 'Hello.' }), 'customer', ['note', 'reply', 'portal'], OFFICE_PEOPLE, true, true).draft).toMatchObject({ mode: 'reply', body: 'Hello.' })
    expect(draftForAudience(draft({ mode: 'portal' }), 'customer', ['note', 'reply', 'portal'], OFFICE_PEOPLE, true, true).draft.mode).toBe('portal')
  })

  it('the portal box: blue, no To or Cc, its line names the customer’s mail setting, Send names the customer (W08, W20)', () => {
    const html = composer(PORTAL, draft({ mode: 'portal', body: 'Yes, both sizes.' }))
    expect(html).toContain('data-mode="portal"')
    const text = textOf(html)
    // No sentence under the box: the tab is the customer's name, and the box says its way for a screen reader.
    expect(html).toContain('role="group" aria-label="Who reads what you write"')
    expect(html).toContain(`placeholder="Write to ${BRAND_ALPHA.tradeName}…"`)
    expect(html).toContain('aria-label="In the portal"')
    expect(text).not.toContain('their mail setting decides when they hear of it')
    expect(text).toContain(`Post to ${BRAND_ALPHA.tradeName}`)
    expect(sendKey('portal')).toBe('send.portal')
    expect(textOf(composer(PORTAL, draft({ mode: 'portal', body: 'x' }), 'it'))).toContain(`Pubblica per ${BRAND_ALPHA.tradeName}`)
    const beta = textOf(composer({ ...PORTAL, recordLabel: BRAND_BETA.numbers.order, party: { name: BRAND_BETA.tradeName } }, draft({ mode: 'portal', body: 'x' })))
    expect(scanText(beta, BRAND_ALPHA)).toEqual([])
  })

  it('switching to the portal keeps the text, takes mentions and the amount out (said), drops the floor tick', () => {
    const after = switchMode(draft({ body: '@Bea Esempio the price is set.', amount: '10', forFloor: true }), 'portal', OFFICE_PEOPLE)
    expect(after.draft).toEqual({ mode: 'portal', body: 'the price is set.', forFloor: false })
    expect(after.notes.map((note) => note.key)).toEqual(['switch.mentions', 'switch.amount'])
    expect(heldReason(draft({ mode: 'portal', body: 'x' }), { party: null, prospect: { name: 'Nova' } })).toEqual({ key: 'held.prospect' })
  })
})

describe('B-TH-236: what the message answers or corrects, the amount, the floor’s price check', () => {
  const REPLY = { kind: 'reply' as const, messageId: 'm-1', who: 'Anna Alfieri', at: '2026-11-17T09:41:00.000Z' }
  const FIX = { kind: 'correct' as const, messageId: 'm-2', who: null, at: '2026-11-17T08:12:00.000Z', way: 'reply' as const }

  it('the box names the message: “Replying to Anna Alfieri, 17 Nov” or “Correcting your mail of 09:12”, with ×', () => {
    // tw- W2.3: ONE bar above the box — the reply (the name, one line, ×; its full words for a screen reader) or the correction.
    const replying = composer({ ...ORDER, portal: true }, draft({ mode: 'portal', link: REPLY }), 'en')
    expect(replying).toContain('aria-label="Replying to Anna Alfieri, 17 Nov"')
    expect(textOf(replying)).toContain('Anna Alfieri')
    expect(replying).toContain('aria-label="Not a reply to that message any more"')
    const fix = textOf(composer(ORDER, draft({ mode: 'reply', body: 'Thursday.', link: FIX })))
    expect(fix).toContain('Correcting your email of 09:12')
    expect(textOf(composer(ORDER, draft({ mode: 'reply', body: 'x', link: FIX }), 'it'))).toContain('Correggi la tua email delle 09:12')
  })

  it('a reply link survives a switch; a correction keeps its way — leaving it lets the correction go (said)', () => {
    expect(switchMode(draft({ mode: 'reply', body: 'x', link: REPLY }), 'note', OFFICE_PEOPLE).draft.link).toEqual(REPLY)
    expect(switchMode(draft({ mode: 'note', body: 'x', link: REPLY }), 'portal', OFFICE_PEOPLE).draft.link).toEqual(REPLY)
    const left = switchMode(draft({ mode: 'reply', body: 'x', link: FIX }), 'note', OFFICE_PEOPLE)
    expect(left.draft.link).toBeUndefined()
    expect(left.notes).toEqual([{ key: 'switch.correction' }])
  })

  it('the floor tick of a correction of a floor note is on and stays on', () => {
    const wo = { ...ORDER, recordType: 'WorkOrder', recordLabel: 'WO-2026-0311', party: null }
    const fixFloor = draft({ body: 'Black mesh.', forFloor: true, link: { kind: 'correct', messageId: 'm-3', who: null, at: '2026-11-17T08:30:00.000Z', way: 'note', forFloor: true } })
    expect(floorLocked(fixFloor)).toBe(true)
    expect(floorLocked(draft())).toBe(false)
    const html = composer(wo, fixFloor)
    // The floor's tab is pressed; the others are grey, still reached by the keyboard, and say why.
    expect(textOf(html)).toContain('The note you correct is on the tablets: the correction goes there too.')
    expect(html).toContain('class="fw-rt-cx-tab is-orange" aria-pressed="true"')
    expect(html).toMatch(/class="fw-rt-cx-tab is-yellow" aria-pressed="false" aria-disabled="true" title="The note you correct/)
    expect(html).not.toContain('fw-rt-cx-chip-x')
  })

  it('the amount field: on an office note for a price reader only; Send is held while it is not a number or with “For the floor”', () => {
    const priced = { ...ORDER, can: { ...ORDER.can, price: true } }
    // tw- W2.3: "Amount" is a row of the "+" (the composer's own rows after the files'), for a price reader on an office note only.
    const rows = (context: ComposerContext, value: ComposerDraft) => textOf(render(createElement(Composer, { context, draft: value, onDraft: () => undefined, onSend: () => undefined, plus: (more) => createElement('i', null, more.map((row) => String(row.label)).join(' | ')) })))
    expect(rows(priced, draft({ body: 'x' }))).toContain('Amount')
    expect(rows(ORDER, draft({ body: 'x' }))).not.toContain('Amount')
    expect(rows(priced, draft({ mode: 'reply', body: 'x' }))).not.toContain('Amount')
    expect(heldReason(draft({ body: 'x', amount: '12,50' }), ORDER)).toBeNull()
    expect(heldReason(draft({ body: 'x', amount: 'twelve' }), ORDER)).toEqual({ key: 'held.amount' })
    expect(heldReason(draft({ body: 'x', amount: '12', forFloor: true }), ORDER)).toEqual({ key: 'held.amountFloor' })
    expect(heldReason(draft({ body: 'x', amount: '' }), ORDER)).toBeNull()
  })

  it('W08/W34: a floor note whose words look like a price is held, naming what looked like one; an office note may say prices', () => {
    expect(heldReason(draft({ body: 'Lining at € 4,50 a metre.', forFloor: true }), ORDER)).toEqual({ key: 'held.floorPrice', params: { found: '€ 4,50' } })
    expect(heldReason(draft({ body: 'prezzo 12 al metro', forFloor: true }), ORDER)?.key).toBe('held.floorPrice')
    expect(heldReason(draft({ body: 'Lining at € 4,50 a metre.' }), ORDER)).toBeNull()
    expect(heldReason(draft({ body: 'Cut 40 pieces, total 120.', forFloor: true }), ORDER)).toBeNull()
    const wo = { ...ORDER, recordType: 'WorkOrder', recordLabel: 'WO-2026-0311', party: null }
    expect(textOf(composer(wo, draft({ body: 'Lining at € 4,50 a metre.', forFloor: true })))).toContain('“€ 4,50” looks like a price. The floor never reads prices.')
    // The way out stands beside it: the same words to the office.
    expect(textOf(composer(wo, draft({ body: 'Lining at € 4,50 a metre.', forFloor: true })))).toContain('To the office')
  })

  it('the new cases draw with no key left on screen, in both languages', () => {
    for (const [locale, id, html] of everyCase(designScreen)) expect(leftKeys(html, ['mode', 'mark', 'placeholder', 'send', 'live', 'held', 'portal', 'link', 'switch', 'floor', 'drop', 'amount']), `${locale} ${id}`).toEqual([])
    expect(designScreen.cases.map((item) => item.id)).toEqual(expect.arrayContaining(['portal', 'replying', 'correcting', 'amount', 'floor-price', 'correct-floor']))
  })
})
// ---- end B-TH-236 / B-TH-237

// ---- B-TH-287 (B-TH-092; T5-F10, T8-F07; wall W08): the composer's draft on the server — what a save sends, what a read restores ----
import { draftFromServer, draftToSave, newerCopy, savedKey, worthKeeping, type ServerDraftIn } from './server-draft'
import type { DraftFile } from '../attachments/model'
import { CATALOGUE } from '../../i18n/messages'

describe('B-TH-287 — the draft on the server', () => {
  const done = (id: string, audience: 'OFFICE' | 'PARTY'): DraftFile => ({ key: `k-${id}`, name: `${id}.pdf`, sizeBytes: 10, contentType: 'application/pdf', source: 'device', phase: 'done', fileId: id, audience })
  const parts = (over: Partial<Parameters<typeof draftToSave>[0]> = {}) => ({ draft: { mode: 'note' as const, body: 'Check the collar', forFloor: false }, to: [], cc: [], subject: '', files: [], ...over })
  const server = (over: Partial<ServerDraftIn> = {}): ServerDraftIn => ({ audience: 'OFFICE', body: 'Kept words', fields: { mode: 'note' }, attachments: [], savedAt: '2026-11-17T09:42:00.000Z', version: 3, ...over })

  it('an office note saves as OFFICE with its words; nothing names a person or a party (the API takes the person from the session)', () => {
    const save = draftToSave(parts())!
    expect(save).toMatchObject({ audience: 'OFFICE', body: 'Check the collar', attachments: [] })
    expect(JSON.stringify(save)).not.toMatch(/userId|partyId|personId/)
  })

  it('a reply saves as PARTNER with its subject, To and Cc; files that went up keep their audience; a file on its way is not kept', () => {
    const save = draftToSave(
      parts({
        draft: { mode: 'reply', body: 'Hello', forFloor: false },
        to: [{ address: 'buyer@example.com', name: null, kind: 'PARTY', organisation: null }],
        cc: [{ address: 'cc@example.com', name: null, kind: null, organisation: null }],
        subject: 'SO-2026-0142',
        files: [done('f-1', 'PARTY'), { ...done('f-2', 'OFFICE'), phase: 'uploading' }],
      }),
    )!
    expect(save.audience).toBe('PARTNER')
    expect(save.fields).toMatchObject({ mode: 'reply', subject: 'SO-2026-0142', to: ['buyer@example.com'], cc: ['cc@example.com'], fileAudiences: { 'f-1': 'PARTY' } })
    expect(save.attachments).toEqual(['f-1'])
  })

  it('an empty box keeps nothing (the server’s draft is discarded); files alone are worth keeping', () => {
    expect(draftToSave(parts({ draft: { mode: 'note', body: '   ', forFloor: false } }))).toBeNull()
    expect(worthKeeping(parts({ draft: { mode: 'note', body: '', forFloor: false }, files: [done('f-1', 'OFFICE')] }))).toBe(true)
  })

  it('a read restores the box for the reader it was written for: the customer in the chat, a reply only to who may still send it, else the office', () => {
    expect(draftFromServer(server(), { reply: true }).draft).toEqual({ mode: 'note', body: 'Kept words', forFloor: false })
    const reply = server({ audience: 'PARTNER', fields: { mode: 'reply', subject: 'S', to: ['Buyer@Example.com'], cc: [] } })
    expect(draftFromServer(reply, { reply: true })).toMatchObject({ mode: 'reply', subject: 'S', to: [{ address: 'buyer@example.com' }] })
    // No right to mail (or no customer any more): the words stay, as an office note, with no recipients.
    expect(draftFromServer(reply, { reply: false })).toMatchObject({ mode: 'note', to: [], subject: '' })
    // Written for the customer: for the customer again in the chat; where the customer is not offered (any more), an office note.
    const customer = server({ audience: 'PARTNER', fields: { mode: 'portal' } })
    expect(draftFromServer(customer, { reply: true, portal: true })).toMatchObject({ mode: 'portal', draft: { mode: 'portal', body: 'Kept words', forFloor: false } })
    expect(draftFromServer(customer, { reply: true, portal: false }).mode).toBe('note')
    expect(draftFromServer(customer, { reply: true }).mode).toBe('note')
    expect(draftFromServer(server({ audience: 'OFFICE', fields: { mode: 'portal' } }), { reply: true, portal: true }).mode).toBe('note')
  })

  it('restores the files the person may still open with their audience; a locked sheet or a file gone stays out', () => {
    const read = draftFromServer(
      server({
        fields: { mode: 'note', fileAudiences: { a: 'PARTY' } },
        attachments: [
          { id: 'a', originalName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1, status: 'AVAILABLE' },
          { id: 'b', originalName: '', contentType: 'application/pdf', sizeBytes: 1, status: 'AVAILABLE', locked: 'MEASUREMENTS' },
          { id: 'c', originalName: 'c.pdf', contentType: 'application/pdf', sizeBytes: 1, status: 'DELETED' },
        ],
      }),
      { reply: true },
    )
    expect(read.files.map((file) => [file.fileId, file.audience, file.phase])).toEqual([['a', 'PARTY', 'done']])
  })

  it('a correction keeps its way; one that went another way is let go', () => {
    const link = { kind: 'correct', messageId: 'm-1', who: null, at: '2026-11-16T09:00:00.000Z', way: 'reply' }
    expect(draftFromServer(server({ audience: 'PARTNER', fields: { mode: 'reply', link } }), { reply: true }).draft.link).toMatchObject({ kind: 'correct', messageId: 'm-1' })
    expect(draftFromServer(server({ audience: 'PARTNER', fields: { mode: 'reply', link } }), { reply: false }).draft.link).toBeUndefined()
  })

  it('keeps the office numbers a saved reply put in a note, so a switch to the customer still swaps them (§0.5)', () => {
    const numbers = [{ office: 'INQ-2026-0042', customer: '#7' }]
    const save = draftToSave(parts({ draft: { mode: 'note', body: 'About INQ-2026-0042', forFloor: false, numbers } }))!
    expect(save.fields.numbers).toEqual(numbers)
    const read = draftFromServer(server({ body: 'About INQ-2026-0042', fields: { mode: 'note', numbers: [...numbers, { office: '', customer: null }, 'junk'] } }), { reply: true })
    expect(read.draft.numbers).toEqual(numbers)
    expect(switchMode(read.draft, 'reply', []).draft.body).toBe('About #7')
  })

  it('on arrival the newer of the device copy and the server’s goes in the box', () => {
    expect(newerCopy(null, null)).toBeNull()
    expect(newerCopy({ savedAt: 1 }, null)).toBe('local')
    expect(newerCopy(null, { savedAt: '2026-11-17T09:42:00.000Z' })).toBe('server')
    expect(newerCopy({ savedAt: Date.parse('2026-11-17T09:43:00.000Z') }, { savedAt: '2026-11-17T09:42:00.000Z' })).toBe('local')
    expect(newerCopy({ savedAt: Date.parse('2026-11-17T09:41:00.000Z') }, { savedAt: '2026-11-17T09:42:00.000Z' })).toBe('server')
    // The same words: the server's copy, with its files and its reader, however late the device wrote them down.
    expect(newerCopy({ savedAt: Date.parse('2026-11-17T09:43:00.000Z'), text: 'Kept words' }, { savedAt: '2026-11-17T09:42:00.000Z', body: 'Kept words' })).toBe('server')
    expect(newerCopy({ savedAt: Date.parse('2026-11-17T09:43:00.000Z'), text: 'Other words' }, { savedAt: '2026-11-17T09:42:00.000Z', body: 'Kept words' })).toBe('local')
  })

  it('the line’s words are keys of record-thread-helpers `draft.*` in it and en', () => {
    for (const saved of [{ state: 'saved', at: 'x' }, { state: 'replaced', at: 'x' }, { state: 'saving' }, { state: 'failed' }, { state: 'offline' }] as const) {
      const key = savedKey(saved)
      for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['record-thread-helpers']?.[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})
// ---- end B-TH-287

// ---- th-backend-g step 1 (threads plan §0.5, counts do not leak; lead's decision) ------------------------------------------------
describe('th-backend-g step 1: a saved reply names the office’s numbers in a note, the customer’s own once it goes to the customer', () => {
  it('fills for who reads it: the office in a note, the customer in a reply or the portal', () => {
    expect(replyAudienceOf('note')).toBe('OFFICE')
    expect(replyAudienceOf('reply')).toBe('CUSTOMER')
    expect(replyAudienceOf('portal')).toBe('CUSTOMER')
  })

  it('a reply filled for a note keeps its numbers; filled for the customer it keeps none (nothing to swap)', () => {
    const numbers = [{ placeholder: 'inquiry.number', office: 'INQ-2026-0042', customer: '#7' }]
    const note = withSavedReply(draft({ body: 'Typed first' }), { body: 'Thank you for INQ-2026-0042.', audience: 'OFFICE', numbers })
    expect(note).toEqual({ mode: 'note', body: 'Typed first\n\nThank you for INQ-2026-0042.', forFloor: false, numbers: [{ office: 'INQ-2026-0042', customer: '#7' }] })
    expect(withSavedReply(draft({ mode: 'reply' }), { body: 'Thank you for #7.', audience: 'CUSTOMER', numbers }).numbers).toBeUndefined()
    // A prospect's number is the same in both forms: nothing to keep.
    expect(withSavedReply(draft(), { body: 'INQ-2026-0043', audience: 'OFFICE', numbers: [{ office: 'INQ-2026-0043', customer: 'INQ-2026-0043' }] }).numbers).toBeUndefined()
  })

  it('switching the note to the customer swaps the office’s numbers for its own and says so; a number it has none for goes', () => {
    const filled = draft({ body: 'Order SO-2026-0101 and request INQ-2026-0042 (not XSO-2026-01011).', numbers: [{ office: 'SO-2026-0101', customer: '#12' }, { office: 'INQ-2026-0042', customer: null }] })
    const { draft: reply, notes } = switchMode(filled, 'reply', OFFICE_PEOPLE)
    expect(reply.body).toBe('Order #12 and request  (not XSO-2026-01011).')
    expect(reply.numbers).toBeUndefined()
    expect(notes).toEqual([{ key: 'switch.numbers', params: { numbers: 'SO-2026-0101 → #12, INQ-2026-0042' } }])
    expect(JSON.stringify(reply)).not.toMatch(/INQ-2026-0042|(?<![A-Z])SO-2026-0101(?!\d)/)
    // Back to a note: nothing is swapped back (the office reads every number).
    expect(switchMode(reply, 'note', OFFICE_PEOPLE).draft.body).toBe(reply.body)
    expect(swapNumbers('No numbers here', [{ office: 'SO-1', customer: '#1' }])).toEqual({ body: 'No numbers here', swapped: [] })
  })
})
// ---- end th-backend-g step 1

// ---- F-SA-282a (sales page plan R7; B-SA-073; the production notes' R-47 rule): a portal text that names another customer of ours ----
import { NAMES_NO_OTHER_CUSTOMER } from '@nexus/factory-domain/production-brand/notes'
import { REPLY_REFUSAL_WORDS } from '@nexus/factory-domain/threads/replies'
import { draftAfter, heldForNamesOther, namesNoOtherCustomerOf, namesOtherAsked, withoutNamesOther } from './model'
import { createTranslator as translatorFor, messagesFor as wordsFor } from '../../i18n/messages'

describe('F-SA-282a: the portal’s hold of a text that names another customer, and the tick “This text names no other customer”', () => {
  const PORTAL: ComposerContext = { ...ORDER, portal: true }
  const HELD = heldForNamesOther(draft({ mode: 'portal', body: 'Same trims as last season.' }))
  const words = (locale: 'en' | 'it') => translatorFor(locale, wordsFor(locale, ['record-thread-composer'])['record-thread-composer']!)

  it('the text comes back held in the portal box: Send waits with the reason until the writer ticks it, then the tick goes with it', () => {
    expect(HELD).toEqual({ mode: 'portal', body: 'Same trims as last season.', forFloor: false, namesOther: true, namesNoOtherCustomer: false })
    expect(namesOtherAsked(HELD)).toBe(true)
    expect(heldReason(HELD, PORTAL)).toEqual({ key: 'held.namesOther' })
    expect(namesNoOtherCustomerOf(HELD)).toBe(false)
    const ticked = draftAfter(HELD, { namesNoOtherCustomer: true })
    expect(heldReason(ticked, PORTAL)).toBeNull()
    expect(namesNoOtherCustomerOf(ticked)).toBe(true)
    // Offline, an empty box and the rest still come first.
    expect(heldReason(HELD, { ...PORTAL, offline: true })).toEqual({ key: 'held.offline' })
    // Nothing asked: nothing held, no tick sent (a first try never carries it).
    expect(heldReason(draft({ mode: 'portal', body: 'x' }), PORTAL)).toBeNull()
    expect(namesNoOtherCustomerOf(draft({ mode: 'portal', body: 'x', namesNoOtherCustomer: true }))).toBe(false)
  })

  it('a change of the words lets the hold and the tick go (the API checks the new words); leaving the portal or a saved reply too', () => {
    const ticked = draftAfter(HELD, { namesNoOtherCustomer: true })
    expect(draftAfter(ticked, { body: 'Same trims as before.' })).toEqual({ mode: 'portal', body: 'Same trims as before.', forFloor: false })
    expect(draftAfter(ticked, { body: ticked.body })).toEqual(ticked)
    expect(switchMode(ticked, 'note', OFFICE_PEOPLE).draft).toEqual({ mode: 'note', body: 'Same trims as last season.', forFloor: false })
    expect(switchMode(ticked, 'reply', OFFICE_PEOPLE).draft).toEqual({ mode: 'reply', body: 'Same trims as last season.', forFloor: false })
    expect(withSavedReply(ticked, { body: 'Kind regards.' })).toEqual({ mode: 'portal', body: 'Same trims as last season.\n\nKind regards.', forFloor: false })
    expect(withoutNamesOther(draft({ body: 'x' }))).toEqual(draft({ body: 'x' }))
    // Only the portal is checked this way: an office note or a mail never shows the tick.
    expect(namesOtherAsked({ ...HELD, mode: 'note' })).toBe(false)
    expect(heldReason({ ...HELD, mode: 'reply' }, PORTAL)).toBeNull()
  })

  it('the box says it in words and shows the tick, in both languages; ticked, Post may go; it never names whom', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = words(locale)
      const held = textOf(composer(PORTAL, HELD, locale))
      expect(held, locale).toContain(t('held.namesOther'))
      expect(held, locale).toContain(t('namesOther.tick'))
      expect(held, locale).toContain(t('namesOther.hint'))
      expect(scanText(held, BRAND_BETA), locale).toEqual([])
      const ticked = composer(PORTAL, draftAfter(HELD, { namesNoOtherCustomer: true }), locale)
      expect(textOf(ticked), locale).not.toContain(t('held.namesOther'))
      expect(ticked, locale).toMatch(/type="checkbox"[^>]*checked=""|checked=""[^>]*type="checkbox"/)
      // Before the API held it there is no tick.
      expect(textOf(composer(PORTAL, draft({ mode: 'portal', body: 'x' }), locale)), locale).not.toContain(t('namesOther.tick'))
    }
  })

  it('one rule, one sentence: the production notes’ words (R-47) and the API’s refusal, never a new synonym', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = words(locale)
      const notes = translatorFor(locale, wordsFor(locale, ['production-notes'])['production-notes']!)
      expect(t('namesOther.tick'), locale).toBe(NAMES_NO_OTHER_CUSTOMER[locale])
      expect(t('namesOther.hint'), locale).toBe(notes('check.namesOtherHint'))
      expect(t('held.namesOther'), locale).toBe(notes('held.namesOther'))
      // The API's sentence, its quotes aside.
      expect(t('held.namesOther').replace(/[“”]/g, '"'), locale).toBe(REPLY_REFUSAL_WORDS.NAMES_OTHER_CUSTOMER[locale])
    }
  })

  it('the design cases draw with no key left on screen, in both languages', () => {
    for (const [locale, id, html] of everyCase(designScreen)) if (id.startsWith('names-other')) expect(leftKeys(html, ['held', 'namesOther', 'portal', 'mark', 'send']), `${locale} ${id}`).toEqual([])
    expect(designScreen.cases.map((item) => item.id)).toEqual(expect.arrayContaining(['names-other', 'names-other-ticked']))
  })
})
// ---- end F-SA-282a

// ---- F-SA-265 (sales page plan N2, N4; picks P2, P9, R10; 10-order-page §6.4; B-SA-061): Discuss — the chip "About: …"
describe('F-SA-265: the chip "About: …" follows the audience', () => {
  const line = { ref: { kind: 'SalesOrderLine' as const, id: 'line-2' }, office: 'SO-2026-0142 · line 2', customer: 'your order · line 2' }
  const deposit = { ref: { kind: 'DepositRequest' as const, id: 'dep-1' }, office: 'SO-2026-0142 · deposit 30 %', customer: 'your order · deposit' }
  const workOrder = { ref: { kind: 'WorkOrder' as const, id: 'wo-1' }, office: 'SO-2026-0142 · WO-2026-0311', customer: 'your order · WO-2026-0311' }
  const planned = { ref: null, office: 'SO-2026-0142 · cut start planned 22 Nov', customer: 'your order · cut start', line: 'About: SO-2026-0142 · cut start planned 22 Nov' }

  it('Discuss opens on Office note with the chip; what was typed stays; the earlier chip is replaced', () => {
    const typed = { ...draft({ mode: 'reply' }), body: 'Can we check this?' }
    const opened = withAbout(typed, line, OFFICE_PEOPLE)
    expect(opened.draft.mode).toBe('note')
    expect(opened.draft.body).toBe('Can we check this?')
    expect(aboutWords(opened.draft)).toBe('SO-2026-0142 · line 2')
    expect(withAbout(opened.draft, deposit, OFFICE_PEOPLE).draft.about?.ref?.kind).toBe('DepositRequest')
    expect(withoutAbout(opened.draft).about).toBeUndefined()
  })

  it('in a reply the customer reads its own words — no office number, no price, no work-order number', () => {
    const note = withAbout(draft(), line, OFFICE_PEOPLE).draft
    const reply = switchMode(note, 'reply', OFFICE_PEOPLE)
    expect(reply.notes).toEqual([])
    expect(aboutWords(reply.draft)).toBe('your order · line 2')
    expect(aboutRefOf(reply.draft)).toEqual({ kind: 'SalesOrderLine', id: 'line-2' })
    expect(aboutWords(switchMode(note, 'portal', OFFICE_PEOPLE).draft)).toBe('your order · line 2')
  })

  it('an office-only chip (a work order; the money rows: deposit, invoice; a part with no reference) drops on Reply, said', () => {
    expect(OFFICE_ONLY_ABOUT.has('WorkOrder')).toBe(true)
    expect(OFFICE_ONLY_ABOUT.has('DepositRequest')).toBe(true)
    expect(OFFICE_ONLY_ABOUT.has('Invoice')).toBe(true)
    expect(OFFICE_ONLY_ABOUT.has('SalesOrderLine')).toBe(false)
    for (const about of [deposit, workOrder, planned]) {
      // Whatever words the row gave, the kind decides: an office-only chip has none for the customer.
      expect(aboutOf(about).customer, about.office).toBeNull()
      const note = withAbout(draft(), about, OFFICE_PEOPLE).draft
      const reply = switchMode(note, 'reply', OFFICE_PEOPLE)
      expect(reply.draft.about, about.office).toBeUndefined()
      expect(reply.notes).toContainEqual({ key: 'switch.about' })
      expect(aboutRefOf(reply.draft)).toBeNull()
    }
    // Back on the note the chip is gone (the person discusses the row again for it).
    const back = switchMode(switchMode(withAbout(draft(), workOrder, OFFICE_PEOPLE).draft, 'reply', OFFICE_PEOPLE).draft, 'note', OFFICE_PEOPLE)
    expect(back.draft.about).toBeUndefined()
  })

  it('what is sent: the reference in an office note; a part with no reference as the note\'s first line', () => {
    const note = { ...withAbout(draft(), workOrder, OFFICE_PEOPLE).draft, body: 'Hold the cut.' }
    expect(aboutRefOf(note)).toEqual({ kind: 'WorkOrder', id: 'wo-1' })
    expect(bodyWithAbout(note)).toBe('Hold the cut.')
    const words = { ...withAbout(draft(), planned, OFFICE_PEOPLE).draft, body: 'Move it a day?' }
    expect(aboutRefOf(words)).toBeNull()
    expect(bodyWithAbout(words)).toBe('About: SO-2026-0142 · cut start planned 22 Nov\nMove it a day?')
  })

  it('the box draws the chip with ×, in both languages; the switch note in words', () => {
    const en = textOf(composer(ORDER, withAbout(draft(), line, OFFICE_PEOPLE).draft))
    expect(en).toContain('About: SO-2026-0142 · line 2')
    const it = textOf(composer(ORDER, withAbout(draft(), line, OFFICE_PEOPLE).draft, 'it'))
    expect(it).toContain('Riguardo: SO-2026-0142 · line 2')
    const reply = textOf(composer(ORDER, switchMode(withAbout(draft(), line, OFFICE_PEOPLE).draft, 'reply', OFFICE_PEOPLE).draft))
    expect(reply).toContain('About: your order · line 2')
    expect(reply).not.toContain('SO-2026-0142')
    const html = composer(ORDER, withAbout(draft(), line, OFFICE_PEOPLE).draft)
    expect(html).toContain('aria-label="Remove the reference"')
    const notes = render(createElement(Composer, { context: ORDER, draft: draft({ mode: 'reply' }), notes: [{ key: 'switch.about' }], onDraft: () => undefined, onSend: () => undefined }), 'it')
    expect(textOf(notes)).toContain("Il riferimento resta nelle note d'ufficio")
  })

  it('the container sends it with the note, the portal reply and the mail (never an office-only chip to the customer)', async () => {
    const { readFileSync } = await import('node:fs')
    const hook = readFileSync(new URL('../../../areas/_shared/record-thread/use-record-thread.ts', import.meta.url), 'utf8')
    expect(hook).toContain('const about = aboutRefOf(now.draft)')
    expect(hook).toContain('const noteBody = bodyWithAbout(now.draft)')
    expect(hook).toContain('...linksOf(now.draft.link), ...(about ? { about } : {}) }')
    const api = readFileSync(new URL('../../../areas/_shared/record-thread/api.ts', import.meta.url), 'utf8')
    expect(api.match(/\.\.\.\(input\.about \? \{ about: \{ kind: input\.about\.kind, id: input\.about\.id \} \} : \{\}\), \/\/ F-SA-265/g)?.length).toBe(2)
  })
})
// ---- end F-SA-265

// ---- tw- W1.4 (D4, R4): a reply to an office note starts as an office note; going to the customer drops its quote, said ------------
import { replyWay } from '../card/model'

describe('tw- W1.4 — a reply to an office note never takes its quote to the customer (R4)', () => {
  const NOTE_REPLY = { kind: 'reply' as const, messageId: 'n-1', who: 'Carlo Prova', at: '2026-11-17T09:41:00.000Z', audience: 'note' as const, quote: { name: 'Carlo Prova', tone: 'emerald' as const, line: 'Week 50 works.' } }
  const SHARED_REPLY = { ...NOTE_REPLY, messageId: 't-1', audience: 'shared' as const }

  it('Reply on an office note starts an office note; switching it to the customer drops the quote and says so', () => {
    const note = { id: 'n-1', kind: 'note' as const, channel: 'APP' as const, author: 'Carlo Prova', authorKind: 'USER' as const, at: NOTE_REPLY.at, body: 'Week 50 works.', mentions: [], files: [] }
    expect(replyWay(note, { canReply: true, replyWays: { note: true, email: true, portal: true } })).toBe('note')
    const toMail = switchMode(draft({ body: 'Fine for us.', link: NOTE_REPLY }), 'reply', OFFICE_PEOPLE)
    expect(toMail.draft.link).toBeUndefined()
    expect(toMail.draft.body).toBe('Fine for us.')
    expect(toMail.notes).toEqual([{ key: 'switch.quote' }])
    expect(switchMode(draft({ body: 'x', link: NOTE_REPLY }), 'portal', OFFICE_PEOPLE).draft.link).toBeUndefined()
    // Back to an office note, or a quote of a shared message: the quote stays.
    expect(switchMode(draft({ mode: 'reply', body: 'x', link: NOTE_REPLY }), 'note', OFFICE_PEOPLE).draft.link).toEqual(NOTE_REPLY)
    expect(switchMode(draft({ body: 'x', link: SHARED_REPLY }), 'reply', OFFICE_PEOPLE).draft.link).toEqual(SHARED_REPLY)
    for (const locale of ['en', 'it'] as const) {
      const said = textOf(render(createElement(Composer, { context: ORDER, draft: draft({ mode: 'reply', body: 'x' }), notes: [{ key: 'switch.quote' }], onDraft: () => undefined, onSend: () => undefined }), locale))
      expect(said).toContain(locale === 'en' ? "An office note's quote never goes to the customer: taken off." : "La citazione di una nota d'ufficio non va mai al cliente: tolta.")
    }
  })
})
// ---- end tw- W1.4

// ---- tw- W2.3 (THE THREAD REBUILD; 10-design §10, S9; P0-B2, D5, Z3, P6): the composer in one row ----------------------------------
import { enterSends, hintName, sameFileAsked, sameFileSaid, withoutLink } from './model'
import { ClipMenu } from '../attachments/view/AttachmentTray'

describe('the box at rest: the reader’s tabs, then ONE row — + · the words · the camera · the voice (or Send)', () => {
  const PORTAL: ComposerContext = { ...ORDER, portal: true }
  const HELD = heldForNamesOther(draft({ mode: 'portal', body: 'Same trims as last season.' }))
  const REPLY = { kind: 'reply' as const, messageId: 'm-1', who: 'Anna Alfieri', at: '2026-11-17T09:41:00.000Z' }
  const words = (locale: 'en' | 'it') => translatorFor(locale, wordsFor(locale, ['record-thread-composer'])['record-thread-composer']!)
  it('at rest (Office note): one row, no chips row, no bar, no sentence under the box, no 3-way switch, no mark line', () => {
    const html = composer(ORDER, draft())
    expect(html.match(/class="fw-rt-cx-row"/g)?.length).toBe(1)
    for (const gone of ['fw-rt-cx-chips', 'fw-rt-cx-bar', 'fw-rt-cx-ask', 'nds-seg', 'radiogroup', 'fw-rt-cx-line']) expect(html, gone).not.toContain(gone)
    // The tabs stand on the box; the row is the words and Send.
    expect(html.indexOf('class="fw-rt-cx-tabs"')).toBeLessThan(html.indexOf('class="fw-rt-cx-row"'))
    const row = html.slice(html.indexOf('class="fw-rt-cx-row"'))
    expect(row).not.toContain('fw-rt-cx-tab ')
    expect(row.indexOf('fw-rt-cx-box')).toBeLessThan(row.indexOf('fw-rt-cx-send'))
    expect(html).toContain('placeholder="Write to the office…"')
    expect(composer(ORDER, draft(), 'it')).toContain('placeholder="Scrivi all')
  })

  it('three tabs: the customer by name · Office only · Floor; the customer’s two ways are rows of the "+", the mail’s said on the tab', () => {
    expect(textOf(composer(ORDER, draft()))).toMatch(new RegExp(`${BRAND_ALPHA.tradeName}.*Office only.*Floor`))
    const rows = (value: ComposerDraft) => {
      let said: string[] = []
      render(createElement(Composer, { context: PORTAL, draft: value, onDraft: () => undefined, onSend: () => undefined, plus: (more) => ((said = more.map((row) => String(row.label ?? '—'))), null) }))
      return said
    }
    expect(rows(draft({ mode: 'portal' }))).toEqual(['—', `Reply to ${BRAND_ALPHA.tradeName} by email`, `In ${BRAND_ALPHA.tradeName}’s portal`])
    expect(rows(draft())).toEqual([]) // an office note goes one way
    expect(textOf(composer(PORTAL, draft({ mode: 'reply' })))).toContain(`${BRAND_ALPHA.tradeName} · by email`)
    expect(textOf(composer(PORTAL, draft({ mode: 'portal' })))).not.toContain('by email')
    for (const locale of ['en', 'it'] as const) {
      const t = words(locale)
      expect(t('modeMenu.reply', { party: 'Brand Alpha' })).toBe(locale === 'en' ? 'Reply to Brand Alpha by email' : 'Rispondi a Brand Alpha via email')
      expect(t('modeMenu.portal', { party: 'Brand Alpha' })).toBe(locale === 'en' ? 'In Brand Alpha’s portal' : 'Nel portale di Brand Alpha')
    }
  })

  it('the "+" holds the files’ rows then Saved replies · Amount · For the floor; a row without its right says why, nothing else', () => {
    const html = render(createElement(ClipMenu, { canUpload: true, canPick: true, onFiles: () => undefined, onPick: () => undefined, more: [{ id: 'amount', label: 'Amount' }] }))
    expect(html).toContain('aria-label="More: a file, a photo, from this record"')
    expect(html).toContain('lucide-plus')
    const tray = readFileSync(new URL('../attachments/view/AttachmentTray.tsx', import.meta.url), 'utf8')
    expect(tray).not.toContain("t('clip.photoHint')")
    expect(tray).not.toContain("t('clip.sheetHint')")
    expect(tray).toContain("...(more.length > 0 ? [{ id: 'more-sep', separator: true }, ...more] : [])")
  })

  it('a chips row only when a chip is on: Follow up on a message to the customer, the Amount, For the floor, About', () => {
    const reply = render(createElement(Composer, { context: ORDER, draft: draft({ mode: 'reply', body: 'x' }), followUp: createElement('b', null, 'FOLLOW'), onDraft: () => undefined, onSend: () => undefined }))
    const chipsRow = reply.slice(reply.indexOf('<div class="fw-rt-cx-chips">'), reply.indexOf('class="fw-rt-cx-row"'))
    expect(chipsRow).toContain('<b>FOLLOW</b>')
    expect(render(createElement(Composer, { context: ORDER, draft: draft({ body: 'x' }), followUp: createElement('b', null, 'FOLLOW'), onDraft: () => undefined, onSend: () => undefined }))).not.toContain('FOLLOW')
  })

  it('D5 / Z3: Enter sends in one thread, Shift+Enter is a new line; Reply to N never sends on Enter (⌘/Ctrl+Enter there)', () => {
    expect(enterSends(ORDER)).toBe(true)
    expect(enterSends({ ...ORDER, many: true })).toBe(false)
    // pt-w1 W1.2: the ONE key rule both doors run lives in ComposerRow (composerKeys); the office hands it its own enterSends.
    const row = readFileSync(new URL('./view/ComposerRow.tsx', import.meta.url), 'utf8')
    expect(row).toContain("if (event.key === 'Enter' && !event.shiftKey && !event.altKey && (enterSends || event.metaKey || event.ctrlKey)) {")
    expect(row).toContain('if (event.nativeEvent.isComposing) return')
    expect(readFileSync(new URL('./view/Composer.tsx', import.meta.url), 'utf8')).toContain('{ enterSends: enterSends(context), body: draft.body },')
    // The @ list takes its own Enter first (it inserts the colleague; the message does not go).
    const mention = readFileSync(new URL('../helpers/view/MentionInput.tsx', import.meta.url), 'utf8')
    expect(mention.indexOf("if ((event.key === 'Enter' || event.key === 'Tab')")).toBeLessThan(mention.indexOf('onKeyDown?.(event)'))
  })

  it('P0-B2: ONE height rule for the box, owned by composer.css — one line at rest, never 0 px, about 8 lines at most', () => {
    const css = readFileSync(new URL('./composer.css', import.meta.url), 'utf8')
    // Stronger than the DS's own `.nds-textarea { min-height: 168px }`; the field 15 / 22, at most about 8 lines.
    expect(css).toMatch(/textarea\.fw-rt-cx-text \{[^}]*min-height: 34px;[^}]*max-height: calc\(8 \* 22px \+ 12px\);[^}]*font-size: var\(--nds-font-size-md\);[^}]*line-height: 22px;/)
    expect(css).not.toMatch(/^\.fw-rt-cx-box \.fw-rt-cx-text \{/m)
    const source = readFileSync(new URL('./view/Composer.tsx', import.meta.url), 'utf8')
    const row = readFileSync(new URL('./view/ComposerRow.tsx', import.meta.url), 'utf8') // pt-w1 W1.2: useBoxGrow
    expect(source).not.toContain('honourRows')
    expect(row).not.toContain('honourRows')
    expect(source).toContain('rows={1}')
    expect(row).toContain("area.style.removeProperty('height')")
    expect(row).toContain('}, [draft.body, draft.mode])')
    expect(source).toContain('useBoxGrow(boxRef, draft)')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|color-mix/i)
  })

  it('what must be answered stands above the tabs; in the box ONE bar: the reply before a note after a change of reader', () => {
    const both = composer(PORTAL, { ...HELD, link: REPLY })
    expect(both.match(/class="fw-rt-cx-ask /g)?.length).toBe(1)
    expect(both.match(/class="fw-rt-cx-bar/g)?.length).toBe(1)
    expect(both.indexOf('class="fw-rt-cx-ask is-warning"')).toBeLessThan(both.indexOf('class="fw-rt-cx-tabs"'))
    expect(both.indexOf('class="fw-rt-cx-tabs"')).toBeLessThan(both.indexOf('class="fw-rt-cx-bar'))
    expect(textOf(both)).toContain('This text names no other customer')
    const withNotes = render(createElement(Composer, { context: ORDER, draft: draft({ mode: 'reply', link: REPLY }), notes: [{ key: 'switch.about' }], onDraft: () => undefined, onSend: () => undefined }))
    expect(withNotes.match(/class="fw-rt-cx-bar/g)?.length).toBe(1)
    expect(withNotes).toContain('fw-rt-cx-bar is-link')
  })

  it('the words: no key on screen in it and en; the gone words are gone from the catalogue', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = words(locale)
      for (const key of ['mark.note', 'mark.reply', 'mark.portal', 'placeholder.note', 'portal.line', 'floor.off']) expect(t(key), `${locale} ${key}`).toBe(key)
      for (const key of ['customer', 'office', 'floor', 'factory', 'plain']) expect(t(`placeholder.${key}`), key).not.toBe(`placeholder.${key}`)
      expect(t('mode.portal')).toBe(locale === 'en' ? 'In the portal' : 'Nel portale')
    }
  })
})
// ---- end tw- W2.3

// ---- tw- fx2 (the walk: G-12, G-13, G-14, G-24) --------------------------------------------------------------------------------------
describe('tw- fx2 — the composer after the walk', () => {
  const REPLY_LINK = { kind: 'reply' as const, messageId: 'm-1', who: 'Bea Esempio', at: '2026-11-17T09:41:00.000Z', before: 'note' as const }
  it('G-24: × on a reply bar puts the audience back to what it was before Reply; G-12: Esc drops the bar first and keeps the box', () => {
    // × after Reply on an office note that took the box to the portal: back to the office note, the bar gone.
    const back = withoutLink(draft({ mode: 'portal', body: 'Thanks', link: REPLY_LINK }), ['note', 'reply', 'portal'], OFFICE_PEOPLE)
    expect(back.draft.mode).toBe('note')
    expect(back.draft.link).toBeUndefined()
    expect(back.draft.body).toBe('Thanks')
    // The audience it had is no longer offered, or there was none: the bar goes, the audience stays, the notes too.
    expect(withoutLink(draft({ mode: 'portal', link: REPLY_LINK }), ['portal'], OFFICE_PEOPLE)).toEqual({ draft: draft({ mode: 'portal' }), notes: null })
    expect(withoutLink(draft({ mode: 'reply', link: { ...REPLY_LINK, before: 'reply' } }), ['note', 'reply'], OFFICE_PEOPLE)).toEqual({ draft: draft({ mode: 'reply' }), notes: null })
    // A correction's × keeps its audience (it was the corrected message's own).
    expect(withoutLink(draft({ mode: 'reply', link: { kind: 'correct', messageId: 'm-2', who: null, at: '2026-11-17T09:41:00.000Z', way: 'reply' } }), ['note', 'reply'], OFFICE_PEOPLE).draft.mode).toBe('reply')
    const source = readFileSync(new URL('./view/Composer.tsx', import.meta.url), 'utf8')
    expect(source).toContain('const next = withoutLink(draft, modes, context.people)')
    expect(source).toContain('if (link) dropLink()')
    const container = readFileSync(new URL('../../../areas/_shared/record-thread/use-record-thread.ts', import.meta.url), 'utf8')
    expect(container).toContain("before: workRef.current.draft.link?.kind === 'reply' ? (workRef.current.draft.link.before ?? workRef.current.draft.mode) : workRef.current.draft.mode")
    let drafted: ComposerDraft | null = null
    const html = render(createElement(Composer, { context: { ...ORDER, portal: true }, draft: draft({ mode: 'portal', link: REPLY_LINK }), onDraft: (next) => (drafted = next), onSend: () => undefined }))
    expect(html).toContain('aria-label="Not a reply to that message any more"')
    expect(drafted).toBeNull()
  })

  it('a narrow column: the tabs keep one line and cut a long name, never a scroll sideways; the amount is a chip in the box', () => {
    const css = readFileSync(new URL('./composer.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-rt-cx-tab-w > \.fw-rt-cx-tab-name \{\s*flex: 0 1 auto;\s*min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;/)
    // A finger has no hover: on a phone the name goes on below in its tab, and the tab grows.
    const phone = css.slice(css.indexOf('@media (max-width: 719px), (hover: none) {'))
    expect(phone).toMatch(/^@media[^@]*\.fw-rt-cx-tab\.is-name \{\s*height: auto;\s*min-height: 32px;[^@]*\.fw-rt-cx-tab-w \{\s*display: block;\s*white-space: normal;\s*overflow-wrap: anywhere;[^@]*\.fw-rt-cx-tab-name \{\s*overflow: visible;/)
    const amounted = render(createElement(Composer, { context: { ...ORDER, can: { ...ORDER.can, price: true } }, draft: draft({ mode: 'note', amount: '180.00', currency: 'EUR' }), onDraft: () => undefined, onSend: () => undefined }))
    const row = amounted.slice(amounted.indexOf('<div class="fw-rt-cx-chips">'), amounted.indexOf('class="fw-rt-cx-row"'))
    expect(row).toContain('fw-rtm-amount')
  })

  it('G-14: the "+" says Document · Photos · (Measurement sheet…) · From this record, then the composer’s own rows', () => {
    for (const [locale, words] of [['en', ['File', 'Photos', 'From this record']], ['it', ['File', 'Foto', 'Da questo record']]] as const) {
      const attach = translatorFor(locale, wordsFor(locale, ['record-thread-attach'])['record-thread-attach']!)
      expect([attach('clip.device'), attach('clip.photo'), attach('clip.record')]).toEqual(words)
      expect(attach('clip.sheet')).toMatch(/…$/)
    }
  })
})
// ---- end tw- fx2

// ---- pt-w1 W1.2 (lane pt-, S3; ONE SHARED THREAD): the composer's ONE row both doors draw — narrow, one key rule ---------------------
import { ComposerHeld, ComposerRow, composerKeys, ReaderTabs, type ComposerKeyEvent } from './view/ComposerRow'

describe('pt-w1 W1.2 — the shared composer row', () => {
  const row = readFileSync(new URL('./view/ComposerRow.tsx', import.meta.url), 'utf8')

  it('ComposerRow takes no mode, audience, mention, amount or floor (its props are slots and words only)', () => {
    for (const name of ['export interface ComposerRowProps {', 'export interface ComposerBox {']) {
      const start = row.indexOf(name)
      expect(start, name).toBeGreaterThan(-1)
      const props = row.slice(start, row.indexOf('\n}\n', start)).replace(/\/\*\*[\s\S]*?\*\//g, '')
      expect(props, name).not.toMatch(/\b(mode|modes|audience|mentions?|people|amount|currency|floor|forFloor|about|recipients|party|context|draft)\??:/)
    }
    expect(row).not.toMatch(/from '[^']*(areas|portal|shell|record-panels|lib\/api|lib\/session)\//)
    expect(row).not.toMatch(/MentionInput|AmountField|Checkbox/)
    expect(row).not.toMatch(/\bfetch\(/)
  })

  it('Enter sends, Shift+Enter a new line, Esc drops the reply bar — one rule for both doors (composerKeys)', () => {
    const key = (over: Partial<ComposerKeyEvent> & { readonly key: string }, composing = false) => {
      const said = { prevented: false }
      const event: ComposerKeyEvent = { shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, ...over, nativeEvent: { isComposing: composing }, preventDefault: () => void (said.prevented = true) }
      return { event, said }
    }
    const run = (over: Partial<ComposerKeyEvent> & { readonly key: string }, box: { enterSends: boolean; body: string }, composing = false, slash?: () => boolean) => {
      const done: string[] = []
      const { event, said } = key(over, composing)
      composerKeys(event, box, { send: () => done.push('send'), escape: () => done.push('escape'), slash: slash ? () => (done.push('slash'), slash()) : undefined })
      return { done, prevented: said.prevented }
    }
    const one = { enterSends: true, body: 'Hello' }
    expect(run({ key: 'Enter' }, one)).toEqual({ done: ['send'], prevented: true })
    expect(run({ key: 'Enter', shiftKey: true }, one)).toEqual({ done: [], prevented: false }) // a new line: the box types it
    expect(run({ key: 'Enter' }, one, true)).toEqual({ done: [], prevented: false }) // a word being composed is never sent
    expect(run({ key: 'Escape' }, one)).toEqual({ done: ['escape'], prevented: true }) // the host drops the reply bar first
    // Where Enter does not send (the office's Reply to N), only ⌘ / Ctrl + Enter does.
    const many = { enterSends: false, body: 'Hello' }
    expect(run({ key: 'Enter' }, many)).toEqual({ done: [], prevented: false })
    expect(run({ key: 'Enter', metaKey: true }, many)).toEqual({ done: ['send'], prevented: true })
    expect(run({ key: 'Enter', ctrlKey: true }, many)).toEqual({ done: ['send'], prevented: true })
    // "/" in an empty box opens the host's helpers when there are some; otherwise it is typed.
    expect(run({ key: '/' }, { enterSends: true, body: '' }, false, () => true)).toEqual({ done: ['slash'], prevented: true })
    expect(run({ key: '/' }, { enterSends: true, body: '' }, false, () => false)).toEqual({ done: ['slash'], prevented: false })
    expect(run({ key: '/' }, { enterSends: true, body: 'x' }, false, () => true)).toEqual({ done: [], prevented: false })
    expect(run({ key: '/' }, { enterSends: true, body: '' })).toEqual({ done: [], prevented: false })
    // The office runs the same rule.
    const composer = readFileSync(new URL('./view/Composer.tsx', import.meta.url), 'utf8')
    expect(composer).toContain('composerKeys(')
    expect(composer).not.toContain("event.key === 'Enter'")
  })

  it('drawn alone the row is the office’s one row (the same classes); the counter shows only near the limit; held is ONE line', () => {
    const html = render(createElement(ComposerRow, { box: { input: createElement('textarea', { 'aria-label': 'Your message' }) }, send: { label: 'Send', held: null, onSend: () => undefined }, length: 0, announce: '' }))
    // owr-s1-11 (look r27): the chat's @ list's place comes first (empty: composer.css `:empty`, no room).
    expect(html).toMatch(/^<div class="fw-rt-composer"><div class="fw-rt-cx-atslot"><\/div><div class="fw-rt-cx-reader is-plain"><div class="fw-rt-cx-shape"><div class="fw-rt-cx-row"><div class="fw-rt-cx-box"><textarea aria-label="Your message"><\/textarea><\/div><button[^>]*class="[^"]*fw-rt-cx-send/)
    expect(html).not.toContain('fw-rt-cx-count')
    expect(html).not.toContain('data-mode')
    const near = render(createElement(ComposerRow, { box: { input: null }, send: { label: 'Send', held: null, onSend: () => undefined }, length: 18_500, announce: '' }))
    expect(textOf(near)).toContain('1500 characters left')
    expect(near).toContain('class="fw-rt-cx-count"')
    const held = render(createElement(ComposerHeld, { icon: createElement('i'), children: createElement('span', null, 'Writing here is closed.') }))
    expect(held).toBe('<div class="fw-rt-composer"><div class="fw-rt-cx-held"><i></i><span>Writing here is closed.</span></div></div>')
  })
})
// ---- end pt-w1 W1.2

// ---- owr-s1-5 (5.2, 5.3, 5.5): the writing row of the design, the audiences and the floor note ------------------------------------------
describe('+ · the words · the camera · the mic (Send while something stands in the box); who reads it', () => {
  it('the mic stands where Send stands while the box is empty (the office, the portal, the floor; never a mail); typing shows Send', async () => {
    const { showsMic } = await import('../voice/model')
    const { voiceAudienceOf } = await import('./model')
    expect(showsMic({ body: '', voice: true })).toBe(true)
    expect(showsMic({ body: 'Hello', voice: true })).toBe(false)
    expect(showsMic({ body: '', hasFiles: true, voice: true })).toBe(false)
    expect(voiceAudienceOf({ mode: 'note', forFloor: false })).toBe('OFFICE')
    expect(voiceAudienceOf({ mode: 'portal', forFloor: false })).toBe('PARTNER')
    expect(voiceAudienceOf({ mode: 'reply', forFloor: false })).toBeNull()
    expect(voiceAudienceOf({ mode: 'note', forFloor: true })).toBe('FLOOR')
    const withMic = render(createElement(Composer, { context: ORDER, draft: draft(), onDraft: () => undefined, onSend: () => undefined, onVoice: () => undefined }))
    expect(withMic).toContain('aria-label="Record a voice message"')
    expect(withMic).not.toContain('fw-rt-cx-send" ')
    const typing = render(createElement(Composer, { context: ORDER, draft: draft({ body: 'Cutting on Thursday.' }), onDraft: () => undefined, onSend: () => undefined, onVoice: () => undefined }))
    expect(typing).not.toContain('Record a voice message')
    const mail = render(createElement(Composer, { context: ORDER, draft: draft({ mode: 'reply' }), onDraft: () => undefined, onSend: () => undefined, onVoice: () => undefined }))
    expect(mail).not.toContain('Record a voice message')
    expect(render(createElement(Composer, { context: ORDER, draft: draft(), onDraft: () => undefined, onSend: () => undefined, onVoice: () => undefined }), 'it')).toContain('aria-label="Registra un messaggio vocale"')
  })

  it('the camera (photos only) after the words while the box is empty, only where files may be added', () => {
    const html = render(createElement(Composer, { context: ORDER, draft: draft(), onDraft: () => undefined, onSend: () => undefined, onFiles: () => undefined }))
    expect(html).toContain('aria-label="Take a photo"')
    expect(html.indexOf('class="fw-rt-cx-box"')).toBeLessThan(html.indexOf('aria-label="Take a photo"'))
    expect(html).toContain('accept="image/*"')
    expect(html).toContain('capture="environment"')
    expect(render(createElement(Composer, { context: ORDER, draft: draft(), onDraft: () => undefined, onSend: () => undefined }))).not.toContain('Take a photo')
    expect(render(createElement(Composer, { context: ORDER, draft: draft({ body: 'x' }), onDraft: () => undefined, onSend: () => undefined, onFiles: () => undefined }))).not.toContain('Take a photo')
  })

  it('the readers by record: three on an order, two elsewhere; a change of reader is said to a screen reader (en + it)', async () => {
    const { audiencesOf, draftForAudience, hintKey } = await import('./model')
    expect(audiencesOf(ORDER, ['note', 'reply'])).toEqual(['customer', 'office', 'floor'])
    expect(audiencesOf({ recordType: 'ChatGroup' }, ['note', 'portal'])).toEqual(['customer', 'office'])
    expect(audiencesOf({ recordType: 'Quote' }, ['note'])).toEqual(['office'])
    expect(draftForAudience(draft(), 'customer', ['note', 'reply', 'portal'], OFFICE_PEOPLE).draft.mode).toBe('portal')
    expect(draftForAudience(draft(), 'customer', ['note', 'reply'], OFFICE_PEOPLE).draft.mode).toBe('reply')
    expect(draftForAudience(draft(), 'floor', ['note', 'reply'], OFFICE_PEOPLE).draft).toMatchObject({ mode: 'note', forFloor: true })
    expect(draftForAudience(draft({ forFloor: true }), 'office', ['note'], OFFICE_PEOPLE).draft.forFloor).toBe(false)
    for (const [locale, said] of [['en', ['The customer reads this.', 'Only the office reads this note.', 'The floor reads this. The customer does not.']], ['it', ['Il cliente legge questo messaggio.', "Solo l'ufficio legge questa nota.", 'Il reparto legge questo messaggio. Il cliente no.']]] as const) {
      const t = translatorFor(locale, wordsFor(locale, ['record-thread-composer'])['record-thread-composer']!)
      expect([t(hintKey('customer')), t(hintKey('office')), t(hintKey('floor'))]).toEqual(said)
    }
  })

  it('an answer to a message of the floor goes to the floor: another reader lets the reply go, said; a finished work holds Send before the press', async () => {
    const { answersFloor, draftForAudience, heldReason } = await import('./model')
    const link = { kind: 'reply', messageId: 'm-1', who: 'Made-up Worker', at: '2026-12-01T08:00:00.000Z', audience: 'note', forFloor: true } as const
    const answer = draft({ body: 'The black one', forFloor: true, link })
    expect(answersFloor(answer)).toBe(true)
    expect(heldReason(answer, ORDER)).toBeNull()
    expect(heldReason({ ...answer, link: { ...link, floorOver: true } }, ORDER)).toEqual({ key: 'held.floorOver' })
    for (const [audience, note] of [['office', 'switch.floorReply'], ['customer', 'switch.quote']] as const) {
      const switched = draftForAudience(answer, audience, ['note', 'portal'], OFFICE_PEOPLE, true)
      expect(switched.draft.link, audience).toBeUndefined()
      expect(switched.notes, audience).toContainEqual({ key: note })
      expect(switched.draft.body).toBe('The black one')
    }
    // The other way: an answer to the office's own note, turned to the floor (a work order's own chat is one conversation: the link stays).
    const note = draft({ body: 'x', link: { ...link, forFloor: undefined } as never })
    expect(draftForAudience(note, 'floor', ['note'], OFFICE_PEOPLE, true)).toMatchObject({ draft: { forFloor: true }, notes: [{ key: 'switch.replyFloor' }] })
    expect(draftForAudience(note, 'floor', ['note'], OFFICE_PEOPLE).draft.link).toBeDefined()
    for (const locale of ['en', 'it'] as const) {
      const t = translatorFor(locale, wordsFor(locale, ['record-thread-composer'])['record-thread-composer']!)
      for (const key of ['held.floorOver', 'switch.floorReply', 'switch.replyFloor', 'refusal.WORK_ORDER_OVER']) expect(t(key), key).not.toBe(key)
    }
  })

  const TWO_WORKS = { floorWork: [{ id: 'wo-1', number: 'WO-2026-0311', name: 'Race jacket', baskets: [{ id: 'b-1', name: 'B-0311' }, { id: 'b-2', name: 'B-0312' }] }, { id: 'wo-2', number: 'WO-2026-0312', name: 'Race trousers', baskets: [] }] }
  const drawnFloor = (context: ComposerContext, value: Partial<ComposerDraft> = {}) => render(createElement(Composer, { context, draft: draft({ forFloor: true, body: 'Cut 40.', ...value }), onDraft: () => undefined, onSend: () => undefined }))

  it('the floor of an order: Send says so; several works — asked once, by what each makes, or everybody', () => {
    expect(drawnFloor(ORDER)).toContain('aria-label="Send to the floor"')
    const asked = textOf(drawnFloor({ ...ORDER, ...TWO_WORKS }))
    expect(asked).toMatch(/Who shall read it on the floor\?.*Everybody.*Race jacket.*Race trousers/)
    expect(drawnFloor({ ...ORDER, ...TWO_WORKS })).toContain('title="WO-2026-0311"') // the number for who looks for it
    const chosen = drawnFloor({ ...ORDER, ...TWO_WORKS }, { floorTo: { workOrderId: 'wo-1', basketId: 'b-2' } })
    expect(textOf(chosen)).not.toContain('Who shall read it on the floor?')
    expect(textOf(chosen)).toContain('B-0312')
    // One work: nobody is asked, the box says whom.
    expect(textOf(drawnFloor({ ...ORDER, floorWork: [TWO_WORKS.floorWork[0]!] }))).not.toContain('Who shall read it on the floor?')
  })

  it('nobody works on the order yet, or all is made: the floor’s tab is grey and says why; words that stood there cannot go', () => {
    for (const [held, said] of [['notStarted', 'Starts with “Print and start the work”.'], ['over', 'The work on this order is finished']] as const) {
      const html = composer({ ...ORDER, floorHeld: held }, draft())
      expect(html, held).toMatch(/class="fw-rt-cx-tab is-orange" aria-pressed="false" aria-disabled="true"/)
      expect(textOf(html), held).toContain(said)
      expect(heldReason(draft({ forFloor: true, body: 'x' }), { ...ORDER, floorHeld: held }), held).not.toBeNull()
    }
  })

  it('words written for the office or the floor are asked about before they go to the customer: Yes sends, No goes back', async () => {
    const { draftForAudience, withoutCrossed } = await import('./model')
    const PORTAL_ORDER = { ...ORDER, portal: true }
    const over = draftForAudience(draft({ body: 'They still owe us two answers.' }), 'customer', ['note', 'reply', 'portal'], OFFICE_PEOPLE, true).draft
    expect(heldReason(over, PORTAL_ORDER)?.key).toBe('held.crossed.office')
    const html = composer(PORTAL_ORDER, over)
    expect(textOf(html)).toContain(`You wrote this for the office. Send it to ${BRAND_ALPHA.tradeName}?`)
    expect(html.indexOf('fw-rt-cx-ask is-warning')).toBeLessThan(html.indexOf('fw-rt-cx-tabs'))
    expect(heldReason(withoutCrossed(over), PORTAL_ORDER)).toBeNull()
    // An empty box asks nothing; words first written for the customer neither.
    expect(heldReason(draftForAudience(draft(), 'customer', ['note', 'portal'], OFFICE_PEOPLE, true).draft, PORTAL_ORDER)).toEqual({ key: 'held.empty' })
    expect(heldReason(draft({ mode: 'portal', body: 'Hello' }), PORTAL_ORDER)).toBeNull()
  })

  it("the answer to a worker's question: the box says whose, it goes to that basket, and another reader lets the question go", () => {
    const ask = { callId: 'call-1', basket: 'B-0405', what: 'Logo missing' }
    const start = startDraft({ ...ORDER, portal: true }, { chat: true, floor: true, ask })
    expect(start).toEqual({ mode: 'note', body: '', forFloor: true, ask })
    const box = textOf(render(createElement(Composer, { context: ORDER, draft: { ...start, body: 'On the left arm.' }, onDraft: () => undefined, onSend: () => undefined })))
    expect(box).toContain('Answer to the worker')
    expect(box).toContain('B-0405 · Logo missing')
    expect(box).toContain('The worker reads this on the basket they asked about.')
    // Words always, also with a picture; and no longer than the worker's page keeps.
    expect(heldReason(start, ORDER, { hasFiles: true })).toEqual({ key: 'held.empty' })
    expect(heldReason({ ...start, body: 'x'.repeat(503) }, ORDER)).toEqual({ key: 'held.tooLong', params: { count: 3 } })
    expect(draftForAudience({ ...start, body: 'Hi.' }, 'floor', ['note', 'portal'], [], true).draft.ask).toEqual(ask)
    for (const reader of ['office', 'customer'] as const) expect(draftForAudience({ ...start, body: 'Hi.' }, reader, ['note', 'portal'], [], true).draft.ask, reader).toBeUndefined()
    const container = readFileSync(new URL('../../../areas/_shared/record-thread/use-record-thread.ts', import.meta.url), 'utf8')
    expect(container).toContain('void sendAnswer(now, now.draft.ask)')
  })

  it('the office container sends a floor note on an order to floor-notes, a voice note on the chat voice route', () => {
    const container = readFileSync(new URL('../../../areas/_shared/record-thread/use-record-thread.ts', import.meta.url), 'utf8')
    expect(container).toContain("if (key.type === 'SalesOrder' && now.draft.mode === 'note' && (now.draft.forFloor || floorLocked(now.draft))) {")
    expect(container).toContain('attachments: sendable(now.files).map((file) => file.fileId as string), ...(answers ? { replyToMessageId: answers } : (to ?? {})) }, newIdempotencyKey())')
    expect(container).toContain('if (floorMoved(error)) {')
    // A voice message for the customer is the office's until it goes: the server shows it then.
    expect(container).toContain("audience: 'OFFICE' })")
    expect(container).toContain("if (audience === 'FLOOR') {")
    expect(container).not.toContain('postPortalReplyKeyed')
  })
})

// ---- owr-s1-7b (7.2): in the chat panel, for THIS chat, a message the customer reads names the chat's people; office notes keep theirs ---
import { PanelPlaceContext, type PanelPlace } from '../head/panel-place'
import { ChatMentionContext, type ChatMentions } from '../helpers/view/MentionInput'
import { SavedReplies } from '../helpers/view/SavedReplies' // owr-s1-13

describe('owr-s1-7b: the office composer in the chat panel — shared messages to the chat’s people, notes as today', () => {
  const place: PanelPlace = { door: 'office', title: 'SO-2026-0101', sub: null, picture: null, onBack: () => undefined, onClose: null, onInfo: null, onPerson: null, onFind: null, openHref: null, narrow: false }
  const chat: ChatMentions = {
    chat: { recordType: 'SalesOrder', recordId: 'o1' },
    people: [{ id: 'c1', name: 'Lia Modello' }, { id: 'u2', name: 'Sam Sales' }],
    button: ({ pressed }) => createElement('b', { 'data-pressed': String(pressed) }, 'AT-BUTTON'),
    option: (person) => createElement('i', null, `ROW:${person.name}`),
    listLabel: 'People of this chat',
    empty: createElement('i', null, 'EMPTY'),
    foot: createElement('i', null, 'FOOT'),
    chips: ({ people }) => createElement('i', null, `CHIPS:${people.map((person) => person.name).join(',')}`),
  }
  const IN_CHAT: ComposerContext = { ...ORDER, recordId: 'o1', portal: true }
  const drawn = (context: ComposerContext, value: ComposerDraft, inPanel = true) => {
    const node = createElement(ChatMentionContext.Provider, { value: chat }, createElement(Composer, { context, draft: value, onDraft: () => undefined, onSend: () => undefined }))
    return render(inPanel ? createElement(PanelPlaceContext.Provider, { value: place }, node) : node)
  }
  it('in the portal mode of THIS chat: a row of the "+" opens the list, "@" opens the chat’s people (the customer’s too), the note at the end', () => {
    const html = drawn(IN_CHAT, draft({ mode: 'portal', body: 'Hi @' }))
    expect(html).not.toContain('AT-BUTTON') // four controls: the @ is a row of the "+"
    expect(html).toContain('ROW:Lia Modello')
    expect(html).toContain('ROW:Sam Sales')
    expect(html).toContain('FOOT')
  })
  // owr-s1-13 (on web B's top place, owr-s1-11): in a composer an Office note's @ button opens today's office list in the composer's top
  // place and types nothing, as the chat's does; a box alone (a window's note) still types "@". The list is the chat list's card.
  it('an Office note’s @ in a composer: the office list in the top place, nothing typed; a box alone types "@" (source pins)', () => {
    const input = readFileSync(new URL('../helpers/view/MentionInput.tsx', import.meta.url), 'utf8')
    expect(input).toContain("const buttonOpens = inChat !== null || (mode === 'note' && slot !== null)")
    const start = input.slice(input.indexOf('startMention: () => {'), input.indexOf('closeMention: () => {'))
    const noteBranch = start.slice(start.indexOf('if (buttonOpens) {'))
    expect(noteBranch.slice(0, noteBranch.indexOf('return\n'))).not.toContain('onChange(')
    expect(start).toContain("onChange(`${before}${glue}@${value.slice(at)}`)") // the box alone, as before
    const office = input.slice(input.indexOf('{open && !inChat && (() => {'))
    expect(office.slice(0, office.indexOf('{warnings.length > 0'))).toContain('return slot ? createPortal(list, slot) : list')
    expect(readFileSync(new URL('../helpers/helpers.css', import.meta.url), 'utf8')).toContain('.fw-rt-cx-atslot > .fw-rtm-list:not(.is-chat) { position: static; max-height: 220px; padding: 6px; border-radius: 12px;')
  })
  // owr-s1-13 (look r8, r9): Saved replies leave the box (the design draws no icon there) — kept, out of sight and out of the Tab order, as
  // the anchor of the paperclip's "Saved replies" row and of "/"; a focus coming back to it goes to the box.
  it('Saved replies in the box: no icon to see, out of the Tab order; the paperclip row and "/" still open them', () => {
    const replies = createElement(SavedReplies, { model: { status: 'ready', replies: [], language: 'en' } })
    const html = render(createElement(PanelPlaceContext.Provider, { value: place }, createElement(Composer, { context: IN_CHAT, draft: draft(), helpers: replies, onDraft: () => undefined, onSend: () => undefined })))
    expect(html).toContain('class="fw-rtm-replies is-quiet"')
    expect(html).toMatch(/<button type="button" class="nds-btn sm" aria-label="[^"]*" tabindex="-1"/)
    expect(render(replies)).toContain('class="fw-rtm-replies"')
    expect(render(replies)).not.toContain('tabindex="-1"')
    const css = readFileSync(new URL('../helpers/helpers.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-rtm-replies.is-quiet > .nds-menu-wrap > button { position: absolute; inline-size: 1px; block-size: 1px;')
    const source = readFileSync(new URL('./view/Composer.tsx', import.meta.url), 'utf8')
    expect(source).toContain("...(props.helpers ? [{ id: 'replies', label: helperWords('replies.label'), icon: <MessageSquareText size={14} aria-hidden />, onSelect: () => void openReplies() }] : []),")
    expect(source).toContain('<RepliesInBoxContext.Provider value={{ onTriggerFocus: () => mention.current?.focus() }}>{props.helpers}</RepliesInBoxContext.Provider>')
  })
  const plusRows = (context: ComposerContext, value: ComposerDraft, inPanel = true): string[] => {
    let said: string[] = []
    const node = createElement(ChatMentionContext.Provider, { value: chat }, createElement(Composer, { context, draft: value, onDraft: () => undefined, onSend: () => undefined, plus: (more) => ((said = more.map((row) => row.id)), null) }))
    render(inPanel ? createElement(PanelPlaceContext.Provider, { value: place }, node) : node)
    return said
  }
  it('a person named: "You mention:" chips under the box', () => {
    expect(drawn(IN_CHAT, draft({ mode: 'portal', body: 'Hi @Lia Modello ' }))).toContain('CHIPS:Lia Modello')
  })
  it('an office note: today’s mentions (office readers, no chat list); a mail and the floor: no name; outside the panel or another record: today’s box', () => {
    const note = drawn(IN_CHAT, draft({ mode: 'note', body: 'Hi @' }))
    expect(note).not.toContain('ROW:Lia Modello')
    expect(textOf(note)).toContain(OFFICE_PEOPLE[0]!.name)
    expect(drawn(IN_CHAT, draft({ mode: 'reply', body: 'Hi @' }))).not.toContain('fw-rtm-list')
    expect(plusRows(IN_CHAT, draft({ mode: 'note' }))).toContain('mention')
    expect(plusRows(IN_CHAT, draft({ mode: 'portal' }))).toContain('mention')
    for (const rows of [plusRows(IN_CHAT, draft({ forFloor: true })), plusRows(IN_CHAT, draft({ mode: 'reply' })), plusRows(IN_CHAT, draft({ mode: 'portal' }), false), plusRows({ ...IN_CHAT, recordId: 'another' }, draft({ mode: 'portal' }))]) expect(rows).not.toContain('mention')
  })
})

// ---- the designer's wall: words for the customer that the office passes on ----------------------------------------------------------------
describe('the designer\'s wall — "You pass it on": the box for the customer says who sends it', () => {
  const PASSES: ComposerContext = { ...ORDER, can: { post: true, email: false, manage: false }, portal: true, passOn: true }
  it('the chip, the line under the box and Send say that the office sends it; no voice note there; an office note is as ever', () => {
    expect(composerModes(PASSES)).toEqual(['note', 'portal'])
    const html = render(createElement(Composer, { context: PASSES, draft: draft({ mode: 'portal', body: 'Is the logo 18 or 22 cm wide?' }), onDraft: () => undefined, onSend: () => undefined, onVoice: () => undefined }))
    const text = textOf(html)
    expect(text).toContain(`To ${BRAND_ALPHA.tradeName}, the office sends it`)
    expect(text).toContain(`The office reads it first, then sends it to ${BRAND_ALPHA.tradeName}.`)
    expect(html).toContain('aria-label="Give it to the office"')
    const empty = (mode: 'note' | 'portal') => render(createElement(Composer, { context: PASSES, draft: draft({ mode }), onDraft: () => undefined, onSend: () => undefined, onVoice: () => undefined }))
    expect(empty('portal')).not.toContain('Record a voice message')
    expect(empty('note')).toContain('Record a voice message')
  })
  it('its files are the office\'s until the office sends them: the tray asks for no share', () => {
    // For everybody: the message itself shows its files to the customer when it goes.
    expect(trayModeOf('portal')).toBe('note')
    expect(trayModeOf('note')).toBe('note')
  })
})

describe('the empty box stays one line, however long the customer’s name is', () => {
  it('whole words of it, never half of one; a short name stays as it is', () => {
    expect(hintName('Seed Racing')).toBe('Seed Racing')
    expect(hintName('Seed Grandissima Manifattura Internazionale S.r.l.')).toBe('Seed Grandissima')
    expect(hintName('Seed & Sons, Outfitters of Seedville')).toBe('Seed & Sons')
    expect(hintName('Seedverylongnamewithoutanyspace')).toBe('Seedverylongnamewith')
  })
})

describe('a file the factory has already', () => {
  const context: ComposerContext = { party: { id: 'p', name: 'Seed Racing' }, closed: null, offline: false, can: { post: true, email: true, manage: false, price: false }, people: [], portal: true, record: 'SO', prospect: null } as unknown as ComposerContext
  const draft: ComposerDraft = { mode: 'portal', body: 'Made-up words', forFloor: false }
  const asked = { ...context, sameFile: { word: 'ASK' as const, key: 'a,b' } }

  it('is asked about before the press, once, for these files: other files are asked about again', () => {
    expect(heldReason(draft, context)).toBeNull()
    expect(heldReason(draft, asked)).toEqual({ key: 'held.sameFile', params: { party: 'Seed Racing' } })
    expect(heldReason({ ...draft, sameFileOk: 'a,b' }, asked)).toBeNull()
    expect(heldReason({ ...draft, sameFileOk: 'a' }, asked)).toMatchObject({ key: 'held.sameFile' })
    expect([sameFileSaid({ ...draft, sameFileOk: 'a,b' }, asked), sameFileSaid(draft, asked), sameFileSaid({ ...draft, sameFileOk: 'a,b' }, context)]).toEqual([true, false, false])
  })
  it('one that stays has no tick; the office and the floor are asked nothing', () => {
    const stays = { ...context, sameFile: { word: 'STAYS' as const, key: 'a' } }
    expect(heldReason({ ...draft, sameFileOk: 'a' }, stays)).toEqual({ key: 'held.sameFileStays' })
    expect(heldReason({ ...draft, mode: 'note' }, stays)).toBeNull()
    expect(sameFileAsked({ mode: 'portal', forFloor: true }, stays)).toBeNull()
  })
})
