import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { SiteStructure } from '../shared/api'
import { CENTRES, COMPANIES, DEVICES, inShell, LINES, PREFIX, PRINTERS, SITES, STATIONS } from '../shared/fixtures'
// ---- B-TH-269: the site's docked thread in the design cases (notes only: an admin record has no party, W03) ----
import { designDockedThread } from '../../_shared/record-frame/fixtures'
import { failed, loaded, loading } from '../shared/model'
import type { SiteRecordModel } from './model'
import { SiteRecordView } from './view/SiteRecordView'

/** SCR-009 a site's structure with a made-up plant ("Stabilimento Demo Nord"): lines, stations, work centres, devices. */

const company = { id: COMPANIES[0]!.id, code: COMPANIES[0]!.code, legalName: COMPANIES[0]!.legalName, country: COMPANIES[0]!.country }
const structure: SiteStructure = { site: SITES[0]!, company, lines: LINES, workCentres: CENTRES, stations: STATIONS }
const bare: SiteStructure = { site: { ...SITES[2]!, companyId: COMPANIES[1]!.id }, company: { id: COMPANIES[1]!.id, code: COMPANIES[1]!.code, legalName: COMPANIES[1]!.legalName, country: COMPANIES[1]!.country }, lines: [], workCentres: [], stations: [] }
const CAN = { manage: true, viewDevices: true, manageDevices: true, viewPrinters: true, places: true }
const SETTINGS = { siteId: SITES[0]!.id, idleMinutes: 10, shiftEnds: ['14:00', '22:00'], badgeOnlySignIn: false, crewMaxMembers: 4, timeZone: 'Europe/Rome', emergency: { siteId: SITES[0]!.id, number: '112', start: '112', confirmed: false }, version: 2 }

const site = (over: Partial<SiteRecordModel> = {}): SiteRecordModel => ({
  prefix: PREFIX,
  tab: 'structure',
  structure,
  can: CAN,
  floor: { settings: SETTINGS },
  devices: loaded(DEVICES.filter((device) => device.siteId === SITES[0]!.id)),
  printers: loaded(PRINTERS.filter((printer) => printer.siteId === SITES[0]!.id)),
  showArchived: false,
  ...over,
})

/** B-TH-269: a design case; `noThread` — a person without threads.read (no dock, no Thread button). */
type SiteCase = SiteRecordModel & { readonly noThread?: boolean }

function SiteDesign({ model: { noThread, ...model } }: { model: SiteCase }) {
  const record = model.structure?.site
  // B-TH-269: the site's thread docked beside every tab (notes only), with threads.read; none without it.
  const thread = record && !noThread ? designDockedThread({ recordType: 'Site', record: record.code, party: null }) : null
  return inShell(`/admin/companies/${record?.companyId ?? 'x'}/sites/${record?.id ?? 'x'}`, createElement(SiteRecordView, { model, thread }))
}

export const designScreen = defineDesignScreen<SiteCase>({
  screen: 'SCR-009',
  title: 'Site record: structure, work centres, floor times, devices',
  view: SiteDesign,
  cases: [
    { id: 'structure', label: 'Structure: lines and their stations', model: site(), note: 'Stations on a line, then the ones standing alone (cutting tables, benches). Archive is held while a device is enrolled at the station.' },
    { id: 'structure-empty', label: 'A new plant: nothing yet', model: site({ structure: bare, devices: loaded([]), printers: loaded([]) }) },
    { id: 'address', label: 'Change the address', model: site({ dialog: { kind: 'address' } }) },
    { id: 'address-start', label: 'Write the address: the company’s own stands in the window', model: site({ structure: bare, devices: loaded([]), printers: loaded([]), addressStart: COMPANIES[0]!.address, dialog: { kind: 'address' } }) },
    { id: 'no-address-office', label: 'An office without an address', model: site({ structure: { ...bare, site: { ...bare.site, kind: 'OFFICE' } }, devices: loaded([]), printers: loaded([]) }) },
    { id: 'add-line', label: 'Add a line', model: site({ dialog: { kind: 'line' } }) },
    { id: 'add-station', label: 'Add a station on a line', model: site({ dialog: { kind: 'station', lineId: LINES[0]!.id } }) },
    { id: 'add-station-refused', label: 'Add a station: code taken', model: site({ dialog: { kind: 'station' }, dialogProblem: 'problem.conflict' }) },
    { id: 'move', label: 'Move a station to another line', model: site({ dialog: { kind: 'move', stationId: STATIONS[2]!.id } }) },
    { id: 'archive-held', label: 'Archive a line: held while stations are on it', model: site({ dialog: { kind: 'archive', target: 'line', id: LINES[0]!.id } }) },
    { id: 'archive-site-held', label: 'Archive the site: what still uses it', model: site({ dialog: { kind: 'archive', target: 'site', id: SITES[0]!.id } }) },
    { id: 'centres', label: 'Work centres', model: site({ tab: 'centres' }) },
    { id: 'add-centre', label: 'Add a work centre', model: site({ tab: 'centres', dialog: { kind: 'centre' } }) },
    { id: 'calendars', label: 'Calendars: floor times; badge alone off', model: site({ tab: 'calendars' }), note: "The Owner's F1 switch (FloorSettings.badgeOnlySignIn): off, every sign-in asks for the badge and the PIN." },
    { id: 'calendars-badge-on', label: 'Calendars: badge alone starts work (on)', model: site({ tab: 'calendars', floor: { settings: { ...SETTINGS, badgeOnlySignIn: true } } }), note: 'The PIN is asked only to sign, to open My day, or for a name sign-in.' },
    { id: 'calendars-badge-switched', label: 'Calendars: switch turned on, not saved yet', model: site({ tab: 'calendars', floorDraft: { idleMinutes: 10, shiftEnds: ['14:00', '22:00'], badgeOnlySignIn: true, crewMaxMembers: 4 } }), note: 'Saved with the floor times (EditModeBar, ⌘S).' },
    // owr-s5-ov-c3b-web (BLOCKS C23): the crew's size on a station tablet, beside the badge switch.
    { id: 'calendars-crew', label: 'Calendars: crew size 6, not saved yet', model: site({ tab: 'calendars', floorDraft: { idleMinutes: 10, shiftEnds: ['14:00', '22:00'], badgeOnlySignIn: false, crewMaxMembers: 6 } }), note: 'FloorSettings.crewMaxMembers (1–12, 4 by default); a team leader adds one more with a reason on the tablet.' },
    { id: 'calendars-badge-held', label: 'Calendars: without devices.manage (held)', model: site({ tab: 'calendars', can: { ...CAN, manageDevices: false }, floor: { settings: { ...SETTINGS, badgeOnlySignIn: true } } }), note: 'The state as text with the right it needs; no switch to press.' },
    { id: 'calendars-editing', label: 'Calendars: a wrong time held', model: site({ tab: 'calendars', floorDraft: { idleMinutes: 0, shiftEnds: ['14:00', '14:00'], badgeOnlySignIn: false, crewMaxMembers: 4 } }) },
    { id: 'calendars-no-right', label: 'Calendars without devices rights', model: site({ tab: 'calendars', can: { ...CAN, viewDevices: false, manageDevices: false } }) },
    { id: 'devices', label: 'Devices: tablets and printers here', model: site({ tab: 'devices' }) },
    { id: 'warehouse-empty', label: 'A new warehouse: it is made of places, not of lines', model: site({ structure: { ...bare, site: { ...bare.site, kind: 'WAREHOUSE' } }, devices: loaded([]), printers: loaded([]) }) },
    { id: 'devices-empty', label: 'Devices: none yet', model: site({ tab: 'devices', structure: bare, devices: loaded([]), printers: loaded([]) }) },
    // ---- B-TH-269: Activity went (its tools are in the thread's "⋯"); the thread docks beside every tab.
    {
      id: 'thread',
      label: 'The thread docked beside the structure',
      model: site(),
      note: 'B-TH-269: notes only (an admin record has no party). The old ?tab=activity address lands here with the thread open; ⌘J hides and shows it.',
    },
    { id: 'no-thread', label: 'Without threads.read (no thread)', model: { ...site(), noThread: true }, note: 'No dock and no Thread button.' },
    { id: 'read-only', label: 'Read-only (no sites.manage)', model: site({ can: { ...CAN, manage: false, manageDevices: false } }) },
    { id: 'saved', label: 'Station added', model: site({ notice: { key: 'site.done.station', tone: 'success' } }) },
    { id: 'other-country', label: 'The site says Italy, its company stands elsewhere: a question, and one press', model: site({ structure: { ...structure, company: { ...company, country: 'PK' } } }) },
    { id: 'archived', label: 'An archived site', model: site({ structure: { ...structure, site: { ...structure.site, status: 'ARCHIVED' } } }) },
    { id: 'loading', label: 'Loading', model: site({ structure: null, devices: loading(), printers: loading(), floor: { settings: null } }) },
    { id: 'not-found', label: 'Not found', model: site({ structure: null, problem: 'problem.notFound', devices: failed('problem.notFound') }) },
  ],
})
