import { defineDesignScreen } from '../../lib/design/design-screen'
import type { CallForMe } from '../calls/api'
import { signedInFrame, onFloor } from '../frame/fixtures'
import type { FrameModel } from '../frame/view/FloorFrameView'
import { homeTiles, tilePage, type FloorMode } from '../model'
import { BOXES_WAIT } from '../tasks/pack/phone/fixtures'
import type { OpenItem } from '../tasks/scans/timing'
import { HomeView, type HomeViewModel } from './view/HomeView'

/**
 * SCR-022's cases: the floor frame (operator chip, offline banner with the queue's counts, Help, operator menu, idle
 * sign-out) around the tile home, per station mode and per person's floor permissions, and the offline queue's states. Made-up people and places only. The tiles come from the
 * same rule as the live page (model.ts `homeTiles`): Scan anything and the floor tasks open (every tile is built: none says
 * "Coming soon"). B-W2b-F50: at the packing bench Operation comes after Garment labels and Pack (the `packing` case).
 */

// The floor role templates' permissions (factory-domain auth/roles/templates: operator, floor_inspector).
const OPERATOR = ['floor.work', 'print.view', 'print.labels', 'inventory.locations.view', 'inventory.transfer', 'inventory.issue', 'inventory.receive', 'production.cut', 'production.bundles', 'production.scan', 'production.serials', 'shipping.pack']
const INSPECTOR = ['floor.work', 'print.view', 'print.labels', 'inventory.locations.view', 'inventory.transfer', 'production.scan', 'quality.inspections.view', 'quality.inspections.record', 'quality.garments.release']

// B-W2b-73: a team leader's floor permissions as they bear on the tiles.
const LEAD = [...OPERATOR, 'floor.lead', 'plant.report']

const home = (mode: FloorMode | null, extra: Partial<HomeViewModel> = {}, permissions = OPERATOR, blocks = false, page = 0, deviceMode: string | null = null): HomeViewModel => {
  const shown = tilePage(homeTiles(mode, permissions, blocks, deviceMode), page)
  return {
    frame: signedInFrame('home.title', { showHome: false }),
    mode,
    tiles: shown.tiles,
    more: shown.pages > 1 ? shown.more : null,
    notice: { due: blocks, blocksScans: blocks },
    ...extra,
  }
}

// B-W2b-69: "Unfinished on this tablet". Made-up tickets only.
const open = (state: OpenItem['state'], extra: Partial<OpenItem> = {}): OpenItem => ({ bundleId: 'b-123', bundleCode: 'B-000123', operation: { id: 'op-30', seq: 30, code: 'SEW-SLV', name: 'Attaccare maniche' }, state, pausedAt: state === 'PAUSED' ? '2026-10-29T10:58:00.000Z' : null, runningSince: state === 'RUNNING' ? '2026-10-29T09:12:00.000Z' : null, pausedAtClockOut: false, ...extra })

// Two people call while a window is open. Made-up people.
const calling = (id: string, hurt: boolean, by: string, name: string): CallForMe => ({
  emergency: null,
  id, status: 'SENT', type: { code: hurt ? 'SAFETY' : 'TEAM_LEADER', kind: hurt ? 'OTHER' : 'SUPERVISOR', labelIt: hurt ? 'Sicurezza' : 'Capo squadra', labelEn: hurt ? 'Safety' : 'Team leader', labelI18n: {} }, group: hurt ? null : 'PROBLEM', hurt,
  place: { told: 'STATION', name, maybe: null }, basket: null, note: null, by, device: null, sentAt: '2026-10-29T09:12:00.000Z', escalated: false, mine: false, here: false, comers: [], rung: 0, pressedAt: null, again: false, before: null, closed: null,
})
const TWO_CALLS: NonNullable<FrameModel['calls']> = { list: [calling('call-2', false, 'Bea Demo', 'SEW-02'), calling('call-1', true, 'Carlo Demo', 'CUT-02')], sent: {}, cards: {}, number: '112', unsent: null }

export const designScreen = defineDesignScreen<HomeViewModel>({
  screen: 'SCR-022',
  title: 'Floor shell & tile home',
  view: onFloor(HomeView),
  cases: [
    { id: 'cutting', label: 'Cutting table (operator)', model: home('cutting'), note: 'Mode from the station\'s work centre (CUTTING): Operation (the cutting operation), Cut a hide, Bundles and Scan anything open. A hide scanned here opens Cut a hide with it, a bundle opens Bundles.' },
    {
      id: 'own-nobody-came',
      label: 'My call for a person hurt, on every page: they said that they come, and nobody came',
      model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, calls: { list: [], sent: {}, cards: {}, number: '112', unsent: null, own: [{ id: 'call-own', status: 'ON_THE_WAY', sentAt: '2026-10-29T09:10:00.000Z', place: 'Cutting', heard: null, seenBy: null, comers: [{ by: { kind: 'WORKER', name: 'Paolo Demo' }, at: '2026-10-29T09:12:00.000Z', here: null }] }] } }) }),
    },
    { id: 'boxes-wait', label: 'A tablet with no station, boxes wait', model: home(null, { boxes: { read: BOXES_WAIT, now: 0, rtl: false } }, ['floor.work', 'shipping.pack', 'print.view', 'print.labels']), note: 'Who may pack reads on the first page how many boxes wait; one tap opens a box.' },
    { id: 'sewing', label: 'Sewing station', model: home('sewing', { frame: signedInFrame('home.title', { showHome: false, station: { name: 'SEW-04 · Linea 2 St 4', site: 'Stabilimento Demo Nord' } }) }) },
    {
      id: 'packing',
      label: 'Packing bench',
      model: home('packing', { frame: signedInFrame('home.title', { showHome: false, station: { name: 'PACK-01 · Banco imballo', site: 'Stabilimento Demo Nord' } }) }),
      // B-W2b-F50 (Owner answer 2026-11-15): the bench's own jobs first, as at the inspection bench.
      note: 'Page one: My work, Garment labels, Pack, Report an incident, Scan anything + More; Operation leads page two (a team leader: My work, Garment labels; Pack on page two). A bundle scanned here still opens Operation, a serial or a pack slip Pack.',
    },
    { id: 'inspection', label: 'Inspection bench (inspector)', model: home('inspection', { frame: signedInFrame('home.title', { showHome: false, station: { name: 'QC-01 · Banco collaudo', site: 'Stabilimento Demo Nord' } }) }, INSPECTOR) },
    {
      id: 'warehouse',
      label: 'Warehouse device (no station)',
      model: home('warehouse', { frame: signedInFrame('home.title', { showHome: false, station: { name: null, site: 'Stabilimento Demo Nord' } }) }),
      // B-W2b-F37: page one is My work, Receive, Pick & issue (the tree's order; Owner 2026-11-13); Move & put away after Pick & issue.
      note: 'A device with no station is a warehouse device: Receive (inventory.receive, the operator\'s since B-W1-33) and Pick & issue open. B-W2b-308: My work (the task inbox) first. B-W2b-F37: Pick & issue after Receive, Move & put away after Pick & issue (on the More page when the first is full); a lot, hide, roll or remnant label scanned here opens Move & put away, a traveller Pick & issue.',
    },
    {
      id: 'notice-blocks',
      label: 'Worker notice due: scans held',
      model: home('cutting', {}, OPERATOR, true),
      note: 'The site names workers and this worker has not acknowledged the version in force: every scan tile says "Read the notice first"; the card opens the notice (SCR-025).',
    },
    {
      id: 'notice-due',
      label: 'Worker notice due (station site, not blocking)',
      model: { ...home('cutting'), notice: { due: true, blocksScans: false } },
      note: 'A site that records stations only: the notice is shown, nothing is held.',
    },
    { id: 'no-job', label: 'The office has not chosen the person\'s job', model: { ...home('cutting', {}, []), noJob: true }, note: 'Nothing else is said, no letter either (the server shows this person nothing). It opens by itself once the job is chosen.' },
    // B-W2b-73: nothing falls off a full Home.
    { id: 'more-first', label: 'A lead\'s full Home: More', model: home('cutting', {}, LEAD), note: 'More than six: five tiles and More, the Line view and Scan anything on this page.' },
    { id: 'more-second', label: 'A lead\'s full Home: the second page', model: home('cutting', {}, LEAD, false, 1), note: 'Machine, Clock, Help; Back to the first page.' },
    { id: 'more-operator', label: 'An operator\'s full Home at the warehouse: the second page', model: home('warehouse', { frame: signedInFrame('home.title', { showHome: false, station: { name: null, site: 'Stabilimento Demo Nord' } }) }, [...OPERATOR, 'sales.returns.receive', 'purchasing.subcontract.kit', 'plant.report'], false, 1), note: 'Clock in & out is never lost to a full Home.' },
    { id: 'line-tablet', label: 'A line tablet (no station)', model: home(null, { frame: signedInFrame('home.title', { showHome: false, station: { name: null, site: 'Stabilimento Demo Nord' } }) }, LEAD, false, 0, 'LINE'), note: 'No warehouse tile: Clock, the Line view, Scan anything.' },
    { id: 'phone', label: 'A person\'s own phone', model: home(null, { frame: signedInFrame('home.title', { showHome: false, station: { name: null, site: 'Stabilimento Demo Nord' } }) }, OPERATOR, false, 0, 'PHONE'), note: 'No warehouse tile: Clock, My day, Scan anything.' },
    { id: 'move-held', label: 'A page this tablet cannot open offline', model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, online: false, moveHeld: true }), offline: { held: null } }), note: 'B-W2b-F6: the screen stays and says why, here and on every floor screen: never the browser\'s error page.' },
    { id: 'no-tiles', label: 'Nothing to do with this role', model: home('cutting', {}, ['print.view']), note: 'A worker without floor.work: no tile, the words say whom to ask.' },
    { id: 'call-over-window', label: 'Two calls while a window is open', model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, menuOpen: true, calls: TWO_CALLS }) }), note: 'A person hurt first, then who needs the leader: the cards stand in the open window, above it, with their presses; the window under them stays as it is (frame/CallsHere.tsx).' },
    { id: 'operator-menu', label: 'Operator menu open', model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, menuOpen: true }) }), note: 'Switch person (scan a badge), the language for this session, Sign out.' },
    { id: 'help', label: 'Help open', model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, helpOpen: true }) }), note: 'W1: words only; calling for help is W2b.' },
    {
      id: 'idle',
      label: 'Idle sign-out countdown',
      model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, idle: { warning: true, secondsLeft: 21 } }) }),
      note: 'After the site\'s idle minutes less 30 seconds: "I am here" or Esc stays; zero signs out.',
    },
    {
      id: 'offline',
      label: 'Offline, nothing waiting',
      model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, online: false }), offline: { held: null } }),
      note: 'B-W0-30: every action at a cutting table is saved on this tablet and sent when the network is back.',
    },
    {
      id: 'queue-online',
      label: 'Online, everything recorded',
      model: home('sewing', { frame: signedInFrame('home.title', { showHome: false, lastSentAt: '2026-10-29T09:58:00.000Z' }) }),
      note: 'Nothing waits: the banner leaves (it comes back the moment an action waits).',
    },
    {
      id: 'queue-offline-pending',
      label: 'Offline, 4 actions waiting',
      model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, online: false, pending: 4, lastSentAt: '2026-10-29T09:38:00.000Z' }), offline: { held: null } }),
      note: 'owr-s5-25 (the design\'s fNet): ONE line in the foot — No network, your work is saved on this tablet, and the chip "✓ 4 wait"; no card at the top.',
    },
    {
      id: 'queue-sending',
      label: 'Back online: sending',
      model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, pending: 3, lastSentAt: '2026-10-29T09:38:00.000Z' }) }),
      note: 'Online with actions still on their way: they go in the queue\'s order, one send at a time. owr-s5-25: nothing shows (the design shows nothing while the network is there).',
    },
    {
      id: 'queue-refused',
      label: 'An action was refused',
      model: home('sewing', { frame: signedInFrame('home.title', { showHome: false, pending: 1, refused: 1, lastSentAt: '2026-10-29T09:58:00.000Z' }) }),
      note: 'The banner turns red with the refused count; Open queue shows why in words and the one fix. owr-s5-25: the only state the DS card stays for (kept beside the design: the refused actions need a door).',
    },
    {
      id: 'held-network',
      label: 'Offline at the inspection bench',
      model: home('inspection', { frame: signedInFrame('home.title', { showHome: false, online: false, station: { name: 'QC-01 · Banco collaudo', site: 'Stabilimento Demo Nord' } }), offline: { held: 'inspect' } }, INSPECTOR),
      note: 'Inspections and releases take their number from the office at once: they wait for the network (never queued). Scans still go on.',
    },
    {
      id: 'held-network-warehouse',
      label: 'Offline at the warehouse',
      model: home('warehouse', { frame: signedInFrame('home.title', { showHome: false, online: false, station: { name: null, site: 'Stabilimento Demo Nord' } }), offline: { held: 'receive' } }),
      note: 'A goods receipt and its lots take their numbers from the office at once: receiving waits for the network.',
    },
    {
      id: 'numbers-low',
      label: 'Bundle ticket numbers running low (offline)',
      model: home('cutting', { frame: signedInFrame('home.title', { showHome: false, online: false, pending: 6 }), offline: { held: null }, lowNumbers: [{ kind: 'BUNDLE', left: 12 }] }),
      note: 'Tickets printed offline take numbers from this tablet\'s own block; it tops up by itself with the next send.',
    },
    { id: 'resume-paused', label: 'Unfinished: a paused bundle', model: home('sewing', { resume: { items: [open('PAUSED')], asOf: null } }), note: '"Paused: B-000123 at Op 30 since 11:58 · Continue": Continue opens the job at the step it was left. Hidden when nothing is open.' },
    { id: 'resume-clock-out', label: 'Unfinished: paused at clock-out', model: home('sewing', { resume: { items: [open('PAUSED', { pausedAtClockOut: true })], asOf: null } }) },
    { id: 'resume-running', label: 'Unfinished: running and paused', model: home('sewing', { resume: { items: [open('RUNNING', { bundleId: 'b-124', bundleCode: 'B-000124' }), open('PAUSED')], asOf: null } }) },
    { id: 'resume-offline', label: 'Unfinished offline, from this tablet', model: home('sewing', { frame: signedInFrame('home.title', { showHome: false, online: false }), offline: { held: null }, resume: { items: [open('PAUSED')], asOf: '2026-10-29T10:59:00.000Z' } }), note: 'The last answer of this visit, with its as-of time.' },
    { id: 'myday-answer', label: 'A dispute answered: the badge on the My day tile', model: home('sewing', { mydayAnswers: 1 }), note: 'B-W2b-68: the number only, for the person signed in.' },
    // B-W2b-308: what waits at the warehouse, on the My work and Move & put away tiles.
    { id: 'w2b-308-warehouse-counts', label: 'W2b: the warehouse tiles count what waits', model: home('warehouse', { frame: signedInFrame('home.title', { showHome: false, station: { name: null, site: 'Stabilimento Demo Nord' } }), tileCounts: { mywork: 6, move: 3 } }, LEAD), note: 'My work counts the person\'s tasks, Move & put away its put-aways, moves and quarantine moves (a new quarantine move task adds one). Not read yet: no number, never 0.' },
    { id: 'switched', label: 'Person switched by a badge', model: home('cutting', { switched: { from: 'Bea Esempio', to: 'Ada Demo' } }), note: 'The next person scanned their badge on Home (badge-only site): one line says who left and who is on.' },
    { id: 'badge-refused', label: 'A badge that does not open this tablet', model: home('cutting', { badgeRefused: true }), note: 'The person signed in stays.' },
  ],
})
