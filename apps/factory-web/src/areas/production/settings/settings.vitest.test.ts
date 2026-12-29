import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { Rules } from './api'
import { designScreen } from './fixtures'
import { bundleHeld, changeProblem, draftOf, floorRulesCan, heldFor, impactOf, letterBasis, letterDayIn, planOf, readinessOf, StepUpCancelled, subjectBody, tabOf, withStepUp } from './model'
import { ShowOneCard } from '../../../lib/one-card/OneCard'
import { FloorRulesView, NAMES_CARD } from './view/FloorRulesView'

const TOPS = [...new Set(Object.keys(CATALOGUE.en['floor-rules'] ?? {}).map((key) => key.split('.')[0]!))]
const LEFT_KEY = new RegExp(`(?:^|[\\s>"])(?:${TOPS.join('|')})\\.[a-zA-Z]+(?:\\.[a-zA-Z_]+)*`)
const draw = (model: unknown, locale: 'it' | 'en' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'floor-rules', 'lists']) }, createElement(FloorRulesView, { model } as never)))

const BASIS = { kind: 'UNION_AGREEMENT' as const, reference: 'Accordo RSU 14/2026', recordedAt: '2026-10-12T13:20:00.000Z', recordedById: null, recordedByName: null }
const rules = (over: Partial<Rules> = {}): Rules => ({ scanSubject: 'WORKER', isDefault: false, legalBasis: BASIS, standardBundleSize: 12, version: 3, updatedAt: null, ...over })
/** The design cases by id. */
const cases = Object.fromEntries(designScreen.cases.map((item) => [item.id, item.model.model]))
const AFFECTED = { openWorkOrders: 4, workersActive: 36, workersNotAcknowledged: 2, devicesWithoutStation: 1 }

describe('names on the floor, asked alone ("Get the factory ready")', () => {
  const alone = (id: string, locale: 'it' | 'en' = 'en') =>
    renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'floor-rules', 'lists', 'factory-setup']) }, createElement(ShowOneCard, { card: NAMES_CARD, children: createElement(FloorRulesView, { model: cases[id] as never }) })))

  it('the simple answer first, one press; names second, with what the law asks before; no other setting stands there', () => {
    const page = alone('default-no-basis')
    expect(page.indexOf('Write the station only')).toBeGreaterThan(0)
    expect(page.indexOf('Write the station only')).toBeLessThan(page.indexOf('The workers by name'))
    expect(page).toContain('an agreement with the union, a yes of the labour inspectorate, or the written opinion of your adviser')
    // It promises no more than it does: the letter and the paper are asked either way.
    expect(page).toContain('the letter to the workers and the paper on work data are needed too')
    expect(page).toMatch(/href="[^"]*\/admin\?show=points"/)
    expect(page).not.toMatch(/Bundle codes|Standard bundle size|role="radiogroup"|<select/)
    // Outside Italy the law's three answers are not asked, only the day of the letter.
    expect(alone('abroad-no-letter')).not.toContain('union')
    for (const locale of LOCALES) for (const id of ['default-no-basis', 'abroad-no-letter', 'station', 'worker-basis', 'supervisor']) expect(alone(id, locale), `${id} ${locale}`).not.toMatch(LEFT_KEY)
  })

  it('says what a tablet needs and what a phone cannot do, with no device connected, and promises only what the report holds; both languages', () => {
    const EN = ['The report of work says where and when, no name.', 'Each tablet needs its station.', 'A person’s own phone cannot report work this way: for that the factory writes names, with what the law asks first.', 'Does the same person always work at one station? Then the station says who it was: ask your adviser.']
    const IT = ['La registrazione del lavoro dice dove e quando, senza nome.', 'Ogni tablet deve avere la sua postazione.', 'Dal telefono personale così non si può registrare il lavoro', 'Alla stessa postazione lavora sempre la stessa persona? Allora la postazione dice chi è: chiedi al tuo consulente.']
    for (const words of EN) expect(alone('default-no-basis')).toContain(words)
    for (const words of IT) expect(alone('default-no-basis', 'it')).toContain(words)
    // The two old sentences said more than is true.
    for (const locale of LOCALES) for (const id of ['default-no-basis', 'station']) expect(alone(id, locale), `${id} ${locale}`).not.toMatch(/not by whom|needs no paper|, non chi\.|non serve nessun documento/)
    // Said after the answer too.
    expect(alone('station')).toContain('Each tablet needs its station.')
  })

  it('answered already: it says which, and leads back to the list; who may not choose presses nothing', () => {
    expect(alone('station')).toContain('The floor writes the station only, no names.')
    expect(alone('worker-basis')).toContain('The floor writes the names of the workers.')
    expect(alone('station')).toContain('Back to the list')
    expect(alone('supervisor')).not.toContain('Choose again')
  })

  it('the press is the narrowing of the rules: no code, no reason, and no name from then on', () => {
    const bare = rules({ legalBasis: null, isDefault: true, version: null })
    const station = { ...draftOf(bare), subject: 'STATION' as const }
    const plan = planOf(bare, station)
    expect(plan).toMatchObject({ action: 'scanSubject', held: null, stepUp: false })
    expect(subjectBody(bare, station, plan)).toEqual({ scanSubject: 'STATION' })
  })

  it('on the page itself the station stands first, and the whole page is there', () => {
    const page = draw(cases['default-no-basis'])
    expect(page.indexOf('Name the station only')).toBeLessThan(page.indexOf('Name the signed-in worker'))
    expect(page).toContain('Standard bundle size')
  })
})

describe('Floor rules (SCR-074): the monitoring switch', () => {
  it('narrowing never asks a code, only the confirm; nothing changed applies nothing', () => {
    const current = rules()
    expect(planOf(current, draftOf(current))).toMatchObject({ action: null, held: null, changes: 0 })
    const narrow = planOf(current, { ...draftOf(current), subject: 'STATION' })
    expect(narrow).toMatchObject({ change: 'NARROW', action: 'scanSubject', confirm: true, stepUp: false, held: null })
    expect(subjectBody(current, { ...draftOf(current), subject: 'STATION' }, narrow)).toEqual({ scanSubject: 'STATION', version: 3 })
  })

  it('widening needs the basis and its reference, then a reason, and asks a fresh code', () => {
    const station = rules({ scanSubject: 'STATION', legalBasis: null })
    const empty = { subject: 'WORKER' as const, basisKind: '' as const, reference: '', reason: '' }
    expect(planOf(station, empty)).toMatchObject({ change: 'WIDEN', held: 'fr.held.basis', stepUp: true })
    expect(planOf(station, { ...empty, basisKind: 'UNION_AGREEMENT' }).held).toBe('fr.held.reference')
    expect(planOf(station, { ...empty, reference: 'Accordo' }).held).toBe('fr.held.basisKind')
    const withBasis = { ...empty, basisKind: 'UNION_AGREEMENT' as const, reference: ' Accordo RSU 14/2026 ' }
    expect(planOf(station, withBasis).held).toBe('fr.held.reason')
    const ready = planOf(station, { ...withBasis, reason: 'Accordo firmato.' })
    expect(ready).toMatchObject({ held: null, basisChanged: true, changes: 2 })
    expect(subjectBody(station, { ...withBasis, reason: ' Accordo firmato. ' }, ready)).toEqual({ scanSubject: 'WORKER', reason: 'Accordo firmato.', legalBasis: { kind: 'UNION_AGREEMENT', reference: 'Accordo RSU 14/2026' }, version: 3 })
    // A site with no rules yet names workers by default: recording the basis is the first write (no version).
    const fresh = rules({ isDefault: true, legalBasis: null, version: null })
    expect(planOf(fresh, draftOf(fresh))).toMatchObject({ action: null })
    expect(planOf(fresh, { ...draftOf(fresh), basisKind: 'NOT_REQUIRED', reference: 'Parere avv. Esempio, 2/10/2026' })).toMatchObject({ action: 'legalBasis', held: null, stepUp: false })
  })

  it('outside Italy one plain question: the day the workers got the letter; Italy keeps its three answers', () => {
    const fresh = rules({ isDefault: true, legalBasis: null, version: null })
    const empty = draftOf(fresh)
    const given = { ...empty, ...letterBasis('2026-12-20') }
    expect(letterDayIn(given)).toBe('2026-12-20')
    expect(given.basisKind).toBe('WORKERS_INFORMED')
    // The day alone is enough: one press keeps it, no code is asked.
    expect(planOf(fresh, given)).toMatchObject({ action: 'legalBasis', held: null, stepUp: false, changes: 1 })
    expect(planOf(fresh, { ...given, ...letterBasis('') })).toMatchObject({ action: null, changes: 0 })
    expect([heldFor('fr.held.basis', false), heldFor('fr.held.basis', true), heldFor('fr.held.reason', false), heldFor(null, false)]).toEqual(['fr.held.letter', 'fr.held.basis', 'fr.held.reason', null])
    expect(readinessOf({ inItaly: false, rules: fresh, affected: AFFECTED }, null)).toMatchObject({ ready: false, lines: [{ key: 'fr.status.noLetter' }] })

    const asks = draw(cases['abroad-no-letter'])
    expect(asks).toContain('The workers got the letter on')
    for (const word of ['RSU', 'INL', 'Statuto', 'L. 300/1970', 'legal basis']) expect(asks, word).not.toContain(word)
    expect(draw(cases['abroad-letter'])).toContain('On record: The workers got the letter · 12/10/2026')
    expect(draw(cases['default-no-basis'])).toContain('RSU')
  })

  it('a site whose address changed country keeps its basis on record and is asked for one that fits', () => {
    const italian = rules()
    expect(draftOf(italian, false)).toMatchObject({ basisKind: '', reference: '' })
    expect(planOf(italian, draftOf(italian, false), false)).toMatchObject({ action: null, changes: 0 })
    expect(planOf(italian, { ...draftOf(italian, false), ...letterBasis('2026-12-20') }, false)).toMatchObject({ action: 'legalBasis', held: null })
    const letter = rules({ scanSubject: 'STATION', legalBasis: { ...BASIS, ...{ kind: 'WORKERS_INFORMED' as const, reference: letterBasis('2026-12-20').reference } } })
    expect(planOf(letter, { ...draftOf(letter, true), subject: 'WORKER', reason: 'x' }, true).held).toBe('fr.held.basis')
    expect(planOf(letter, { ...draftOf(letter, false), subject: 'WORKER', reason: 'x' }, false).held).toBeNull()
    const moved = cases['abroad-no-letter']!
    const html = draw({ ...moved, detail: { ...moved.detail, value: { ...moved.detail.value!, rules: italian } } })
    expect(html).toContain('On record: Union agreement (RSU or RSA)')
  })

  it('Italy offers its three answers, never the letter', () => {
    const html = draw(cases['widen-held'])
    for (const kind of ['UNION_AGREEMENT', 'INL_AUTHORISATION', 'NOT_REQUIRED']) expect(html, kind).toContain(`value="${kind}"`)
    expect(html).not.toContain('WORKERS_INFORMED')
  })

  it('replacing the basis is its own call (no code); a reason or reference too long is held', () => {
    const current = rules()
    expect(planOf(current, { ...draftOf(current), reference: 'Accordo RSU 3/2027' })).toMatchObject({ action: 'legalBasis', stepUp: false, held: null })
    expect(planOf(current, { ...draftOf(current), reference: 'x'.repeat(201) }).held).toBe('fr.held.referenceLong')
    const station = rules({ scanSubject: 'STATION' })
    expect(planOf(station, { ...draftOf(station), subject: 'WORKER', reason: 'y'.repeat(501) }).held).toBe('fr.held.reasonLong')
  })

  it('says readiness and a change’s reach in counts, never a name', () => {
    expect(readinessOf({ inItaly: true, rules: rules({ scanSubject: 'STATION', legalBasis: null }), affected: AFFECTED }, null)).toEqual({ ready: true, lines: [{ key: 'fr.status.station' }] })
    expect(readinessOf({ inItaly: true, rules: rules({ legalBasis: null }), affected: AFFECTED }, null).ready).toBe(false)
    expect(readinessOf({ inItaly: true, rules: rules(), affected: AFFECTED }, { workers: { active: 36, acknowledged: 35, notAcknowledged: 1 }, versions: [] }).lines[1]).toEqual({ key: 'fr.status.waiting', params: { count: 1 } })
    expect(impactOf('WORKER', 'STATION', AFFECTED).map((line) => line.key)).toEqual(['fr.impact.narrow', 'fr.impact.devices', 'fr.impact.openOrders', 'fr.impact.keep'])
    expect(impactOf('STATION', 'WORKER', AFFECTED).map((line) => line.key)).toEqual(['fr.impact.widen', 'fr.impact.notAcknowledged', 'fr.impact.openOrders', 'fr.impact.keep'])
    expect(impactOf('WORKER', 'WORKER', AFFECTED)).toEqual([])
  })

  it('asks the code only on a 403 stepUp and runs the call once more; a closed dialog stops it', async () => {
    let calls = 0
    const stepUp = new ApiError('step_up', 403, 'forbidden', 'Step up.', null, [{ path: 'stepUp', message: 'x' }])
    const answer = await withStepUp(
      async () => {
        calls += 1
        if (calls === 1) throw stepUp
        return 'done'
      },
      async () => undefined,
    )
    expect([answer, calls]).toEqual(['done', 2])
    await expect(withStepUp(async () => Promise.reject(stepUp), async () => Promise.reject(new StepUpCancelled()))).rejects.toBeInstanceOf(StepUpCancelled)
    await expect(withStepUp(async () => Promise.reject(new ApiError('conflict', 409, 'conflict', 'x')), async () => undefined)).rejects.toBeInstanceOf(ApiError)
  })

  it('words a refusal, the bundle size and the abilities', () => {
    expect(changeProblem(new ApiError('conflict', 409, 'conflict', 'x'))).toEqual({ key: 'fr.problem.changed', conflict: true })
    expect(changeProblem(new ApiError('invalid', 400, 'validation_failed', 'x', null, [{ path: 'body/legalBasis/reference', message: 'x' }])).key).toBe('fr.held.basis')
    expect(bundleHeld(12, 12)).toBe('fr.bundle.same')
    expect(bundleHeld(0, 12)).toBe('fr.bundle.range')
    expect(bundleHeld(501, 12)).toBe('fr.bundle.range')
    expect(bundleHeld(20, 12)).toBeNull()
    expect(floorRulesCan(['production.settings.view'])).toEqual({ view: true, manage: false, addSite: false, reasons: false, privacy: false, offstd: false, offstdManage: false, calls: false, callsManage: false, people: false, cost: false })
    expect(tabOf('codes')).toBe('codes')
    expect(tabOf('offstd')).toBe('offstd')
    expect(tabOf('calls')).toBe('calls')
    expect(tabOf('offstandard')).toBe('rules')
  })
})

describe('SCR-074 draws every design case in both languages', () => {
  for (const locale of LOCALES) {
    it(`${designScreen.cases.length} cases in ${locale}: no key or placeholder left, no English buttons in Italian`, () => {
      for (const item of designScreen.cases) {
        const html = draw(item.model.model, locale)
        expect(html.length, item.id).toBeGreaterThan(200)
        expect(html.match(LEFT_KEY)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
        expect(/\{[a-zA-Z]+\}/.test(html), `${item.id} (${locale}) placeholder`).toBe(false)
        if (locale === 'it') expect(/>(Discard|Apply|Save|Cancel)</.test(html), item.id).toBe(false)
      }
    })
  }

  it('a viewer gets no field to change (the switch is shown, held) and the words of who changes it; no worker is named', () => {
    const supervisor = draw(designScreen.cases.find((item) => item.id === 'supervisor')!.model.model)
    expect(supervisor).not.toMatch(/<input(?![^>]*disabled)/)
    expect(supervisor).not.toContain('<select')
    expect(supervisor).toContain('Only the production manager or the Owner changes this.')
    // The notice is read as counts: the people list the API gives a manager is never drawn.
    expect(draw(designScreen.cases.find((item) => item.id === 'worker-basis')!.model.model)).toContain('Counts only: this page never names a worker.')
    expect(draw(designScreen.cases.find((item) => item.id === 'default-no-basis')!.model.model)).toContain('Not ready for floor work')
  })
})
