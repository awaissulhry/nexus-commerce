import { afterEach, describe, expect, it, vi } from 'vitest'
import { auditSearchExport } from '../audit/search/export-source'
import { securityEventsExport } from '../audit/security-events/export-source'

/** N33 — the files of the admin pages ask what their screen asks: the filter bar, the saved view and the older words of a link. */

const ID = '0190f0e2-6666-7000-8000-000000000001'
const ask = (source: { query(address: URLSearchParams): unknown }, address: string) => source.query(new URLSearchParams(address))
const WRONG = /one of its filters is not known/

describe('N33: the files of Admin', () => {
  afterEach(() => void vi.useRealTimers())
  it('audit log: the older words of a link and the bar, as one; one record’s history keeps its record', () => {
    vi.useFakeTimers({ now: new Date('2026-10-29T09:42:00.000Z') })
    expect(ask(auditSearchExport, `view=roles&who=${ID}&area=numbering&period=7d&f=surface:FLOOR`)).toEqual({ view: 'roles', f: `surface:FLOOR;who:${ID};area:numbering;when>=2026-10-22` })
    expect(ask(auditSearchExport, 'period=range&from=2026-10-26T23:00:00.000Z&to=2026-10-29T23:00:00.000Z')).toEqual({ f: 'when>=2026-10-27;when<=2026-10-29' })
    expect(ask(auditSearchExport, `type=Invoice&record=${ID}`)).toEqual({ f: undefined, recordType: 'Invoice', recordId: ID })
    expect(ask(auditSearchExport, 'type=Invoice')).toEqual({ f: 'recordType:Invoice' })
    expect(() => ask(auditSearchExport, 'f=surface:MOON')).toThrow(WRONG)
  })
  it('security events: the saved filter, the older surface and the bar', () => {
    expect(ask(securityEventsExport, 'view=failed-sign-ins&surface=FLOOR&f=result:LOCKED')).toEqual({ view: 'failed-sign-ins', f: 'result:LOCKED;surface:FLOOR' })
    expect(() => ask(securityEventsExport, 'f=event:LOST')).toThrow(WRONG)
  })
})
