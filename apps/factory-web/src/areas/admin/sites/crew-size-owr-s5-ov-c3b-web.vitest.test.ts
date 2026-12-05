import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CREW } from '@nexus/factory-domain/auth/floor/crew'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { putFloorSettings, type FloorSettings } from '../shared/api'
import { designScreen } from './fixtures'
import { CREW_RANGE, floorBody, floorDraft, floorProblems, sameFloor, type SiteRecordModel } from './model'

/**
 * owr-s5-ov-c3b-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C23; owr-s5-ov-c3b's API: FloorSettings.crewMaxMembers) — the
 * crew's size on a station tablet is the site's setting: Admin › Sites › the site › Calendars, card "Starting work on a tablet", beside
 * the badge switch (no new page), saved with the floor times (the same EditModeBar). 1–12, 4 by default. Made-up data.
 */

const SETTINGS: FloorSettings = { siteId: '0192f1a2-7b3c-7d4e-8f50-0000000c1001', idleMinutes: 10, shiftEnds: ['22:00', '14:00'], badgeOnlySignIn: false, crewMaxMembers: 6, timeZone: 'Europe/Rome', version: 3 }

const caseOf = (id: string) => designScreen.cases.find((entry) => entry.id === id)!.model as SiteRecordModel

describe('owr-s5-ov-c3b-web (C23) — the crew size in the site\'s floor settings', () => {
  it('reads the site\'s size (4 when an older answer has none), sees a change, sends it with the floor times', () => {
    const read = floorDraft(SETTINGS)
    expect(read.crewMaxMembers).toBe(6)
    const { crewMaxMembers: _left, ...older } = SETTINGS
    expect(floorDraft(older).crewMaxMembers).toBe(CREW.maxMembers)
    expect(sameFloor(read, { ...read })).toBe(true)
    const changed = { ...read, crewMaxMembers: 7 }
    expect(sameFloor(read, changed)).toBe(false)
    expect(floorBody(changed, 3)).toEqual({ idleMinutes: 10, shiftEnds: ['14:00', '22:00'], badgeOnlySignIn: false, crewMaxMembers: 7, version: 3 })
  })

  it('holds a size outside 1–12 (the domain\'s own check) in the page\'s words', () => {
    const read = floorDraft(SETTINGS)
    expect(CREW_RANGE).toEqual({ min: 1, max: 12 })
    expect(floorProblems({ ...read, crewMaxMembers: 0 }).crewMaxMembers).toBe('site.badge.crewRange')
    expect(floorProblems({ ...read, crewMaxMembers: 13 }).crewMaxMembers).toBe('site.badge.crewRange')
    expect(floorProblems({ ...read, crewMaxMembers: 12 }).crewMaxMembers).toBeUndefined()
    expect(floorProblems({ ...read, crewMaxMembers: 1 }).crewMaxMembers).toBeUndefined()
    for (const locale of ['en', 'it'] as const) for (const key of ['crew', 'crewHint', 'crewRange', 'people', 'crewLess', 'crewMore', 'crewValue_one', 'crewValue_other']) expect(CATALOGUE[locale].admin![`site.badge.${key}`], `${locale} ${key}`).toBeTruthy()
  })

  it('PUT …/settings carries the size; the read keeps it', async () => {
    const sent: { method: HttpMethod; path: string; body: unknown }[] = []
    const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
      sent.push({ method, path, body: options.body })
      return (options.schema ? options.schema.parse(SETTINGS) : SETTINGS) as T
    }
    const api = { request, get: (path: string, options?: RequestOptions<unknown>) => request('GET', path, options), post: (path: string, options?: RequestOptions<unknown>) => request('POST', path, options) } as unknown as ApiClient
    const answer = await putFloorSettings(api, SETTINGS.siteId, floorBody(floorDraft(SETTINGS), 3))
    expect(answer.crewMaxMembers).toBe(6)
    expect(sent[0]).toMatchObject({ method: 'PUT', body: { crewMaxMembers: 6 } })
  })

  it('the Calendars tab draws "People on one station tablet" beside the badge switch; read only without devices.manage', () => {
    const editing = textOf(render(createElement(designScreen.view as never, { model: caseOf('calendars-crew') })))
    expect(editing).toContain('People on one station tablet')
    expect(editing).toContain('From 1 to 12; 4 by default. A team leader adds one more with a reason.')
    const model = caseOf('calendars')
    const viewer = { ...model, can: { ...model.can, manageDevices: false } }
    const readOnly = textOf(render(createElement(designScreen.view as never, { model: viewer })))
    expect(readOnly).toContain('People on one station tablet')
    expect(readOnly).toContain('4 people')
    expect(textOf(render(createElement(designScreen.view as never, { model: viewer }), 'it'))).toContain('4 persone')
  })

  it('the device mode\'s words say the site\'s crew size, never "up to four" (en, it)', () => {
    expect(CATALOGUE.en.admin!['devices.deviceModeShows.STATION']).toContain("the site's crew size")
    expect(CATALOGUE.en.admin!['devices.deviceModeShows.STATION']).not.toMatch(/four/)
    expect(CATALOGUE.it.admin!['devices.deviceModeShows.STATION']).not.toMatch(/quattro/)
  })
})
