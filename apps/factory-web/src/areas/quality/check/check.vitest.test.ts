import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { passBaskets, sendBack, type Wait } from './api'
import { checkBasket, checksRead, releasedRow, waitingRow } from './fixtures'
import { aheadGroups, aheadOf, allGood, allOf, asksSaid, backMoves, CHECK_NS, customersOf, draftFor, eachPaper, faulted, groupsOf, labelReasonOf, labelsToCome, marked, NEW_DRAFT, ordersLacking, outcomeOf, passBody, pointsOf, pressHeld, pressWords, releaseHeldBy, saidFrom, saidText, sinceOf, splitOf, stillThere, stillWaits, toggled, wayTo, withoutPapersOf, type Draft } from './model'
import type { QualityCheckModel } from './view/model'
import { WaitLine } from './view/Outcome'
import { QualityCheckView } from './view/QualityCheckView'

/**
 * The office's Quality check: what is chosen, what was looked at and what the press sends for each basket; a small fault and the second
 * person; the send back; and the page's three lists. Every record says only what a person ticked on the screen.
 */
const L = waitingRow()
const XL = waitingRow({ bundleId: 'bnd-2', code: 'B-000392', size: 'XL', workOrderSizeId: 'cell-XL', serials: ['SA-000392'] })
const RELEASE = waitingRow({ bundleId: 'bnd-3', code: 'B-000393', state: 'RELEASE' })
const PAPER = { code: 'CERTIFICATE', message: '', fix: '', paper: true, people: [{ name: 'Seed Owner', where: 'OFFICE' as const }], toldAt: null, mine: true, styleId: 'style-1', papers: [] }
const LABEL = { ...PAPER, code: 'LABELS', paper: false, pass: 'GARMENT_LABELS_OUTSIDE', label: 'NO_TEMPLATE' }
const papersOnly = { ...PAPER, code: 'DOCUMENTS' }
const PLAN = waitingRow({ bundleId: 'bnd-4', code: 'B-000394', way: { way: 'PAGE', why: 'PLAN', inspectionId: null } })
const OTHER = waitingRow({ bundleId: 'bnd-5', code: 'B-000388', customer: { code: 'SEED-C2', name: 'Seed Riders' }, salesOrderId: 'so-2', orderNumber: 'SEED-SO-0107', workOrderId: 'wo-2', late: true })
const POINTS = pointsOf([checkBasket()])
const GOOD = allGood(POINTS, NEW_DRAFT)

describe('a garment label that cannot print: why, and the one thing to do', () => {
  const NOTHING = { size: null, scaleId: null, open: [], languages: [], printer: null, label: null }
  const may = { printers: true, sizes: true, labels: true, certificates: true, personRecord: true, personReview: true }
  const line = (wait: Partial<Wait>, rights = may, locale: 'en' | 'it' = 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [CHECK_NS]) }, createElement(WaitLine, { wait: { ...LABEL, ...wait }, prefix: '/w/A', may: rights }))).replaceAll('&amp;', '&').replaceAll('&#x27;', "'")

  it('the printer is there and too small: the printer and both sizes, with "Change the printer"', () => {
    const small = { label: 'PRINTER_TOO_SMALL', labelWhy: { ...NOTHING, printer: { id: 'p-1', code: 'LBL-1', widthMm: 100, heightMm: 50 }, label: { widthMm: '50', heightMm: '80' } } }
    expect(line(small)).toContain('The label printer LBL-1 holds 100 × 50 mm, this label is 50 × 80 mm.')
    // The reason is asked under the list, once: no line of it speaks of one.
    expect(line(small)).not.toMatch(/reason|You can/)
    expect(line(small)).toContain('href="/w/A/admin/devices?mode=printers&change=p-1"')
    expect(line(small, may, 'it')).toContain('La stampante di etichette LBL-1 contiene 100 × 50 mm, questa etichetta è 50 × 80 mm.')
    // Who does not keep the printers reads why, and gets no button that says no.
    expect(line(small, { ...may, printers: false })).not.toContain('<a')
    expect(line({ label: 'NO_PRINTER' })).toContain('href="/w/A/admin/devices?mode=printers&new=printer"')
  })

  it('a size without body measures, and one with one end only: its list opens', () => {
    const bare = { label: 'NO_MEASURES', labelWhy: { ...NOTHING, size: '50', scaleId: 'scale-1' } }
    expect(line(bare)).toContain('Size 50 does not say which body it is for')
    expect(line(bare)).toContain('href="/w/A/products/sizes/scale-1"')
    expect(line({ ...bare, labelWhy: { ...bare.labelWhy, open: [{ point: 'chest', missing: 'max' }] } })).toContain('Size 50 says one end only of: chest.')
  })

  it('a garment made to measure: the measure that is missing is added, the measures nobody confirmed are looked at, each with one button', () => {
    const waits = { label: 'PERSON_TO_CHECK', labelWhy: { ...NOTHING, profileId: 'profile-1' } }
    expect(line(waits)).toContain('This garment is made to measure, and nobody has confirmed the measures yet.')
    expect(line(waits)).toContain('href="/w/A/sales/made-to-measure/profile-1?do=review"')
    expect(line(waits, { ...may, personReview: false })).not.toContain('<a')
    const bare = { ...waits, label: 'NO_PERSON_MEASURES' }
    expect(line(bare)).toContain('a body measure for the label is missing')
    expect(line({ ...bare, labelWhy: { ...bare.labelWhy, lacks: ['height'] } })).toContain('Its label needs a measure that is missing: height.')
    // Nobody can write a measure the list does not ask: the list opens.
    const unasked = { ...bare, label: 'PERSON_NO_POINT', labelWhy: { ...NOTHING, lacks: ['hand'] } }
    expect(line(unasked)).toContain('Your list of measures does not ask one that the label needs: hand.')
    expect(line(unasked)).toContain('href="/w/A/products/sizes?view=templates"')
    expect(line(unasked, { ...may, sizes: false })).not.toContain('<a')
    expect(line(bare)).toContain('href="/w/A/sales/made-to-measure/profile-1?do=revision"')
    // The order names nobody's measures: there is no record to open.
    expect(line({ ...bare, labelWhy: NOTHING })).toContain('This order names no measures. Add them on the order before you print the next one.')
    // Measured again, and not the same: the day and the measure, no number.
    const again = { ...waits, label: 'PERSON_CHANGED', labelWhy: { ...NOTHING, profileId: 'profile-2', again: { takenOn: '2027-01-12', points: ['chest', 'sleeve_length'] } } }
    expect(line(again)).toMatch(/The person was measured again on [^.]*2027\. Not the same: chest and sleeve length\. Write a new record with the measures this garment was cut to\./)
    expect(line(again)).toContain('href="/w/A/sales/made-to-measure/profile-2?do=revision"')
    expect(line(again, may, 'it')).toContain('torace')
    expect(line({ ...bare, labelWhy: NOTHING })).not.toContain('<a')
  })

  it('a certificate that waits for an answer, or a rule: said, with the way to it, and no reason is offered', () => {
    const held = line({ label: 'CERTIFICATE', pass: null })
    expect(held).toContain('Its certificate must be looked at first: a change waits for its answer.')
    expect(line({ label: 'RULE', pass: null, message: 'Artwork 2 is not approved.' })).toContain('A rule stops its garment label. Artwork 2 is not approved.')
  })

  it("something this page has no words for: the server's sentence stands beside ours", () => {
    expect(line({ label: 'NOT_PRINTABLE', message: 'Certificate 1 grants class AA.' })).toContain('Its garment label cannot be printed. Certificate 1 grants class AA.')
  })

  it('a paper that is missing in one language says the language; the papers are one line, for one window adds them all', () => {
    const papers = { ...LABEL, code: 'DOCUMENTS', label: null, pass: null, papers: ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'], languages: ['en', 'it'], lacks: [{ paper: 'DECLARATION_OF_CONFORMITY', languages: ['it'] }, { paper: 'USER_INFORMATION', languages: ['en', 'it'] }] }
    const both = 'The EU declaration is missing in Italian. The paper for the user is missing in English and Italian.'
    expect(eachPaper(papers)).toHaveLength(2)
    expect(line(papers)).toContain(both)
    expect(line(papers).match(/<a |<button/g)).toHaveLength(1)
    expect(aheadGroups([L], new Map([[L.bundleId, [papers]]]))).toHaveLength(1)
    expect(eachPaper({ ...papers, papers: [], lacks: [] })).toHaveLength(1)
    expect(line({ ...papers, papers: ['USER_INFORMATION'], languages: [], lacks: [{ paper: 'USER_INFORMATION', languages: [] }] })).toContain('The paper for the user is missing.')
    // With the window of the page there is one button, and no link beside it.
    const drawn = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [CHECK_NS]) }, createElement(WaitLine, { wait: papers, prefix: '/w/A', may, paperAct: (styleId: string) => createElement('button', { type: 'button' }, `Add the paper (${styleId})`) })))
    expect(drawn).toContain(both)
    expect(drawn).toContain('Add the paper (style-1)')
    expect(drawn).not.toContain('<a ')
  })

  it('a label that is still to come is not looked at: its points are not shown, hold nothing and are not sent', () => {
    const wait = LABEL
    const basket = checkBasket({ check: { rights: { mayPass: true, mayOverFault: true, statementNeeded: false, waits: [wait], labelToCome: true }, standing: null } })
    const others = POINTS.filter((point) => point.group !== 'LABELS')
    const draft = allGood(others, NEW_DRAFT)
    expect([...labelsToCome([basket], '')]).toEqual([L.bundleId])
    expect(pressHeld({ rows: [L], baskets: [basket], points: POINTS, draft, toCome: labelsToCome([basket], '') })).toBeNull()
    expect(pressHeld({ rows: [L], baskets: [basket], points: POINTS, draft })).toEqual({ key: 'held.points', count: 6 })
    // Ticked before the reason was given: nothing "good" is sent of a label that is not there.
    expect(passBody(L, basket, GOOD, 'id-1', { reason: 'The label goes on before it leaves.', waits: [wait] }).points).toEqual(['ZIPS', 'REFLECTIVES', 'ARMOUR_FITTED'])
    // It is on the garment already: it is looked at like every other one.
    expect(labelsToCome([basket], 'The label is on the garment already.').size).toBe(0)
    expect(passBody(L, basket, GOOD, 'id-1', { reason: 'The label is on the garment already.', waits: [wait] }).points).toContain('CE_MARK')
  })

  it('two baskets of one size, one with its label and one without: each is asked and sent its own', () => {
    const own = waitingRow({ bundleId: 'bnd-7', code: 'B-000397' })
    const rights = { mayPass: true, mayOverFault: true, statementNeeded: false }
    const baskets = [checkBasket({ check: { rights: { ...rights, waits: [LABEL], labelToCome: true }, standing: null } }), checkBasket({ basket: { id: 'bnd-7', code: 'B-000397', workOrderId: 'wo-1' }, check: { rights: { ...rights, waits: [], labelToCome: false }, standing: null } })]
    const toCome = labelsToCome(baskets, '')
    expect([...toCome]).toEqual([L.bundleId])
    expect(aheadOf([L, own], baskets).get('bnd-7')).toEqual([])
    // The points of the label stay on the screen for the one that has it.
    const others = allGood(POINTS.filter((point) => point.group !== 'LABELS'), NEW_DRAFT)
    expect(pressHeld({ rows: [L, own], baskets, points: POINTS, draft: others, toCome })).toEqual({ key: 'held.points', count: 6 })
    expect(passBody(L, baskets[0], GOOD, 'id-1').points).not.toContain('CE_MARK')
    expect(passBody(own, baskets[1], GOOD, 'id-2').points).toContain('CE_MARK')
  })

  it('the papers of a product are in: what the last press said of them is over, what it said of anything else stands', () => {
    const paper = { ...PAPER, code: 'DOCUMENTS' }
    const said = { released: [], waits: [{ bundleId: 'bnd-1', code: 'B-1', waits: [paper] }, { bundleId: 'bnd-2', code: 'B-2', waits: [paper, LABEL] }], problems: [], labels: [] }
    expect(withoutPapersOf(said, 'style-1')?.waits).toEqual([{ bundleId: 'bnd-2', code: 'B-2', waits: [LABEL] }])
    expect(withoutPapersOf({ ...said, waits: [said.waits[0]!] }, 'style-1')).toBeNull()
    expect(withoutPapersOf(said, 'style-2')).toEqual(said)
  })

  it('a label that is made right here: what its print asks stands in the same list, and what the release says already is not said again', () => {
    expect(asksSaid([papersOnly, LABEL])).toEqual(['PAPER'])
    expect(asksSaid([PAPER])).toEqual(['CERTIFICATE'])
    const drawn = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [CHECK_NS]) }, createElement(WaitLine, { wait: LABEL, prefix: '/w/A', may, labelAct: (styleId: string, said: ReactNode) => createElement('li', { 'data-style': styleId }, said) })))
    expect(drawn).toBe('<li data-style="style-1"><span>This order was started without a garment label.</span></li>')
  })

  it('two pieces of two work orders, one with a substitute: a yes to print without fibres goes only to the order that lacks what the line shows', () => {
    const lacks = { id: 'm-1', code: 'T-1', name: 'Mesh lining', lacks: 'FIBRES' as const }
    const wait = (size: string, materials: NonNullable<NonNullable<Wait['labelWhy']>['materials']>): Wait => ({ ...LABEL, label: 'NO_FIBRES', labelWhy: { ...NOTHING, size, parts: ['LINING'], materials } })
    const plain = wait('L', [lacks])
    const swapped = wait('L', [{ ...lacks, lacks: 'SUBSTITUTE', by: 'Cotton lining' }])
    const of = (id: string, workOrderId: string, one: Wait) => checkBasket({ basket: { id, code: id, workOrderId }, check: { rights: { mayPass: true, mayOverFault: true, statementNeeded: false, waits: [one] }, standing: null } })
    const baskets = [of('b-1', 'wo-1', plain), of('b-2', 'wo-2', swapped), of('b-3', 'wo-3', wait('XL', [lacks]))]
    expect(ordersLacking(plain, baskets)).toEqual(['wo-1', 'wo-3'])
    expect(ordersLacking(swapped, baskets)).toEqual(['wo-2'])
  })

  it('two sizes with two different reasons are two lines', () => {
    const wait = (size: string) => ({ ...LABEL, label: 'NO_MEASURES', labelWhy: { ...NOTHING, size } })
    expect(aheadGroups([L, XL], new Map([[L.bundleId, [wait('L')]], [XL.bundleId, [wait('XL')]]])).map((group) => group.wait.labelWhy?.size)).toEqual(['L', 'XL'])
  })
})

describe('the list', () => {
  it('stands under its orders; "Late first" puts the order with a late basket on top; a customer shows alone', () => {
    const rows = [L, XL, OTHER]
    expect(groupsOf(rows, { kind: 'all' }).map((group) => [group.customer, group.order, group.rows.length])).toEqual([['Seed Racing', 'SEED-SO-0104', 2], ['Seed Riders', 'SEED-SO-0107', 1]])
    expect(groupsOf(rows, { kind: 'late' })[0]!.order).toBe('SEED-SO-0107')
    expect(groupsOf(rows, { kind: 'customer', code: 'SEED-C2' })).toHaveLength(1)
    expect(customersOf(rows).map((customer) => customer.name)).toEqual(['Seed Racing', 'Seed Riders'])
  })

  it('since: the time today, "yesterday", then the day', () => {
    const now = new Date('2026-12-22T12:00:00.000Z')
    expect(sinceOf('2026-12-22T08:40:00.000Z', now).kind).toBe('time')
    expect(sinceOf('2026-12-21T08:40:00.000Z', now).kind).toBe('yesterday')
    expect(sinceOf('2026-12-18T08:40:00.000Z', now).kind).toBe('date')
    expect(sinceOf(null, now).kind).toBe('none')
  })

  it('a choice is of one kind; a check with a page of its own is always alone', () => {
    const rows = [L, XL, RELEASE, PLAN]
    expect(toggled(['bnd-1'], XL, rows)).toEqual(['bnd-1', 'bnd-2'])
    expect(toggled(['bnd-1', 'bnd-2'], L, rows)).toEqual(['bnd-2'])
    expect(toggled(['bnd-1'], RELEASE, rows)).toEqual(['bnd-3'])
    expect(toggled(['bnd-1'], PLAN, rows)).toEqual(['bnd-4'])
    expect(toggled(['bnd-4'], PLAN, rows)).toEqual([])
    expect(allOf(rows)).toEqual(['bnd-1', 'bnd-2'])
    expect(allOf([{ ...L, onHold: true }, RELEASE])).toEqual(['bnd-3'])
  })

  it('somebody else checked one of the chosen meanwhile: it leaves the choice', () => {
    expect(stillThere(['bnd-1', 'bnd-2'], { waiting: [L, { ...XL, state: 'RELEASE' }] })).toEqual(['bnd-1'])
    expect(stillThere(['bnd-1'], { waiting: [] })).toEqual([])
  })
})

describe('what was looked at', () => {
  it('the step\'s own list and the nine points stand there; "All good" ticks them and keeps "not on this garment"', () => {
    expect(POINTS.map((point) => point.key)).toEqual(['step:STITCH', 'step:SIZE', 'EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE', 'ZIPS', 'REFLECTIVES', 'ARMOUR_FITTED'])
    const draft = allGood(POINTS, marked(NEW_DRAFT, 'ANIMAL_ORIGIN_PHRASE', 'NOT_ON_IT'))
    expect(draft.marks.ANIMAL_ORIGIN_PHRASE).toBe('NOT_ON_IT')
    expect(draft.marks.CE_MARK).toBe('GOOD')
    expect(marked(draft, 'CE_MARK', 'GOOD').marks.CE_MARK).toBeUndefined()
  })

  it('a basket added was looked at by nobody: the ticks go; one taken away leaves the others as they are', () => {
    expect(draftFor(GOOD, ['bnd-1'], ['bnd-1', 'bnd-2'])).toEqual(NEW_DRAFT)
    const draft = faulted(GOOD, 'bnd-2', 'ZIPS', 'stiff')
    expect(draftFor(draft, ['bnd-1', 'bnd-2'], ['bnd-1'])).toEqual({ ...GOOD, faults: {} })
  })

  it('the press sends exactly what was ticked, for each basket its own', () => {
    expect(passBody(L, checkBasket(), GOOD, 'press-0001')).toEqual({
      bundleId: 'bnd-1',
      clientEventId: 'press-0001',
      points: ['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE', 'ZIPS', 'REFLECTIVES', 'ARMOUR_FITTED'],
      steps: ['STITCH', 'SIZE'],
    })
    const draft = faulted(allGood(POINTS, marked(NEW_DRAFT, 'ANIMAL_ORIGIN_PHRASE', 'NOT_ON_IT')), 'bnd-2', 'ZIPS', ' One zip is stiff ')
    const body = passBody(XL, checkBasket(), draft, 'press-0002')
    expect(body.points).toContain('NA_ANIMAL_ORIGIN_PHRASE')
    expect(body.points).not.toContain('ZIPS')
    expect(body.faults).toEqual([{ code: 'ZIPS', note: 'One zip is stiff' }])
    // The fault is of that basket only.
    expect(passBody(L, checkBasket(), draft, 'press-0003').faults).toBeUndefined()
    // A checked basket is released from its signed check: nothing is answered again.
    expect(passBody(RELEASE, undefined, GOOD, 'press-0004')).toEqual({ bundleId: 'bnd-3', clientEventId: 'press-0004' })
  })
})

describe('what these garments have', () => {
  it('a point that is on none of them is not asked, and never sent', () => {
    const plain = checkBasket()
    const shirt = { ...plain, quality: { ...plain.quality!, notOnIt: ['CE_MARK', 'EN17092_CLASS_LABEL', 'REFLECTIVES', 'ARMOUR_FITTED'] } }
    const points = pointsOf([shirt])
    expect(points.map((point) => point.key)).not.toContain('CE_MARK')
    expect(points.map((point) => point.key)).toEqual(expect.arrayContaining(['SIZE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE', 'ZIPS']))
    expect(Object.keys(allGood(points, NEW_DRAFT).marks)).not.toContain('ARMOUR_FITTED')
    // One of them has it: it is asked, and the server knows for whom.
    expect(pointsOf([shirt, plain])).toEqual(pointsOf([plain]))
  })
})

describe('the press', () => {
  const held = (draft: Draft, basket = checkBasket(), rows = [L]) => pressHeld({ rows, baskets: [basket], points: POINTS, draft })?.key ?? null

  it('waits for every point, for the words of a fault, for the rights and for the statement', () => {
    expect(pressHeld({ rows: [L], baskets: null, points: [], draft: NEW_DRAFT })?.key).toBe('held.reading')
    expect(pressHeld({ rows: [L], baskets: [checkBasket()], points: POINTS, draft: NEW_DRAFT })).toEqual({ key: 'held.points', count: 11 })
    expect(held(GOOD)).toBeNull()
    expect(held(faulted(GOOD, 'bnd-1', 'ZIPS', ''))).toBe('held.words')
    expect(held(faulted(GOOD, 'bnd-1', 'ZIPS', 'stiff'))).toBeNull()
    const rights = { mayPass: true, mayOverFault: false, statementNeeded: false }
    expect(held(faulted(GOOD, 'bnd-1', 'ZIPS', 'stiff'), checkBasket({ check: { rights, standing: null } }))).toBe('held.noFaultRight')
    expect(held(GOOD, checkBasket({ check: { rights: { ...rights, mayPass: false }, standing: null } }))).toBe('held.noRight')
    const unnamed = checkBasket({ check: { rights: { ...rights, statementNeeded: true }, standing: null } })
    expect(held(GOOD, unnamed)).toBe('held.statement')
    expect(held({ ...GOOD, statement: true }, unnamed)).toBeNull()
    expect(held(GOOD, checkBasket(), [{ ...L, onHold: true }])).toBe('held.onHold')
  })

  it('a fault, or the rule of the customer, asks a second person for that basket only', () => {
    const split = splitOf([L, XL], faulted(GOOD, 'bnd-2', 'ZIPS', 'stiff'))
    expect(split.now.map((row) => row.size)).toEqual(['L'])
    expect(split.second.map((row) => row.size)).toEqual(['XL'])
    expect(splitOf([{ ...L, secondName: true }], GOOD).now).toEqual([])
  })

  it('a paper that is missing is known before the press: the button says what will really happen', () => {
    const xl = checkBasket({ basket: { id: 'bnd-2', code: 'B-000392', workOrderId: 'wo-1' }, check: { rights: { mayPass: true, mayOverFault: true, statementNeeded: false, waits: [PAPER] }, standing: null } })
    const ahead = aheadOf([L, XL], [checkBasket(), xl])
    const words = (rows: readonly (typeof L)[], draft: Draft = GOOD) => pressWords(rows, splitOf(rows, draft, ahead))
    expect(words([L])).toEqual({ key: 'press.release' })
    expect(words([XL])).toEqual({ key: 'press.passed' })
    expect(words([L, XL])).toEqual({ key: 'press.partly', params: { count: 2, now: 1 } })
    expect(words([XL, { ...XL, secondName: true }])).toEqual({ key: 'press.passedMany', params: { count: 2 } })
    // Said once, for the sizes that wait for it; for all of them without a size.
    expect(aheadGroups([L, XL], ahead)).toEqual([{ wait: PAPER, sizes: 'XL' }])
    expect(aheadGroups([XL], ahead)).toEqual([{ wait: PAPER, sizes: null }])
  })

  it('a label nobody can print: the reason makes the press release, and goes with it; a paper that is missing still holds', () => {
    const bare = checkBasket({ check: { rights: { mayPass: true, mayOverFault: true, statementNeeded: false, waits: [LABEL] }, standing: null } })
    const ahead = aheadOf([L], [bare])
    const press = (reason: string, waits = ahead.get('bnd-1')!) => pressWords([L], splitOf([L], GOOD, new Map([['bnd-1', stillWaits(waits, reason)]]))).key
    expect([press(''), press('no'), press('It is on it.')]).toEqual(['press.passed', 'press.passed', 'press.release'])
    expect(press('It is on it.', [LABEL, PAPER])).toBe('press.passed')
    expect(press('It is on it.', [{ ...LABEL, mine: false }])).toBe('press.passed')
    expect(passBody(L, bare, GOOD, 'press-1', { reason: ' It is on it. ', waits: [LABEL] }).override).toEqual({ reason: 'It is on it.', codes: ['GARMENT_LABELS_OUTSIDE'] })
    expect(passBody(L, bare, GOOD, 'press-1', { reason: '', waits: [LABEL] })).not.toHaveProperty('override')
    expect(passBody(RELEASE, undefined, GOOD, 'press-1', { reason: 'It is on it.', waits: [LABEL] })).toEqual({ bundleId: 'bnd-3', clientEventId: 'press-1', override: { reason: 'It is on it.', codes: ['GARMENT_LABELS_OUTSIDE'] } })
  })

  it('checked baskets that wait for their label are released with the reason; said once for an order, it stands for its next pieces', () => {
    const standing = { inspectionId: 'insp-1', passedAt: '2026-12-22T09:31:00.000Z', mine: true, faults: null, waits: [LABEL], secondPerson: null, mayRelease: true }
    const read = checkBasket({ basket: { id: 'bnd-3', code: 'B-000393', workOrderId: 'wo-1' }, check: { rights: null, standing } })
    expect(releaseHeldBy([RELEASE], [read], '')).toEqual({ key: 'held.labelReason' })
    expect(releaseHeldBy([RELEASE], [read], 'It is on it.')).toBeNull()
    expect(releaseHeldBy([RELEASE], [checkBasket({ ...read, check: { rights: null, standing: { ...standing, waits: [PAPER], mayRelease: false } } })], 'It is on it.')).toEqual({ key: 'held.waits' })
    const said = new Map([['wo-1', 'It is on it.']])
    expect([labelReasonOf([L, XL], said), labelReasonOf([L, OTHER], said), labelReasonOf([L], new Map())]).toEqual(['It is on it.', '', ''])
  })

  it('the way to add it: only for whoever may, at the place where it is done', () => {
    expect(wayTo({ ...PAPER, mine: false }, '/w/SEED')).toBeNull()
    expect(wayTo(PAPER, '/w/SEED')).toEqual({ key: 'CERTIFICATE', href: '/w/SEED/compliance/certificates?new=1' })
    expect(wayTo({ ...PAPER, code: 'DOCUMENTS', papers: ['USER_INFORMATION'] }, '/w/SEED')).toEqual({ key: 'USER_INFORMATION', href: '/w/SEED/compliance/declarations?new=1&style=style-1&newKind=USER_INFORMATION' })
    expect(wayTo({ ...PAPER, code: 'DOCUMENTS', papers: ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION'] }, '/w/SEED')).toMatchObject({ key: 'DECLARATION' })
    expect(wayTo({ ...PAPER, code: 'LABELS' }, '/w/SEED')).toBeNull()
  })

  it('what came back: released, still waiting, refused', () => {
    const wait = { code: 'DOCUMENTS', message: '', fix: '', paper: true, people: [], toldAt: null }
    const answer = { bundleId: 'bnd-1', code: 'B-000391', released: true, release: { id: 'rel-1' }, waits: [], labels: { printed: 1, problem: null } }
    const outcome = outcomeOf(
      [
        { bundleId: 'bnd-1', answer, problem: null },
        { bundleId: 'bnd-2', answer: { ...answer, bundleId: 'bnd-2', code: 'B-000392', released: false, release: null, waits: [wait] }, problem: null },
        { bundleId: 'bnd-3', answer: null, problem: { code: 'CHECK_NOT_HERE', message: 'Not here.', fix: null } },
      ],
      () => 'B-000393',
    )
    expect(outcome.released).toEqual([{ bundleId: 'bnd-1', code: 'B-000391', releaseId: 'rel-1' }])
    expect(outcome.waits.map((row) => row.code)).toEqual(['B-000392'])
    expect(outcome.problems).toEqual([{ bundleId: 'bnd-3', code: 'B-000393', message: 'Not here.', fix: null }])
  })

  it('goes to the one command for many, the send back to the move with its word', async () => {
    const writes: { path: string; body: unknown }[] = []
    const request = async <T,>(_method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
      writes.push({ path, body: options.body })
      return (path.endsWith('/move') ? { groupId: 'grp-1', moved: 1, stay: 0, stayWords: [] } : { results: [] }) as T
    }
    const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
    await passBaskets(api, [{ bundleId: 'bnd-1', clientEventId: 'press-0001' }], 'list:made-up')
    await sendBack(api, { bundleIds: ['bnd-1'], toOperationId: 'op-sew', note: 'Zips', clientEventId: 'back-0001' })
    expect(writes).toEqual([
      { path: '/production/baskets/pass-and-release', body: { baskets: [{ bundleId: 'bnd-1', clientEventId: 'press-0001' }] } },
      { path: '/production/baskets/move', body: { bundleIds: ['bnd-1'], toOperationId: 'op-sew', note: 'Zips', clientEventId: 'back-0001', kind: 'BACK', reason: 'REDO' } },
    ])
  })

  it('sent back: to the step just before, or the one picked; each work order its own act', () => {
    const second = checkBasket({ basket: { id: 'bnd-5', code: 'B-000388', workOrderId: 'wo-2' } })
    expect(backMoves([L, XL], [checkBasket()], null)).toEqual([{ toOperationId: 'op-sew', bundleIds: ['bnd-1', 'bnd-2'] }])
    expect(backMoves([L], [checkBasket()], 'op-cut')).toEqual([{ toOperationId: 'op-cut', bundleIds: ['bnd-1'] }])
    expect(backMoves([L, OTHER], [checkBasket(), second], null)).toHaveLength(2)
    // Each basket is read by itself, and still it is one move for each work order.
    expect(backMoves([L, XL], [checkBasket(), checkBasket({ basket: { id: 'bnd-2', code: 'B-000392', workOrderId: 'wo-1' } })], null)).toHaveLength(1)
  })
})

describe('the page', () => {
  const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['quality', CHECK_NS, 'ds-words']) }, element))
  const model = (extra: Partial<QualityCheckModel> = {}): QualityCheckModel => ({
    prefix: '/w/SEED',
    tab: 'waiting',
    checks: { value: checksRead({ waiting: [L, XL, RELEASE] }), problem: null },
    live: 'live',
    now: new Date('2026-12-22T12:00:00.000Z'),
    show: { kind: 'all' },
    chosen: [],
    baskets: { value: null, problem: null },
    draft: NEW_DRAFT,
    labelReason: '',
    notGood: null,
    back: null,
    busy: false,
    outcome: null,
    notice: null,
    signer: 'Seed Quality',
    can: { orders: true, workOrders: true, bundles: true, record: true, reverse: true },
    ...extra,
  })
  const page = (extra: Partial<QualityCheckModel> = {}, locale: 'en' | 'it' = 'en') => draw(createElement(QualityCheckView, { model: model(extra), onAction: () => undefined }), locale)
  const LEFT_KEY = /[\s>"](?:held|press|group|point|col|tag|wait|page|outcome|empty|tab|show)\.[a-zA-Z_]+/

  it('no key is left in English and Italian, on every tab', () => {
    const checks = { value: checksRead({ waiting: [L], notGood: [{ ...L, note: 'Zips', sentAt: '2026-12-22T09:00:00.000Z' }], released: [releasedRow()] }), problem: null }
    for (const locale of ['en', 'it'] as const) for (const tab of ['waiting', 'notGood', 'released'] as const) expect(page({ checks, tab, chosen: ['bnd-1'], baskets: { value: [checkBasket()], problem: null }, draft: GOOD }, locale).match(LEFT_KEY)?.[0] ?? null, `${locale} ${tab}`).toBeNull()
  })

  it('every point stands on the screen by its name before "All good"; the button names what the press does', () => {
    const html = page({ chosen: ['bnd-1', 'bnd-2'], baskets: { value: [checkBasket()], problem: null } })
    for (const words of ['Stitching', 'Measures', 'EN 17092 class', 'CE mark', 'care', 'fibres', 'animal parts', 'zips', 'reflectives', 'All good', '3 groups, 11 points']) expect(html, words).toContain(words)
    expect(html).toContain('Passed and release 2')
    expect(page({ chosen: ['bnd-1', 'bnd-2'], baskets: { value: [checkBasket()], problem: null }, draft: faulted(GOOD, 'bnd-2', 'ZIPS', 'stiff') })).toContain('Release L · Ask for XL')
    expect(page({ checks: { value: checksRead({ waiting: [{ ...L, secondName: true }] }), problem: null }, chosen: ['bnd-1'], baskets: { value: [checkBasket()], problem: null }, draft: GOOD })).toContain('Passed. Ask for the second name')
  })

  it('a checked basket says what its release waits for, and that somebody was told only when they were', () => {
    const wait = { code: 'DOCUMENTS', message: '', fix: '', paper: true, people: [{ name: 'Seed Owner', where: 'OFFICE' as const }], toldAt: null }
    const standing = { inspectionId: 'insp-1', passedAt: '2026-12-22T09:31:00.000Z', mine: true, faults: null, waits: [wait], secondPerson: null, mayRelease: false }
    const basket = checkBasket({ basket: { id: 'bnd-3', code: 'B-000393', workOrderId: 'wo-1' }, check: { rights: null, standing } })
    const html = page({ chosen: ['bnd-3'], baskets: { value: [basket], problem: null } })
    expect(html).toContain('The EU declaration or the paper for the user is missing.')
    expect(html).toContain('Who can: Seed Owner (in the office).')
    expect(html).not.toContain('Told at')
    expect(html).toContain('/w/SEED/quality/inspections/insp-1')
  })

  it('what is missing stands above the points before anybody signs, with the button for who may add it, and the press says "Passed"', () => {
    const rights = { mayPass: true, mayOverFault: true, statementNeeded: false }
    const withPaper = (mine: boolean) => page({ chosen: ['bnd-1'], baskets: { value: [checkBasket({ check: { rights: { ...rights, waits: [{ ...PAPER, mine }] }, standing: null } })], problem: null }, draft: GOOD })
    const mine = withPaper(true)
    expect(mine).toContain('The check can be done now. The release waits:')
    expect(mine).toContain('The certificate is missing.')
    expect(mine).toContain('href="/w/SEED/compliance/certificates?new=1"')
    expect(mine).toContain('Add the certificate')
    expect(mine).not.toContain('Who can:')
    expect(mine).not.toContain('Passed and release')
    const other = withPaper(false)
    expect(other).toContain('Who can: Seed Owner (in the office).')
    expect(other).not.toContain('Add the certificate')
  })

  it('no garment label can be printed: why, the reasons on the page, and the press that then releases', () => {
    const rights = { mayPass: true, mayOverFault: true, statementNeeded: false, waits: [LABEL] }
    const bare = { value: [checkBasket({ check: { rights, standing: null } })], problem: null }
    const open = page({ chosen: ['bnd-1'], baskets: bare, draft: GOOD })
    for (const words of ['This order was started without a garment label.', 'Release it without the label: why?', 'The label is on the garment already.', 'In your words']) expect(open).toContain(words)
    expect(open).not.toContain('Passed and release')
    expect(page({ chosen: ['bnd-1'], baskets: bare, draft: GOOD, labelReason: 'The label is on the garment already.' })).toContain('Passed and release')
    const coming = { value: [checkBasket({ check: { rights: { ...rights, waits: [LABEL], labelToCome: true }, standing: null } })], problem: null }
    // A paper is missing: the press prints no label yet, and nobody can look at one.
    const paper = { value: [checkBasket({ check: { rights: { ...rights, waits: [PAPER], labelToCome: true }, standing: null } })], problem: null }
    expect(page({ chosen: ['bnd-1'], baskets: paper, draft: NEW_DRAFT })).toContain('It is not on the garment yet')
    expect(page({ chosen: ['bnd-1'], baskets: coming, draft: NEW_DRAFT })).toContain('Look at it once when it is sewn in, with one press.')
    expect(page({ chosen: ['bnd-1'], baskets: coming, draft: NEW_DRAFT, labelReason: 'The label is on the garment already.' })).not.toContain('It is not on the garment yet')
    // A number on each garment: no reason passes it; the label is made here, in one press.
    const numbered = page({ chosen: ['bnd-1'], baskets: { value: [checkBasket({ check: { rights: { ...rights, waits: [{ ...LABEL, pass: null, people: [] }] }, standing: null } })], problem: null }, draft: GOOD, labelAct: (styleId, said) => createElement('li', null, said, createElement('button', { type: 'button' }, `Make the standard label (${styleId})`)) })
    expect(numbered).toContain('Each garment of this product has its own number, and the label carries it.')
    expect(numbered).toContain('Make the standard label (style-1)')
    expect(numbered).not.toContain('Release it without the label: why?')
    const standing = { inspectionId: 'insp-1', passedAt: '2026-12-22T09:31:00.000Z', mine: true, faults: null, waits: [LABEL], secondPerson: null, mayRelease: true }
    const waits = page({ chosen: ['bnd-3'], baskets: { value: [checkBasket({ basket: { id: 'bnd-3', code: 'B-000393', workOrderId: 'wo-1' }, check: { rights: null, standing } })], problem: null } })
    expect(waits).toContain('Release it without the label: why?')
    expect(waits).toContain('Say first why it goes without the garment label.')
  })

  it('the other checks stay one press away; Released has Undo only while it is open, and "Take back…" for later', () => {
    const html = page({ tab: 'released', checks: { value: checksRead({ released: [releasedRow(), releasedRow({ releaseId: 'rel-2', code: 'B-000381', undo: false })] }), problem: null } })
    expect(html).toContain('href="/w/SEED/quality/inspections"')
    expect(html).toContain('Check a delivery…')
    expect(html.match(/Undo the release of/g)).toHaveLength(1)
  })

  it('empty: "No suit waits for a check."', () => {
    expect(page({ checks: { value: checksRead(), problem: null } })).toContain('No suit waits for a check.')
  })
})

describe('why a piece goes without its label is kept while the tab is open', () => {
  it('by work order; what is empty or is not ours is not kept', () => {
    const said = new Map([['wo-1', 'The label is on it.'], ['wo-2', ' ']])
    expect([...saidFrom(saidText(said))]).toEqual([['wo-1', 'The label is on it.']])
    for (const text of [null, '', '{"a":1}', '[["wo-1"]]', '[1]']) expect(saidFrom(text).size, String(text)).toBe(0)
    expect(saidFrom(saidText(new Map(Array.from({ length: 60 }, (_, at) => [`wo-${at}`, 'Made up'])))).has('wo-59')).toBe(true)
  })
})
