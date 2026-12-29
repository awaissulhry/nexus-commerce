import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { at, DEVICES, inShell, LINES, NOW, PREFIX, PRINTERS, SITES, STATIONS } from '../shared/fixtures'
// ---- B-TH-269: the device's docked thread in the design cases (notes only: an admin record has no party, W03) ----
import { designDockedThread } from '../../_shared/record-frame/fixtures'
import { failed, loaded, loading } from '../shared/model'
import type { Device } from '../shared/api'
import type { DeviceRecordModel, DevicesViewModel, SiteChoice } from './model'
import { DeviceRecordView } from './view/DeviceRecordView'
import { DevicesView } from './view/DevicesView'

/**
 * SCR-013 Devices & printers with made-up tablets, a made-up enrolment address (example.com, it opens nothing) and
 * invented printer targets.
 */

// B-TH-269: `noThread` — a person without threads.read or devices.view (B-TH-005): no dock, no Thread button.
type Case = { page: 'list'; model: DevicesViewModel } | { page: 'device'; model: DeviceRecordModel; noThread?: boolean }

/**
 * B-W2a-42: what each tablet last said of itself (app version, battery, actions waiting to sync), and the version the
 * server serves now: "Tablet cucito 2" runs 1.3.2 (outdated) with 3 actions waiting; "Tablet taglio 2" is low.
 */
const CURRENT_VERSION = '1.4.0'
const REPORTED = DEVICES[0]!.lastSeenAt
// B-W2b-24: the network each tablet last said (the second one's browser does not say), and since when "Tablet taglio 1"
// is in use (06:12 Rome, today; never who).
const STATE: Readonly<Record<number, Partial<Device>>> = {
  0: { batteryPercent: 82, batteryCharging: true, queuedActions: 0, statusReportedAt: REPORTED, network: 'WIFI', inUseSince: at(29, 5, 12) },
  1: { batteryPercent: 12, batteryCharging: false, queuedActions: 0, statusReportedAt: DEVICES[1]!.lastSeenAt, network: null },
  2: { batteryPercent: 57, batteryCharging: false, queuedActions: 3, statusReportedAt: REPORTED, network: 'CELLULAR' },
}
const STATEFUL: Device[] = DEVICES.map((item, index) => ({ ...item, ...(STATE[index] ?? {}) }))

const LINE = LINES[0]!
const sites: SiteChoice[] = SITES.map((site) => ({ id: site.id, name: site.name, companyId: site.companyId, stations: site.id === SITES[0]!.id ? STATIONS.map((station) => ({ id: station.id, code: station.code, name: station.name })) : [], lines: site.id === SITES[0]!.id ? LINES.map((line) => ({ id: line.id, code: line.code, name: line.name })) : [] }))
const PEOPLE = [
  { id: '0190f0e2-1111-7000-8000-000000000c01', name: 'Ada Demo' },
  { id: '0190f0e2-1111-7000-8000-000000000c02', name: 'Luca Demo' },
]
const CAN = { manage: true, revoke: true, viewPrinters: true, managePrinters: true }
const ENROLMENT = { code: 'demo-enrolment-code', url: 'https://factory.example.com/floor/enrol#code=DEMO-ONLY', qrSvg: '', expiresAt: '2026-10-29T09:57:00.000Z' }
const list = (over: Partial<DevicesViewModel> = {}): Case => ({
  page: 'list',
  model: { prefix: PREFIX, mode: 'devices', devices: loaded(STATEFUL), printers: loaded(PRINTERS), failedPrinters: 1, sites, tile: null, query: '', pages: 1, asOf: NOW, now: NOW, currentVersion: CURRENT_VERSION, can: CAN, ...over },
})
/** The same sites, where the first one's floor writes the station only. */
const STATION_ONLY = sites.map((site, index) => (index === 0 ? { ...site, stationOnly: true } : site))
const device = (index: number, over: Partial<DeviceRecordModel> = {}, noThread = false): Case => ({
  page: 'device',
  noThread,
  model: { prefix: PREFIX, tab: 'binding', device: STATEFUL[index]!, site: sites.find((site) => site.id === DEVICES[index]!.siteId) ?? null, can: CAN, now: NOW, currentVersion: CURRENT_VERSION, ...over },
})

function DevicesDesign({ model }: { model: Case }) {
  if (model.page === 'list') return inShell('/admin/devices', createElement(DevicesView, { model: model.model }))
  const record = model.model.device
  // B-TH-269: the device's thread docked beside both tabs (notes only), with threads.read and devices.view; none without them.
  const thread = record && !model.noThread ? designDockedThread({ recordType: 'Device', record: record.name, party: null }) : null
  return inShell(`/admin/devices/${record?.id ?? 'x'}`, createElement(DeviceRecordView, { model: model.model, thread }))
}

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-013',
  title: 'Devices & printers, and the Device record',
  view: DevicesDesign,
  cases: [
    { id: 'devices', label: 'Devices', model: list(), note: '"In use" says someone is signed in, never who (Statuto dei Lavoratori art. 4). 1 / 2 switch lists; c enrols. W2a: the app version is marked when it is not the one the server serves; the battery as the tablet said it (low marked).' },
    { id: 'tile-not-seen', label: 'Tile: not seen for 24 h', model: list({ tile: 'notSeen' }) },
    { id: 'printers', label: 'Printers', model: list({ mode: 'printers' }) },
    { id: 'enrol-where', label: 'Enrol 1: where will it work?', model: list({ enrol: { step: 'where', siteId: SITES[0]!.id } }), note: 'B-W2b-67 (MES-181): the mode, each saying what the tablet will show. Picking a station suggests the name.' },
    { id: 'enrol-station-only', label: 'Enrol 1: the floor of the site writes the station only', model: list({ sites: STATION_ONLY, enrol: { step: 'where', siteId: SITES[0]!.id } }), note: 'A tablet without a station reports no work there: the station is asked, or the word that it stands at the warehouse.' },
    { id: 'enrol-phone-station-only', label: 'Enrol 1: a personal phone at such a site', model: list({ sites: STATION_ONLY, enrol: { step: 'where', siteId: SITES[0]!.id, mode: 'PHONE' }, people: PEOPLE }) },
    { id: 'devices-station-only', label: 'Devices: tablets without a station at such a site', model: list({ sites: STATION_ONLY, devices: loaded(DEVICES.map((device, index) => (index < 2 ? { ...device, stationId: null } : device))) }) },
    { id: 'devices-warehouse', label: 'Devices: one of them stands at the warehouse, so nobody asks for its station', model: list({ sites: STATION_ONLY, devices: loaded(DEVICES.map((device, index) => (index < 2 ? { ...device, stationId: null, atWarehouse: index === 1 } : device))) }) },
    { id: 'enrol-line', label: 'Enrol 1: a line tablet', model: list({ enrol: { step: 'where', siteId: SITES[0]!.id, mode: 'LINE' } }), note: 'It shows one line: anyone signs in; a team leader lands on the Line view.' },
    { id: 'enrol-display', label: 'Enrol 1: a line board', model: list({ enrol: { step: 'where', siteId: SITES[0]!.id, mode: 'DISPLAY' } }), note: 'Nobody signs in on it: it opens the line TV by itself (SCR-173).' },
    { id: 'enrol-phone', label: 'Enrol 1: a personal phone', model: list({ enrol: { step: 'where', siteId: SITES[0]!.id, mode: 'PHONE' }, people: PEOPLE }), note: 'MES-186: one person; no station, never kiosk-locked; it never reports where it is.' },
    { id: 'enrol-phone-held', label: 'Enrol 1: a phone, without workers.view', model: list({ enrol: { step: 'where', siteId: SITES[0]!.id, mode: 'PHONE' }, peopleHeld: true }), note: 'The list stays empty and says why.' },
    { id: 'enrol-scan', label: 'Enrol 2: scan this on the tablet', model: list({ enrol: { step: 'scan', device: DEVICES[3]!, enrolment: ENROLMENT } }), note: 'A made-up address. The page waits for the tablet and moves on by itself.' },
    { id: 'enrol-expired', label: 'Enrol: the code expired', model: list({ enrol: { step: 'scan', device: DEVICES[3]!, enrolment: ENROLMENT, expired: true } }) },
    { id: 'enrol-ready', label: 'Enrol 3: ready', model: list({ enrol: { step: 'ready', device: { ...DEVICES[3]!, status: 'ACTIVE' } } }) },
    { id: 'enrol-ready-display', label: 'Enrol 3: a line board is ready', model: list({ enrol: { step: 'ready', device: { ...DEVICES[3]!, status: 'ACTIVE', mode: 'DISPLAY' } } }) },
    { id: 'enrol-ready-phone', label: 'Enrol 3: a personal phone is ready', model: list({ enrol: { step: 'ready', device: { ...DEVICES[3]!, status: 'ACTIVE', mode: 'PHONE' } } }) },
    { id: 'printer-new', label: 'Add a printer', model: list({ mode: 'printers', printer: { kind: 'new', siteId: SITES[0]!.id } }) },
    { id: 'printer-edit', label: 'Change a printer', model: list({ mode: 'printers', printer: { kind: 'edit', printerId: PRINTERS[0]!.id } }) },
    { id: 'devices-selected', label: 'Devices: three ticked, Revoke 3', model: list({ selected: [DEVICES[0]!.id, DEVICES[1]!.id, DEVICES[3]!.id] }), note: 'An enrolled, a silent and a waiting device: Revoke reaches all three.' },
    {
      id: 'devices-bulk-revoke',
      label: 'Devices: revoke 3, one confirm',
      model: list({ selected: [DEVICES[0]!.id, DEVICES[1]!.id, DEVICES[3]!.id], bulk: 'revoke' }),
      note: 'The count, that their sign-ins end at once (one is in use now), an optional reason. One device alone is revoked on its record with its name typed.',
    },
    { id: 'devices-revoked-selected', label: 'Devices: a revoked one ticked, Revoke held', model: list({ tile: 'revoked', selected: [DEVICES[4]!.id] }) },
    { id: 'devices-bulk-result', label: 'Devices: the result notice', model: list({ notice: { key: 'devices.bulk.done.revoke', tone: 'warning', params: { count: 2 }, refused: [{ name: 'Lettore magazzino', problem: 'problem.conflict' }] } }) },
    { id: 'printers-selected', label: 'Printers: all three ticked, Pause 2, Resume 1', model: list({ mode: 'printers', selected: PRINTERS.map((printer) => printer.id) }), note: 'Two active, one paused: each action says its reach.' },
    { id: 'printers-bulk-pause', label: 'Printers: pause 2, one confirm', model: list({ mode: 'printers', selected: PRINTERS.map((printer) => printer.id), bulk: 'pause' }) },
    { id: 'printers-bulk-done', label: 'Printers: the result notice', model: list({ mode: 'printers', notice: { key: 'printers.bulk.done.pause', tone: 'success', params: { count: 2 } } }) },
    { id: 'empty', label: 'No tablets yet', model: list({ devices: loaded([]) }) },
    { id: 'printers-empty', label: 'No printers yet', model: list({ mode: 'printers', printers: loaded([]) }) },
    { id: 'loading', label: 'Loading', model: list({ devices: loading(), printers: loading(), failedPrinters: null, asOf: null }) },
    { id: 'error', label: 'The API did not answer', model: list({ devices: failed('problem.unavailable'), asOf: null }) },
    { id: 'viewer', label: 'A viewer: enrol and add held', model: list({ can: { manage: false, revoke: false, viewPrinters: true, managePrinters: false } }) },
    { id: 'device-binding', label: 'Device: station & mode (in use: mode held)', model: device(0), note: 'B-W2b-67: someone is signed in, so the mode waits: the card says so.' },
    { id: 'device-mode', label: 'Device: change the mode', model: device(1), note: 'B-W2b-67: station tablet, line tablet, line board or personal phone, while nobody is signed in.' },
    { id: 'device-display', label: 'Device: a line board', model: device(1, { device: { ...STATEFUL[1]!, mode: 'DISPLAY', stationId: null, lineId: LINE.id, kiosk: { checkedAt: NOW, fullScreen: true, installed: true, homeTest: 'STAYED', looksLocked: true } } }) },
    { id: 'device-kiosk', label: 'Device: the kiosk check as reported', model: device(1, { tab: 'status', device: { ...STATEFUL[1]!, kiosk: { checkedAt: NOW, fullScreen: true, installed: null, homeTest: 'NOT_TESTED', looksLocked: false } } }), note: 'PLT-227: never "locked": Android does not tell a web app it is pinned.' },
    { id: 'device-status', label: 'Device: status and danger zone', model: device(0, { tab: 'status' }) },
    { id: 'device-silent', label: 'Device: not seen for 3 days', model: device(1, { tab: 'status' }) },
    // B-W2b-24: the network the tablet said and since when someone is signed in on it (never who); an older session from yesterday.
    { id: 'device-in-use', label: 'Device: in use since this morning, on Wi-Fi', model: device(0, { tab: 'status' }), note: 'B-W2b-24: "In use since 06:12" and "Network: Wi-Fi", as the tablet said; never who (Statuto dei Lavoratori art. 4).' },
    { id: 'device-in-use-yesterday', label: 'Device: in use since yesterday, mobile data', model: device(0, { tab: 'status', device: { ...STATEFUL[0]!, network: 'CELLULAR', inUseSince: at(28, 15, 40) } }), note: 'B-W2b-24: a sign-in from another day shows the day and the time.' },
    {
      id: 'device-outdated',
      label: 'Device: an older app version, 3 actions waiting',
      model: device(2, { tab: 'status' }),
      note: 'B-W2a-42, PLT-241: the tablet runs 1.3.2, the server serves 1.4.0; it updates by itself once its queue is empty. Battery and queue as the tablet last said them.',
    },
    {
      id: 'device-not-reported',
      label: 'Device: the tablet has not said its state yet',
      model: { page: 'device', model: { prefix: PREFIX, tab: 'status', device: DEVICES[0]!, site: sites[0] ?? null, can: CAN, now: NOW, currentVersion: CURRENT_VERSION } },
      note: 'A tablet on an older app (before the report) or a browser that never said it: "not reported", never a guess.',
    },
    { id: 'device-new-code', label: 'Device: a new enrolment code', model: device(1, { enrol: { step: 'scan', device: DEVICES[1]!, enrolment: ENROLMENT } }) },
    { id: 'device-revoke', label: 'Device: revoke', model: device(0, { tab: 'status', revoking: true }) },
    { id: 'device-revoked', label: 'Device: revoked', model: device(4, { tab: 'status' }) },
    // ---- B-TH-269: Activity went (its tools are in the thread's "⋯"); the thread docks beside both tabs.
    {
      id: 'device-thread',
      label: 'Device: the thread docked beside Station & mode',
      model: device(0),
      note: 'B-TH-269: notes only (an admin record has no party), read only with devices.view beside threads.read (B-TH-005). The old ?tab=activity address lands here with the thread open.',
    },
    { id: 'device-no-thread', label: 'Device: without devices.view or threads.read (no thread)', model: device(0, {}, true), note: 'No dock and no Thread button: notes about who uses a device stay with who may see the device.' },
    { id: 'device-warehouse', label: 'Device: it stands at the warehouse', model: { page: 'device', model: { ...device(1).model, device: { ...DEVICES[1]!, stationId: null, atWarehouse: true, inUse: false, mode: 'STATION' } } } as never },
    { id: 'device-not-found', label: 'Device: not found', model: { page: 'device', model: { prefix: PREFIX, tab: 'binding', device: null, problem: 'problem.notFound', site: null, can: CAN, now: NOW } } },
  ],
})
