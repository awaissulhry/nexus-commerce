import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { PEOPLE_STRUCTURE_VIEW } from '@nexus/factory-domain/people/structure/permissions'
import { CATALOGUE } from '../../lib/i18n/messages'
import { BY_CUSTOMER_RIGHT, byCustomerReads, NS } from './by-customer/model'
import { STRUCTURE_NS, STRUCTURE_READ_RIGHTS, structureReads } from './structure/model'

/**
 * gh-b-12 (glitch hunt 2026-12-07, wave 3, the page sweep re-check): People › People by customer (Sales; the Planner's 403 on
 * People › Efficiency was this page's late answer — Efficiency itself never reads GET /people/by-customer) and People › Factory
 * structure (Planner) showed their honest refusal, but each sent its read first, answered 403. Now each decides from the person's
 * rights before reading: without the right, the same refusal at once and no read. The web tests run in node (no DOM): the rules are run
 * for real, the containers' gates are pinned as source. Made-up rights.
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const API = '../../../../factory-api/src/modules/people/'

describe('gh-b-12 — People by customer asks nothing of a person who may not assign roles', () => {
  it('reads with roles.assign, holds without it', () => {
    expect(byCustomerReads(['roles.assign', 'roles.view'])).toBe('read')
    expect(byCustomerReads(['parties.view', 'roles.view', 'people.view'])).toBe('held')
    expect(byCustomerReads([])).toBe('held')
  })

  it('the right is the one the API manifest names for the read', () => {
    expect(src(`${API}by-customer/manifest.ts`)).toContain(`'GET /people/by-customer': { audiences: ['office'], permission: '${BY_CUSTOMER_RIGHT}', scope: 'tenant' }`)
  })

  // gh-b-34 (glitch hunt V05-P05#3; pin moved): held, or a read answered 403, is the page's ONE refusal (`refused`, list-frame
  // PageRefused) — the write refusals keep "Only the owner and an admin change this.".
  it('the page holds before it reads, as a 403 would', () => {
    const page = src('./by-customer/PeopleByCustomerPage.tsx')
    expect(page).toContain('const reads = byCustomerReads(session.permissions)')
    const gate = "if (reads === 'held') {\n      setRead({ status: 'refused' })\n      return () => undefined\n    }"
    expect(page.indexOf(gate)).toBeGreaterThan(-1)
    expect(page.indexOf(gate)).toBeLessThan(page.indexOf('readByCustomer(api, control.signal)'))
    expect(page).toContain("setRead(isApiError(error) && error.kind === 'forbidden' ? { status: 'refused' } : { status: 'failed', words: refusalOf(error, t) })")
    expect(page).toContain("if (error.kind === 'forbidden') return t('refused.forbidden')")
    expect(CATALOGUE.en[NS]!['refused.forbidden']).toBe('Only the owner and an admin change this.')
    expect(CATALOGUE.it[NS]!['refused.forbidden']).toBeTruthy()
  })

  it('Efficiency sends no read of People by customer (nothing to hold there)', () => {
    for (const file of ['./efficiency/EfficiencyPage.tsx', './efficiency/api.ts', './efficiency/use-person.ts', './efficiency/use-review.ts']) {
      expect(src(file)).not.toMatch(/by-customer|readByCustomer/)
    }
  })
})

describe('gh-b-12 — Factory structure asks nothing of a person who may not read it', () => {
  it('reads with people.view or people.structure.view, holds with neither', () => {
    expect(structureReads(['people.view'])).toBe('read')
    expect(structureReads(['people.structure.view'])).toBe('read')
    expect(structureReads(['workorders.view', 'people.teams.manage', 'roles.view'])).toBe('held')
    expect(structureReads([])).toBe('held')
    expect(STRUCTURE_READ_RIGHTS).toEqual(['people.view', 'people.structure.view'])
  })

  it('the API reads the structure and a unit with either right (the manifest says signed-in, the handler asks either)', () => {
    const manifest = src(`${API}units/manifest.ts`)
    expect(manifest).toContain("const structureReader = { audiences: ['office'], permission: SIGNED_IN, scope: 'record' } as const")
    expect(manifest).toContain("'GET /people/structure': structureReader,")
    expect(manifest).toContain("'GET /people/units/:unitId': structureReader,")
    expect(src(`${API}units/read.ts`)).toContain('const STRUCTURE_READERS = [PEOPLE_VIEW, PEOPLE_STRUCTURE_VIEW] as const')
    expect(STRUCTURE_READ_RIGHTS).toEqual([PEOPLE_VIEW, PEOPLE_STRUCTURE_VIEW])
  })

  it('the structure and an open unit hold before they read, with the words a 403 gave', () => {
    const page = src('./structure/StructurePage.tsx')
    expect(page).toContain('const reads = structureReads(session.permissions)')
    const structure = "if (reads === 'held') {\n      setStructure({ value: null, problem: 'error.forbidden' })\n      return\n    }"
    expect(page.indexOf(structure)).toBeGreaterThan(-1)
    expect(page.indexOf(structure)).toBeLessThan(page.indexOf('getStructure(api)'))
    const unit = "if (reads === 'held') return setUnit({ value: null, problem: 'error.forbidden' })"
    expect(page.indexOf(unit)).toBeGreaterThan(-1)
    expect(page.indexOf(unit)).toBeLessThan(page.indexOf('getUnit(api, terms.unit)'))
    expect(src('../production/teams/model.ts')).toContain("if (kind === 'forbidden' || kind === 'step_up') return 'error.forbidden'")
    expect(CATALOGUE.en[STRUCTURE_NS]!['error.forbidden']).toBe('You may not do this.')
    expect(CATALOGUE.it[STRUCTURE_NS]!['error.forbidden']).toBeTruthy()
  })
})
