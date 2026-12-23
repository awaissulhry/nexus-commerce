import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { UNNAMED_COLLEAGUE } from '@nexus/factory-domain/safety/incidents/rules'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { IncidentPerson } from '../api'
import { filingPeople, firstWithoutRecord, newPersonDraft, personBody, personHeld, saidWho, whoBody, whoFirst } from '../model'
import { PeopleList } from '../record/view/ReportTab'
import { WhoView, type WhoModel } from './WhoView'

/** "Say who it was": a person of an accident who has no staff record. Every name is made up. */

const person = (extra: Partial<IncidentPerson> = {}): IncidentPerson => ({ id: 'p1', involvement: 'INJURED', employee: null, outsideName: UNNAMED_COLLEAGUE, colleague: true, bodyParts: ['HAND'], bodySide: 'LEFT', nature: 'CUT', firstAidGiven: true, sentToHospital: false, noDaysReport: false, filings: 0, version: 3, ...extra })
const staff = { id: 'e1', name: 'Made-up Tina' }
const draw = <Props extends object>(locale: 'en' | 'it', node: ComponentType<Props>, props: Props) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['plant-incidents', 'plant', 'shell']) }, createElement(node, props)))

describe('who it was', () => {
  it('a press on a name of the staff list sends them with the injury as it was read; "Undo" sends what stood there', () => {
    const before = person()
    expect(whoBody(before, { employee: staff }, 3)).toEqual({ version: 3, involvement: 'INJURED', employeeId: 'e1', bodyParts: ['HAND'], bodySide: 'LEFT', nature: 'CUT', firstAidGiven: true, sentToHospital: false })
    const now = saidWho(before, { employee: staff }, 4)
    expect(now).toEqual(person({ employee: staff, outsideName: null, colleague: false, version: 4 }))
    expect(whoBody(now, { outsideName: before.outsideName!, colleague: before.colleague }, 4)).toMatchObject({ version: 4, outsideName: UNNAMED_COLLEAGUE, colleague: true, bodyParts: ['HAND'] })
    expect(whoBody(person({ involvement: 'INVOLVED', bodyParts: [], bodySide: null, nature: null, firstAidGiven: false }), { outsideName: 'Nina', colleague: true }, 1)).toEqual({ version: 1, involvement: 'INVOLVED', outsideName: 'Nina', colleague: true })
  })

  it('who was hurt and has no staff record comes before the report to INAIL', () => {
    const [unnamed, named, looked] = [person(), person({ id: 'p2', employee: staff, outsideName: null, colleague: false }), person({ id: 'p3', involvement: 'INVOLVED' })]
    expect(firstWithoutRecord([looked, named, unnamed])).toBe(unnamed)
    expect(firstWithoutRecord([looked, named])).toBeNull()
    // Each of ours is asked for the days; whoever has no name yet gets it first, unless somebody else still waits for an answer.
    expect(filingPeople([looked, unnamed, named])).toEqual([unnamed, named])
    expect([whoFirst([looked, unnamed]), whoFirst([unnamed, { ...named, filings: 1 }]), whoFirst([unnamed, named])]).toEqual([unnamed, unnamed, null])
  })

  it('the record offers it beside everybody without a staff record, and only there', () => {
    const list = [person(), person({ id: 'p2', employee: staff, outsideName: null, colleague: false }), person({ id: 'p3', outsideName: 'Made-up driver', colleague: false })]
    const html = draw('en', PeopleList, { people: list, onWho: () => undefined })
    expect(html.match(/Say who it was</g)).toHaveLength(2)
    expect(html).toContain('A colleague, not named yet')
    expect(html).toContain('from outside')
    expect(draw('en', PeopleList, { people: list })).not.toContain('Say who it was')
  })

  it('the window: the names found, one press each; by hand for who is not in it; without the staff list only by hand', () => {
    const model: WhoModel = { query: 'ti', found: { status: 'ready', complete: true, people: [{ ...staff, employeeCode: 'M-7', site: { id: 's', code: 'A1', name: 'Made-up plant' } }] }, name: '', colleague: true, busy: false, problem: null }
    for (const locale of ['en', 'it'] as const) {
      const html = draw(locale, WhoView, { model })
      expect(html).toContain('Made-up Tina')
      expect(html).toContain('M-7 · Made-up plant')
      expect(html).not.toMatch(/who\.|report\.|held\./)
    }
    expect(draw('en', WhoView, { model: { ...model, found: { status: 'ready', complete: true, people: [] } } })).toContain('Nobody of the staff list has this name.')
    const without = draw('en', WhoView, { model: { ...model, found: null } })
    expect(without).toContain('Write the name here.')
    expect(without).not.toContain('Type the name')
  })

  it("the office's own report writes a colleague too, by hand or not named yet, never as from outside", () => {
    const draft = { ...newPersonDraft('k', 'INJURY', false) }
    expect(draft.who).toBe('COLLEAGUE')
    expect(personHeld(draft, 'INJURY')).toBeNull()
    expect(personBody(draft)).toMatchObject({ outsideName: UNNAMED_COLLEAGUE, colleague: true })
    expect(personBody({ ...draft, outsideName: ' Nina ' })).toMatchObject({ outsideName: 'Nina', colleague: true })
    expect(personBody({ ...draft, who: 'OUTSIDE', outsideName: 'Driver' })).not.toHaveProperty('colleague')
  })
})
