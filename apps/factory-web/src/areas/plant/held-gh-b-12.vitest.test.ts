import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../lib/i18n/messages'
import { plantCan, plantReads } from './_shared/model'

/**
 * gh-b-12 (glitch hunt 2026-12-07, wave 3, the page sweep re-check): a Sales person who opened Plant › Machine tags or Plant › the open
 * requests' print sheet by its address saw the sheet's honest refusal, but it still read first (GET /plant/machines, GET /plant/requests),
 * answered 403. Now each sheet decides from the person's rights before reading: without plant.view, the same refusal at once and no read
 * (the requests' sheet asks no site either). The web tests run in node (no DOM): the rule is run for real, the gates are pinned as
 * source. Made-up rights.
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const API = '../../../../factory-api/src/modules/plant/'

describe('gh-b-12 — the Plant print sheets ask nothing of a person who may not see the plant', () => {
  it('reads with plant.view, holds without it', () => {
    expect(plantReads(plantCan(['plant.view']))).toBe('read')
    expect(plantReads(plantCan(['plant.report', 'parties.view', 'files.read']))).toBe('held')
    expect(plantReads(plantCan([]))).toBe('held')
  })

  it('the right is the one the API manifests name for the reads', () => {
    expect(src(`${API}machines/manifest.ts`)).toContain("'GET /plant/machines': { audiences: ['office'], permission: 'plant.view', scope: 'record' }")
    expect(src(`${API}machines/manifest.ts`)).toContain("'GET /plant/machines/:machineId': { audiences: ['office'], permission: 'plant.view', scope: 'record' }")
    expect(src(`${API}requests/manifest.ts`)).toContain("'GET /plant/requests': { audiences: ['office'], permission: 'plant.view', scope: 'record' }")
    expect(src(`${API}office/manifest.ts`)).toContain("'GET /plant/places': { audiences: ['office'], permission: 'plant.view', scope: 'record' }")
  })

  it('each sheet holds before it reads, with the words a 403 gave', () => {
    const gate = (setter: string) => `if (reads === 'held') {\n      ${setter}({ value: null, problem: 'problem.forbidden' })\n      return\n    }`
    const tags = src('./machines/tags/MachineTags.tsx')
    expect(tags).toContain('const reads = plantReads(plantCan(session.permissions))')
    expect(tags.indexOf(gate('setMachines'))).toBeGreaterThan(-1)
    expect(tags.indexOf(gate('setMachines'))).toBeLessThan(tags.indexOf('listMachines(api, { limit: MAX })'))
    expect(tags.indexOf(gate('setMachines'))).toBeLessThan(tags.indexOf('await getMachine(api, id)'))
    const requests = src('./requests/print/RequestsPrint.tsx')
    expect(requests).toContain('const reads = plantReads(plantCan(session.permissions))')
    expect(requests.indexOf(gate('setRequests'))).toBeGreaterThan(-1)
    expect(requests.indexOf(gate('setRequests'))).toBeLessThan(requests.indexOf('listRequests(api, { open: true, siteId, f, limit: 200 })'))
    expect(requests.indexOf(gate('setRequests'))).toBeLessThan(requests.indexOf('plantPlaces(api)'))
    expect(src('./_shared/model.ts')).toContain("case 'forbidden':\n      return { key: 'problem.forbidden' }")
    expect(CATALOGUE.en.plant!['problem.forbidden']).toBeTruthy()
    expect(CATALOGUE.it.plant!['problem.forbidden']).toBeTruthy()
  })
})
