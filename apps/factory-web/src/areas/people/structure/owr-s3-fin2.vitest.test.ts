import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { Department } from '../../../lib/department/model'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { EmployeeFacts, UnitRecord } from './api'
import { LIA_RECORD, PEOPLE, UNITS } from './fixtures'
import { chainOf, treeOf } from './model'
import { PersonProfileView } from './view/PersonProfileView'
import { UnitProfileView } from './view/UnitProfileView'

/**
 * owr-s3-fin2 — the finish audit 2026-12-03 (PEOPLE-SHIP-SHELL.md), lane S3's LOW rows on People › Factory structure: the person page's
 * privacy line for a person of the floor (org.js:180), the unit's At a glance "Can work in" and "Nothing: it is the top" (org.js:132,
 * :136). Made-up data (./fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const tree = treeOf(UNITS, PEOPLE)
const node = (id: string) => tree.byId.get(id)!
const CUTTING: Department = { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'd-cut' }
const STITCHING: Department = { no: 4, tone: 'cyan', icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'd-stitch' }
const FACTS = (onFloor: boolean): EmployeeFacts => ({ id: 'e-omar', name: 'Omar Ortis', site: { id: 'site-a1' }, jobRole: 'Worker', locale: 'en', startDate: '2024-03-01', phone: null, status: 'ACTIVE', version: 1, onLoan: false, onFloor })

describe('owr-s3-fin2 row 9 (org.js:180): the person page\'s foot for a person of the floor', () => {
  const omar = PEOPLE.find((each) => each.employeeId === 'e-omar')!
  const page = (facts: EmployeeFacts | null, locale: 'en' | 'it' = 'en') =>
    textOf(
      render(
        createElement(PersonProfileView, {
          model: { path: '/w/demo/people/structure', tab: 'overview', state: 'ready', problem: null, row: omar, line: [node('t-noor').unit], boss: null, facts, factsProblem: null, phone: false, history: { rows: null, problem: null }, edit: false, move: false, notice: null },
        }),
        locale,
      ),
    )

  it('adds "The floor sees a customer code, never the name of the customer." for a person of the floor only', () => {
    expect(page(FACTS(true))).toContain('No figure about the work of one person is kept here: no speed, no count, no rank. The floor sees a customer code, never the name of the customer.')
    expect(page(FACTS(false))).not.toContain('The floor sees a customer code')
    expect(page(null)).not.toContain('The floor sees a customer code')
    expect(page(FACTS(true), 'it')).toContain('Il reparto vede un codice cliente, mai il nome del cliente.')
  })
})

describe('owr-s3-fin2 row 10 (org.js:132, :136): the unit\'s At a glance', () => {
  const glance = (record: UnitRecord, canWorkIn: ReadonlyMap<string, readonly Department[]> | null, chain = chainOf(tree, 't-lia'), locale: 'en' | 'it' = 'en') =>
    textOf(
      render(
        createElement(UnitProfileView, {
          model: { path: '/w/demo/people/structure', prefix: '/w/demo', tab: 'overview', state: 'ready', problem: null, node: node('t-lia'), record, chain, history: { rows: [], problem: null }, manage: false, people: false, addPerson: false, notice: null, canWorkIn },
        }),
        locale,
      ),
    )

  it('"Can work in": the departments of its own people, once each, by number; none known: no row', () => {
    const two = { ...LIA_RECORD, members: [...LIA_RECORD.members, { ...LIA_RECORD.members[0]!, employeeId: 'e-lia-2', name: 'Lia Two' }] }
    const text = glance(two, new Map([['e-lia', [STITCHING, CUTTING]], ['e-lia-2', [CUTTING]]]))
    expect(text).toContain('Can work in')
    expect(text.indexOf('Can work in')).toBeLessThan(text.indexOf('Cutting'))
    expect(text.indexOf('Cutting')).toBeLessThan(text.indexOf('Stitching'))
    expect(text.match(/Cutting/g)).toHaveLength(1)
    expect(glance(LIA_RECORD, null)).not.toContain('Can work in')
    expect(glance(LIA_RECORD, new Map([['e-lia', []]]))).not.toContain('Can work in')
  })

  it('a unit at the top: "Under Nothing: it is the top" (the windows keep "the top")', () => {
    expect(glance(LIA_RECORD, null, [])).toContain('Under Nothing: it is the top')
    expect(glance(LIA_RECORD, null, [], 'it')).toContain('Niente: è la cima')
    expect(CATALOGUE.en['factory-structure']?.['glance.top']).toBe('the top')
  })

  it('the members\' departments are read on the Overview too; the loans only for the People tab', () => {
    const page = source('./StructurePage.tsx')
    expect(page).toContain("const peopleOf = unit.value && (unitTab === 'people' || unitTab === 'overview') ? unit.value : null")
    expect(page).toContain('if (historyRight && loansToo)')
  })
})

describe('owr-s3-fin2 rows 11 and 13 (org.js:140, :158): a team\'s Work now, a merged unit\'s note', () => {
  // the text with no space before a full stop (a bold word, then '.', reads "word ." in textOf)
  const overview = (record: UnitRecord, locale: 'en' | 'it' = 'en') =>
    tight(textOf(
      render(
        createElement(UnitProfileView, {
          model: { path: '/w/demo/people/structure', prefix: '/w/demo', tab: 'overview', state: 'ready', problem: null, node: node('t-lia'), record, chain: chainOf(tree, 't-lia'), history: { rows: [], problem: null }, manage: false, people: false, addPerson: false, notice: null },
        }),
        locale,
      ),
    ))
  const tight = (text: string): string => text.replace(/\s+\./g, '.')

  it('row 11: "N orders · N baskets in work · N late" from the Teams board\'s figures; none below the smallest group; none read: as before', () => {
    expect(overview({ ...LIA_RECORD, load: { inWork: 5, late: 1 } })).toContain('1 order · 5 baskets in work · 1 late.')
    expect(overview({ ...LIA_RECORD, load: { inWork: 2, late: 0 } })).toContain('1 order · 2 baskets in work.')
    expect(overview({ ...LIA_RECORD, load: { inWork: null, late: null } })).toContain('1 order. No other figure: the team has fewer than 3 people (worker privacy).')
    expect(overview({ ...LIA_RECORD, load: null })).toContain('1 order.')
    expect(overview({ ...LIA_RECORD, load: { inWork: 5, late: 2 } }, 'it')).toContain('5 cesti in lavoro')
  })

  it('row 13: a closed unit merged into another says "It was merged into X." before "Its history stays."', () => {
    const closed = { ...LIA_RECORD, closed: true, mergedInto: { id: 't-noor', name: 'Team Noor' } }
    expect(overview(closed)).toContain('This unit is closed. It was merged into Team Noor. Its history stays.')
    expect(overview({ ...closed, mergedInto: null })).toContain('This unit is closed. Its history stays.')
    expect(overview(closed, 'it')).toContain('È stata unita a Team Noor.')
  })
})
