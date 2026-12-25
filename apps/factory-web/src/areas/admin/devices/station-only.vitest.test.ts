import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../../lib/i18n/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { designScreen } from './fixtures'
import { AT_WAREHOUSE, enrolBody, enrolProblems, wantsStation, type EnrolDraft } from './model'

vi.mock('../../../lib/i18n/ds-parts', async (original) => ({ ...(await original<Record<string, unknown>>()), Modal: ({ open, children, footer }: { open: boolean; children: unknown; footer?: unknown }) => (open ? createElement('div', null, children as never, footer as never) : null) }))

/** Where the floor writes the station only, no names, a device without a station reports no work (factory-domain scans/rules subjectRefusal). */
const draw = (id: string, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'admin']) }, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((entry) => entry.id === id)!.model }))).replace(/<!-- -->/g, '')
const draft: EnrolDraft = { siteId: 'S', stationId: '', name: 'Tablet', kind: 'TABLET', mode: 'STATION', lineId: '', personalWorkerId: '' }

describe('the window that connects a tablet', () => {
  it('asks its station there: no tablet goes without a word about it; a tablet of the warehouse says so, and is sent with none', () => {
    expect(enrolProblems(draft, true)).toEqual({ stationId: 'devices.modeProblem.station' })
    expect(enrolProblems(draft)).toEqual({})
    expect(enrolProblems({ ...draft, stationId: 'ST' }, true)).toEqual({})
    expect(enrolProblems({ ...draft, stationId: AT_WAREHOUSE }, true)).toEqual({})
    expect(enrolBody({ ...draft, stationId: AT_WAREHOUSE })).not.toHaveProperty('stationId')
    // A phone sits at no station by rule: nothing is asked that it cannot have.
    expect(enrolProblems({ ...draft, mode: 'PHONE', kind: 'HANDHELD', personalWorkerId: 'P' }, true)).toEqual({})
  })
  it('says why, in both languages; at every other site the hint names the case too, and is not only "Optional"', () => {
    expect(draw('enrol-station-only')).toContain('The floor of this site writes the station only: without a station this tablet reports no work.')
    expect(draw('enrol-station-only')).toContain('None: it stands at the warehouse and reports no work')
    expect(draw('enrol-station-only', 'it')).toContain('senza postazione questo tablet non registra lavoro.')
    expect(draw('enrol-where')).toContain('Optional. Where the floor writes the station only, a tablet without a station reports no work.')
    expect(draw('enrol-where', 'it')).toContain('Facoltativa. Dove il reparto scrive solo la postazione, un tablet senza postazione non registra lavoro.')
    expect(draw('enrol-where')).not.toContain('None: it stands at the warehouse')
  })
  it('a personal phone at such a site: nobody can report work from it, said before it is connected', () => {
    expect(draw('enrol-phone-station-only')).toContain('from a person’s own phone nobody can report work')
    expect(draw('enrol-phone-station-only', 'it')).toContain('dal telefono personale nessuno può registrare il lavoro')
    expect(draw('enrol-phone')).not.toContain('nobody can report work')
  })
})

describe('the list of the devices', () => {
  const site = [{ id: 'S', stationOnly: true }, { id: 'T' }]
  const device = { status: 'ACTIVE' as const, siteId: 'S', stationId: null, mode: 'STATION' as const }
  it('names a tablet that wants its station: at such a site, with none, and somebody signs in on it', () => {
    expect(wantsStation(device, site)).toBe(true)
    expect(wantsStation({ ...device, mode: 'LINE' }, site)).toBe(true)
    for (const other of [{ ...device, siteId: 'T' }, { ...device, stationId: 'ST' }, { ...device, mode: 'PHONE' as const }, { ...device, mode: 'DISPLAY' as const }, { ...device, status: 'REVOKED' as const }]) expect(wantsStation(other, site), JSON.stringify(other)).toBe(false)
  })
})
