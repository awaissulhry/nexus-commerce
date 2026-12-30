import { checkPinTyped, keepCheckPin, minutesLeft } from './check-pin'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { I18nProvider } from '../../../lib/i18n/provider'
import { CATALOGUE, createScopedTranslator, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { FAULT_WORDS, faultOfNote } from '@nexus/factory-domain/quality/final/tiles'
import { LABEL_WAITS } from '@nexus/factory-domain/quality/release/basket'
import { passAndRelease, undoRelease, type BasketCheck, type BasketRead, type QualityStep, type StandingCheck } from '../api'
import { BasketDock } from '../dock/BasketDock'
import { QcCard } from '../dock/QcCard'
import { atQuality, basketHome, basketRead } from '../fixtures'
import { dockOf, homeOf, qualityOf, viewOf } from '../model'
import { refusalWordsOf } from '../refusal'
import { runReleaseUndo } from '../undo/release'
import { AheadCard, CheckCard } from './CheckCard'
import { checkedOnItsPage, marksOf, opensPoints, openTiles, passesHere, releasesToo, signAfter, signOpened, takenOff, tapOf, ticked, toCheckOf, waitWordsOf, waitingCheckOf, waitsAheadOf, notReleasedWords, withoutItsLabel } from './model'
import { SizeChip } from './SizeChip'

/**
 * The final check on the phone: the points stand on the screen before the tick and the tick carries them; the last tick turns Passed into
 * "Passed and release" for who may release; what a checked basket waits for; "Not good" with one word; the home's "To check".
 */
const LOCALES = ['en', 'it', 'ur'] as const
const draw = (element: ReactElement, locale: (typeof LOCALES)[number] = 'en') =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-final']), children: element }) }))

const TILES: BasketCheck = { way: { way: 'TILES', why: null }, rights: { mayPass: true, statementNeeded: false }, standing: null }
const STANDING: StandingCheck = { passedAt: '2026-12-22T09:31:00.000Z', mine: true, faults: null, release: null, waits: [], secondPerson: null, mayRelease: false }

const plain = (code: string, words: string, done = false): QualityStep => ({ code, words, icon: null, required: true, photo: false, done, ticked: done, points: [] })
const LABELS: QualityStep = {
  ...plain('LABELS', 'Labels'),
  points: ['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE'].map((code) => ({ code, answer: null })),
}
const ARMOUR: QualityStep = { ...plain('ARMOUR', 'Armour'), points: [{ code: 'ARMOUR_FITTED', answer: null }] }

const checked = (steps: readonly QualityStep[], check: BasketCheck | null, extra: Partial<BasketRead> = {}): BasketRead =>
  atQuality(0, { quality: { atQuality: true, ticks: { required: steps.length, done: steps.filter((step) => step.done).length }, photos: { required: 0, done: 0 }, steps: [...steps] }, check, ...extra })
const dockOfRead = (read: BasketRead) => {
  const view = viewOf(read)!
  return dockOf({ view, scanned: false, leader: false, designPending: false, stepsReady: true, quality: qualityOf(view.quality, view.quality?.steps ?? []) })
}

describe('the tiles and their points', () => {
  it('a tile with points opens them; a plain one is ticked by its tap, and its tick comes off by the next', () => {
    expect(opensPoints(LABELS)).toBe(true)
    expect(tapOf(LABELS)).toBe('points')
    expect(tapOf({ ...LABELS, done: true })).toBe('points')
    expect(tapOf(plain('STITCH', 'Stitching'))).toBe('tick')
    expect(tapOf(plain('STITCH', 'Stitching', true))).toBe('takeOff')
    expect(tapOf({ ...plain('FRONT', 'Front'), photo: true })).toBe('photo')
    expect(tapOf({ ...plain('FRONT', 'Front', true), photo: true })).toBeNull()
  })

  it('the tick carries every point that stood on the screen, one that is not on this garment as such', () => {
    expect(marksOf(LABELS, ['ANIMAL_ORIGIN_PHRASE'])).toEqual(['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'NA_ANIMAL_ORIGIN_PHRASE'])
    const [step] = ticked([LABELS], 'LABELS', ['ANIMAL_ORIGIN_PHRASE'])
    expect(step).toMatchObject({ done: true, ticked: true })
    expect(step!.points!.map((point) => point.answer)).toEqual(['GOOD', 'GOOD', 'GOOD', 'GOOD', 'GOOD', 'NOT_ON_IT'])
    expect(takenOff([step!], 'LABELS')[0]).toMatchObject({ done: false, ticked: false, points: LABELS.points })
  })

  it('the card: a done tile stays a button, a tile with several points opens them for what is not on the garment, a tile of one point says it at once; "8 of 8" from the steps', () => {
    const steps = [plain('STITCH', 'Stitching', true), LABELS, ARMOUR]
    const card = draw(createElement(QcCard, { model: { steps, progress: { done: 1, total: 3, complete: false }, back: null, busy: false, tiles: true }, onAction: () => undefined }))
    expect(card).toContain('1 of 3')
    expect(card.match(/aria-haspopup="dialog"/g)).toHaveLength(1)
    expect(card.match(/Not on it/g)).toHaveLength(2)
    expect(card).toMatch(/data-done="true"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-done="true"/)
  })

  it('an open tile has its points written on it: one tap says that each of them is good, and beside it one opens them for what is not on this garment', () => {
    const tree = (steps: readonly QualityStep[]) => draw(createElement(QcCard, { model: { steps, progress: { done: 0, total: 1, complete: false }, back: null, busy: false, tiles: true }, onAction: () => undefined }))
    const card = tree([LABELS])
    for (const words of ['CE marking', 'Size label', 'Care label', 'Fibre composition label', 'Not on it']) expect(card, words).toContain(words)
    expect(marksOf(LABELS, [])).toEqual(LABELS.points!.map((point) => point.code))
    // Another person's tick is not the signer's: the tile is open for them, and says so beside its points.
    const others = tree([{ ...LABELS, ticked: true }])
    expect(others).toContain('CE marking')
    expect(others).toContain('Someone else ticked this.')
  })
})

describe('packing', () => {
  it('the point itself stands on its tile: one tap says it is there, one that this garment has none', () => {
    const user: QualityStep = { ...plain('USER_INFORMATION', 'Paper for the user'), points: [{ code: 'USER_INFORMATION', answer: null }] }
    const card = draw(createElement(QcCard, { model: { steps: [user], progress: { done: 0, total: 1, complete: false }, back: null, busy: false, tiles: true, packing: true }, onAction: () => undefined }))
    expect(card).toContain('Before it is packed')
    expect(card).toContain('User information in the market&#x27;s languages')
    expect(card).toContain('Not on it')
    expect(card).not.toContain('aria-haspopup')
  })
})

describe('"Passed and release"', () => {
  it('only the last tick turns Passed into it, only for who may check and release here, and "Not good" stands beside it', () => {
    const all = [plain('STITCH', 'Stitching', true), { ...LABELS, done: true }, { ...ARMOUR, done: true }]
    expect(dockOfRead(checked(all, TILES))).toMatchObject({ kind: 'working', main: 'release', held: false, notGood: true })
    expect(dockOfRead(checked([...all.slice(0, 2), ARMOUR], TILES))).toMatchObject({ main: 'passed', held: true, notGood: true })
    expect(dockOfRead(checked(all, { ...TILES, rights: { mayPass: false, statementNeeded: false } }))).toMatchObject({ main: 'passed' })
    expect(dockOfRead(checked(all, null))).toMatchObject({ main: 'passed' })
    expect(dockOfRead(checked(all, { ...TILES, way: { way: 'PAGE', why: 'PLAN' } }))).toMatchObject({ main: 'passed' })
  })

  it('a check on its own page is said so; a basket of parts has no such line', () => {
    expect(passesHere(TILES)).toBe(true)
    expect(checkedOnItsPage({ ...TILES, way: { way: 'PAGE', why: 'PLAN' } })).toBe(true)
    expect(checkedOnItsPage({ ...TILES, way: { way: 'PAGE', why: 'PART' } })).toBe(false)
  })

  it('the button says "Passed" while the press would not release: a paper is missing, or another person releases it', () => {
    const all = [plain('STITCH', 'Stitching', true)]
    const rights = { mayPass: true, statementNeeded: false, secondName: false, waits: [] }
    expect(dockOfRead(checked(all, { ...TILES, rights }))).not.toHaveProperty('waits')
    const paper = { code: 'CERTIFICATE', paper: true, people: [], toldAt: null }
    for (const held of [{ ...rights, waits: [paper] }, { ...rights, secondName: true }]) {
      const dock = dockOfRead(checked(all, { ...TILES, rights: held }))
      expect(dock).toMatchObject({ main: 'release', waits: true })
      const html = draw(createElement(BasketDock, { model: { dock, next: null, here: null, canAsk: false, busy: false, problem: null }, onAction: () => undefined }))
      expect(html).toContain('Passed')
      expect(html).not.toContain('Passed and release')
    }
    expect(waitsAheadOf({ ...TILES, rights: { ...rights, mayPass: false, waits: [paper] } })).toEqual([])
  })

  it('no garment label can be printed: the reason makes the button release, goes with the press, and is said where it is signed', () => {
    const label = { code: 'LABELS', paper: false, people: [], toldAt: null, mine: true, pass: 'GARMENT_LABELS_OUTSIDE', label: 'NO_TEMPLATE' }
    const check: BasketCheck = { ...TILES, rights: { mayPass: true, statementNeeded: false, secondName: false, waits: [label] } }
    const read = checked([plain('STITCH', 'Stitching', true)], check)
    const view = viewOf(read)!
    const dock = (labelReason: string | null) => dockOf({ view, scanned: false, leader: false, designPending: false, stepsReady: true, quality: qualityOf(view.quality, view.quality?.steps ?? []), labelReason })
    expect(dock(null)).toMatchObject({ main: 'release', waits: true })
    expect(dock('It is on it.')).not.toHaveProperty('waits')
    expect(releasesToo({ ...check, rights: { ...check.rights!, waits: [label, { ...label, code: 'CERTIFICATE', pass: null, label: null }] } }, 'It is on it.')).toBe(false)
    const press = (act: 'pass' | 'release', given: BasketCheck, labelReason: string | null) => signOpened({ act, clientEventId: 'press-0004', operationId: 'op-5', check: given, labelReason }).body.override
    expect(press('pass', check, 'It is on it.')).toEqual({ reason: 'It is on it.', codes: ['GARMENT_LABELS_OUTSIDE'] })
    expect(press('pass', check, null)).toBeUndefined()
    expect(press('pass', TILES, 'It is on it.')).toBeUndefined()
    expect(press('release', { way: null, rights: null, standing: { ...STANDING, waits: [label], mayRelease: true } }, 'It is on it.')).toMatchObject({ reason: 'It is on it.' })
  })

  it('a label that cannot print says why in the words of the phone, in every language, and the way out stays', () => {
    const why = { size: '50', printer: { code: 'LBL-1', widthMm: 100, heightMm: 50 }, label: { widthMm: '50', heightMm: '80' } }
    for (const locale of LOCALES)
      for (const label of LABEL_WAITS) {
        const wait = { code: 'LABELS', paper: false, people: [], toldAt: null, mine: true, pass: 'GARMENT_LABELS_OUTSIDE', label, labelWhy: why }
        const card = draw(createElement(CheckCard, { standing: { ...STANDING, waits: [wait], mayRelease: true }, busy: false, labelReason: null, language: locale, onRelease: () => undefined, onWithoutLabel: () => undefined }), locale)
        expect(card, `${locale} ${label}`).toContain('fw-ck-line')
        expect(card, `${locale} ${label}`).not.toMatch(/check\.label|\{(?:printer|holds|label|size)\}/)
        expect(card, `${locale} ${label}`).toContain('aria-haspopup="dialog"')
        if (locale === 'en' && label === 'PRINTER_TOO_SMALL') expect(card).toContain('The label printer LBL-1 holds 100 × 50 mm, this label is 50 × 80 mm.')
        if (locale === 'en' && label === 'NO_MEASURES') expect(card).toContain('Size 50 has no body measures yet.')
      }
  })

  it('a release that is refused names what is missing, never only "ask your team leader"', () => {
    const tb = createTranslator('en', CATALOGUE.en['floor-basket']!)
    for (const code of ['LABELS', 'GARMENT_LABELS_OUTSIDE']) expect(refusalWordsOf(code, tb)).toBe('Not released yet: the garment label is missing.')
    expect(refusalWordsOf('DOCUMENTS', tb)).toBe('Not released yet: the EU declaration or the user leaflet is missing.')
  })

  it('the phone says that a checked basket is not released, that its label is missing, and gives the way out itself', () => {
    const label = { code: 'LABELS', paper: false, people: [], toldAt: null, mine: true, pass: 'GARMENT_LABELS_OUTSIDE', label: 'NO_TEMPLATE' }
    const standing: StandingCheck = { ...STANDING, waits: [label], mayRelease: true }
    const card = (labelReason: string | null, locale: (typeof LOCALES)[number] = 'en') => draw(createElement(CheckCard, { standing, busy: false, labelReason, language: locale, onRelease: () => undefined, onWithoutLabel: () => undefined }), locale)
    const asked = card(null)
    for (const words of ['Passed. Not released yet.', 'The garment label is missing', 'This order was started without one. You can release it without the label, with a reason.', 'Release without the label…']) expect(asked).toContain(words)
    expect(asked).not.toContain('Your check is kept')
    const said = card('The label is on the garment already.', 'it')
    expect(said).toContain('L&#x27;etichetta è già sul capo.')
    expect(said).toContain('Rilascia')
    expect(said).not.toContain('Manca l&#x27;etichetta del capo')
    const ahead = draw(createElement(AheadCard, { waits: [label], onWithoutLabel: () => undefined }))
    expect(ahead).toContain('Release without the label…')
    expect(ahead).not.toContain('It is released when this is solved.')
  })

  it('what is signed is what will happen: "not released yet", and what is missing, in every floor language', () => {
    const wait = (code: string) => ({ code, paper: true, people: [], toldAt: null })
    const say = (locale: (typeof LOCALES)[number], codes: readonly string[]) => {
      const messages = messagesFor(locale, ['floor-basket'])
      return notReleasedWords(createScopedTranslator(locale === 'ur' ? 'en' : locale, messages, 'floor-basket'), codes.map(wait), locale)
    }
    expect(say('en', [])).toBeNull()
    expect(say('en', ['SECOND_PERSON'])).toBeNull()
    expect(say('en', ['CERTIFICATE'])).toBe('Not released yet: the certificate is missing.')
    expect(say('en', ['CERTIFICATE', 'DOCUMENTS', 'CERTIFICATE'])).toBe('Not released yet: the certificate and the EU declaration or the user leaflet are missing.')
    expect(say('it', ['CERTIFICATE'])).toBe('Non ancora rilasciato: manca il certificato.')
    expect(say('ur', ['CERTIFICATE'])).toBe('ابھی ریلیز نہیں: سرٹیفکیٹ موجود نہیں۔')
    expect(say('en', ['WORK_ORDER'])).toBe('Not released yet: an OK of the office is missing.')
  })

  it('the dock draws the three words in every floor language', () => {
    const dock = dockOfRead(checked([plain('STITCH', 'Stitching', true)], TILES))
    const words = { en: ['Not good', 'Passed and release'], it: ['Non va bene', 'Superato e rilascia'], ur: ['ٹھیک نہیں', 'پاس اور ریلیز'] }
    for (const locale of LOCALES) {
      const html = draw(createElement(BasketDock, { model: { dock, next: null, here: null, canAsk: false, busy: false, problem: null }, onAction: () => undefined }), locale)
      for (const word of words[locale]) expect(html, locale).toContain(word)
    }
  })

  it('one client id for the press: the PIN asked keeps the same body; a statement is asked first where no worker is named', () => {
    const held = signOpened({ act: 'pass', clientEventId: 'press-0001', operationId: 'op-5', check: TILES })
    expect(held).toMatchObject({ stage: 'sending', body: { clientEventId: 'press-0001', workOrderOperationId: 'op-5' } })
    const pin = signAfter(held, { kind: 'stepUp' })!
    expect(pin).toMatchObject({ stage: 'pin', busy: false, pinProblem: null, body: held.body })
    expect(signAfter(pin, { kind: 'stepUp' })).toMatchObject({ pinProblem: 'unavailable' })
    expect(signAfter(held, { kind: 'refused', code: 'CHECK_POINTS', message: '', fix: null })).toBeNull()
    expect(signOpened({ act: 'pass', clientEventId: 'press-0002', operationId: 'op-5', check: { ...TILES, rights: { mayPass: true, statementNeeded: true } } }).stage).toBe('statement')
    expect(signOpened({ act: 'release', clientEventId: 'press-0003', operationId: 'op-6', check: null }).body).toEqual({ clientEventId: 'press-0003' })
  })

  it('it is sent to the one command, never to the queue; its undo names the release', async () => {
    const writes: { path: string; body: unknown }[] = []
    const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
      if (method === 'GET') return {} as T
      writes.push({ path, body: options.body })
      const answer = { bundleId: 'bnd-1', code: 'B-0008D1', released: true, release: { id: 'rel-1' }, labels: { printed: 1, problem: null } }
      return (options.schema ? options.schema.parse(answer) : answer) as T
    }
    const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
    expect(await passAndRelease(api, 'bnd-1', { clientEventId: 'press-0001' })).toMatchObject({ ok: true, value: { release: { id: 'rel-1' } } })
    expect(await undoRelease(api, 'bnd-1', { clientEventId: 'undo-0001', releaseId: 'rel-1' })).toMatchObject({ ok: true })
    expect(await runReleaseUndo(api, false, { bundleId: 'bnd-1', releaseId: 'rel-1' })).toBe('failed')
    expect(await runReleaseUndo(api, true, { bundleId: 'bnd-1', releaseId: 'rel-1', actKey: 'undo-0002' })).toBe('undone')
    expect(writes).toEqual([
      { path: '/production/baskets/bnd-1/pass-and-release', body: { clientEventId: 'press-0001' } },
      { path: '/production/baskets/bnd-1/release/undo', body: { clientEventId: 'undo-0001', releaseId: 'rel-1' } },
      { path: '/production/baskets/bnd-1/release/undo', body: { clientEventId: 'undo-0002', releaseId: 'rel-1' } },
    ])
  })
})

describe('the tiles while the garment has no label', () => {
  const tile = (code: string, points: readonly string[], done = false) => ({ code, words: code, required: true, photo: false, done, points: points.map((point) => ({ code: point, answer: done ? ('GOOD' as const) : null })) })
  const steps = [tile('ZIPS', ['ZIPS', 'REFLECTIVES'], true), tile('LABELS', ['EN17092_CLASS_LABEL', 'SIZE_LABEL', 'CE_MARK', 'CARE_LABEL', 'FIBRE_COMPOSITION', 'ANIMAL_ORIGIN_PHRASE'])]
  const check: BasketCheck = { ...TILES, rights: { mayPass: true, statementNeeded: false, secondName: false, waits: [{ code: 'LABELS', paper: false, people: [], toldAt: null, mine: true, pass: 'GARMENT_LABELS_OUTSIDE', label: 'NO_PRINTER' }], labelToCome: true } }

  it('the label asks nothing and holds nothing: its label is still to come', () => {
    const shown = withoutItsLabel(steps, check, null)
    expect(shown[0]).toBe(steps[0])
    expect(shown[1]).toMatchObject({ done: true, toCome: true })
    expect(shown[1]!.points!.every((point) => point.answer === 'NOT_ON_IT')).toBe(true)
    expect(withoutItsLabel(steps, check, 'The label goes on before it leaves.')[1]).toMatchObject({ toCome: true })
  })

  it('on the garment already, or with a label that prints, it is looked at like every other tile', () => {
    expect(withoutItsLabel(steps, check, 'The label is on the garment already.')).toBe(steps)
    expect(withoutItsLabel(steps, { ...check, rights: { ...check.rights!, labelToCome: false } }, null)).toBe(steps)
    // A paper is missing, so the press prints no label yet: nobody can look at it, and no reason is asked for that.
    expect(withoutItsLabel(steps, { ...check, rights: { ...check.rights!, waits: [] } }, null)[1]).toMatchObject({ toCome: true })
  })
})

describe('a checked basket whose release waits', () => {
  const OTTO = { name: 'Otto Owner', where: 'OFFICE' as const }

  it('before the check already: what is missing and who adds it, and that the check can be done now', () => {
    const waits = [{ code: 'CERTIFICATE', paper: true, people: [OTTO], toldAt: null }, { code: 'LOTS', paper: false, people: [], toldAt: null }]
    const html = draw(createElement(AheadCard, { waits }))
    for (const words of ['The certificate is missing', 'Otto Owner adds it.', 'A material waits for its own release', 'The office clears it.', 'You can check it now.']) expect(html).toContain(words)
    expect(draw(createElement(AheadCard, { waits }), 'it')).toContain('Puoi controllarlo ora.')
  })

  it('a paper: what is missing, who adds it and when they were told; the check is kept; no Release for this reader', () => {
    const standing: StandingCheck = { ...STANDING, waits: [{ code: 'DOCUMENTS', paper: true, people: [OTTO], toldAt: '2026-12-22T09:32:00.000Z' }] }
    const html = draw(createElement(CheckCard, { standing, busy: false, onRelease: () => undefined }))
    expect(html).toContain('The EU declaration or the user leaflet is missing')
    expect(html).toContain('Otto Owner adds it.')
    expect(html).toContain('Told at')
    expect(html).toContain('Your check is kept')
    expect(html).toContain('Passed. Not released yet.')
    expect(html).not.toContain('>Release<')
    // Nobody was told: nothing says so.
    expect(draw(createElement(CheckCard, { standing: { ...standing, waits: [{ ...standing.waits[0]!, toldAt: null }] }, busy: false, onRelease: () => undefined }))).not.toContain('Told at')
  })

  it('a second person: the reason, who can now; "Release" for whoever may', () => {
    const standing: StandingCheck = { ...STANDING, faults: 'one zip is stiff', secondPerson: { people: [{ name: null, where: 'SIGNED_IN' }, OTTO], toldAt: null } }
    const mine = draw(createElement(CheckCard, { standing, busy: false, onRelease: () => undefined }))
    expect(mine).toContain('A second person must release it')
    expect(mine).toContain('one zip is stiff')
    expect(mine).toContain('An inspector')
    expect(mine).toContain('In the office')
    const other = draw(createElement(CheckCard, { standing: { ...standing, mine: false, mayRelease: true }, busy: false, onRelease: () => undefined }))
    expect(other).toContain('Release')
    expect(other).not.toContain('Who can do it now?')
  })

  it('opened from Quality while it stands at Packing: its page with "Next basket", not "another department"; a released one as before', () => {
    const elsewhere = { departmentId: 'dept-5', sameDepartment: false, onRoute: true, takeHereOperationId: null }
    const read = basketRead({ here: elsewhere, check: { way: null, rights: null, standing: STANDING } })
    expect(waitingCheckOf(read.check)).toBe(STANDING)
    expect(dockOfRead(read)).toEqual({ kind: 'nextBasket' })
    expect(dockOfRead(basketRead({ here: elsewhere, check: { way: null, rights: null, standing: { ...STANDING, release: { id: 'rel-1' } } } })).kind).not.toBe('nextBasket')
  })

  it('on a phone with no department picked, who signed it goes on to the next basket; another person sees the step as before', () => {
    const anywhere = { departmentId: null, sameDepartment: false, onRoute: true, takeHereOperationId: null }
    const of = (mine: boolean) => dockOfRead(basketRead({ here: anywhere, check: { way: null, rights: null, standing: { ...STANDING, mine } } })).kind
    expect([of(true), of(false) === 'nextBasket']).toEqual(['nextBasket', false])
  })

  it('a wait the phone has no words for says that something is open, never the server sentence', () => {
    expect(waitWordsOf('CERTIFICATE')).toBe('CERTIFICATE')
    expect(waitWordsOf('QUANTITY')).toBe('other')
  })
})

describe('"Not good" and the home', () => {
  it('the six words: the note keeps the English word, every reader reads it in their language; own words stay', () => {
    expect(FAULT_WORDS.map((fault) => fault.words.en)).toEqual(['Stitching', 'Measures', 'Logos', 'Colour', 'Zips', 'Damaged'])
    expect(faultOfNote('Zips', 'it')).toBe('Cerniere')
    expect(faultOfNote('the left sleeve is open', 'ur')).toBe('the left sleeve is open')
  })

  it('"To check": the baskets at Quality, then the checked ones that wait, once each; nobody else gets the list', () => {
    const [one, two, three] = basketHome().here
    const here = [{ ...one!, check: { state: 'TO_CHECK' as const } }, two!]
    const waits = [{ ...three!, check: { state: 'SECOND_PERSON' as const } }, here[0]!]
    expect(toCheckOf({ checks: { waits, released: [] } }, here)).toMatchObject({ rows: [{ code: one!.code }, { code: three!.code }], rest: [{ code: two!.code }] })
    expect(toCheckOf({ checks: null }, here)).toBeNull()
    const lists = homeOf(basketHome({ here, checks: { waits, released: [] } }), [])
    expect(lists.toCheck?.rows).toHaveLength(2)
    expect(lists.here.map((row) => row.code)).toEqual([two!.code])
    expect(homeOf(basketHome(), []).toCheck).toBeUndefined()
  })

  it('the size stands big', () => {
    expect(draw(createElement(SizeChip, { size: '52' }))).toContain('<bdi>52</bdi>')
  })
})

describe('one PIN for ten minutes', () => {
  it('the minutes left are whole ones, the last one until it is over', () => {
    const now = Date.parse('2026-12-23T09:00:00.000Z')
    expect(['2026-12-23T09:10:00.000Z', '2026-12-23T09:09:01.000Z', '2026-12-23T09:00:01.000Z', '2026-12-23T09:00:00.000Z', '2026-12-23T08:00:00.000Z'].map((until) => minutesLeft(until, now))).toEqual([10, 10, 1, 0, 0])
  })

  it('says whose name a check is signed in, on the points of a basket, never on the ticks of packing', () => {
    const card = (packing: boolean, asksPin = false) => draw(createElement(QcCard, { model: { steps: [LABELS], progress: { done: 0, total: 1, complete: false }, back: null, busy: false, tiles: true, packing, asksPin }, onAction: () => undefined }))
    keepCheckPin({ name: 'Ines Inspector', until: null })
    expect(card(false)).not.toContain('Ines Inspector')
    checkPinTyped(new Date(Date.now() + 10 * 60_000).toISOString())
    expect(card(false)).toContain('Quality: Ines Inspector, 10 minutes left.')
    expect(card(true)).not.toContain('Ines Inspector')
    // Where the signature asks the PIN each time ("I made none of these", a release that is left), nothing promises that it does not.
    expect(card(false, true)).not.toContain('Ines Inspector')
    // Gone with the person.
    keepCheckPin(null)
    checkPinTyped(new Date(Date.now() + 10 * 60_000).toISOString())
    expect(card(false)).not.toContain('Ines Inspector')
  })
})

describe('one press for every point of the garment', () => {
  const card = (steps: readonly QualityStep[], more: { readonly packing?: boolean } = {}) => draw(createElement(QcCard, { model: { steps, progress: { done: 0, total: steps.length, complete: false }, back: null, busy: false, tiles: true, ...more }, onAction: () => undefined }))
  const ZIPS: QualityStep = { ...plain('ZIPS', 'Zips'), points: [{ code: 'ZIPS', answer: null }, { code: 'REFLECTIVES', answer: null }] }

  it('speaks of every tile that is still open: not of a photo, of a plain step, of one that is answered, nor of a label that comes later', () => {
    const photo: QualityStep = { ...plain('FRONT', 'Front'), photo: true }
    expect(openTiles([ZIPS, { ...LABELS, toCome: true, done: true }, ARMOUR, photo, plain('CLEAN', 'Clean')]).map((step) => step.code)).toEqual(['ZIPS', 'ARMOUR'])
    expect(openTiles(ticked([ZIPS, ARMOUR], 'ZIPS')).map((step) => step.code)).toEqual(['ARMOUR'])
  })

  it('stands on the check while more than one tile is open; never at packing', () => {
    expect(card([ZIPS, ARMOUR])).toContain('All good')
    expect(card(ticked([ZIPS, ARMOUR], 'ZIPS'))).not.toContain('All good')
    expect(card([ZIPS, ARMOUR], { packing: true })).not.toContain('All good')
  })
})
