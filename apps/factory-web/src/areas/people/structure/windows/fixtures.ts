import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { LIA_RECORD, PEOPLE, UNITS } from '../fixtures'
import { addDraftOf, closeBlockersOf, isAsk, listRowsOf, mergeCandidatesOf, mergeDraftOf, mergeLeadersOf, mergeMovesOf, moveAskOf, moveChoicesOf, moveTargetsOf, newUnitDraftOf, personDraftOf, tickMerge, treeOf, unitDraftOf, type Drag } from '../model'
import { StructureWindowsLab, type WindowsLabModel } from './WindowsLab'

/**
 * owb-ss-lm3e — People › Factory structure's windows with made-up data (design index `/design/SCR-owb-structure-windows/<case>`): the
 * look-match rows W1–W8 (prototype org.js orgModal: uedit, unew, opick, oconf, uclose, orgtpl, padd, pedit) and "Take the person out".
 * Made-up names only; no figure about one person's work.
 */
const tree = treeOf(UNITS, PEOPLE)
/** The office's role names the role selects offer (made up). */
const ROLES = ['Planner', 'Quality checker', 'Team leader', 'Worker']
const node = (id: string) => tree.byId.get(id)!
const quiet = { held: null, busy: false, problem: null } as const
const moveKian: Drag = { kind: 'unit', id: 't-kian' }
const asked = moveAskOf(tree, moveKian, 'u-quality')
const merge = tickMerge(mergeDraftOf(tree, 't-noor'), 't-kian')
const confirm = { ...merge, step: 'confirm' as const }

const cases: { id: string; label: string; model: WindowsLabModel }[] = [
  { id: 'edit', label: 'W1 · Edit the profile (a team): who it is, how it works', model: { kind: 'unit', model: { open: true, draft: unitDraftOf(LIA_RECORD), record: LIA_RECORD, parentName: null, customers: [{ id: 'p-alpha', name: 'Brand Alpha' }, { id: 'p-beta', name: 'Brand Beta' }], ...quiet } } },
  { id: 'new', label: 'W2 · A new unit (a team), under Seed Factory A', model: { kind: 'unit', model: { open: true, draft: newUnitDraftOf({ siteId: 'site-a1', parentId: 'u-top', takesOrders: true, count: tree.order.length }), record: null, parentName: 'Seed Factory A', customers: [], ...quiet } } },
  { id: 'move', label: 'W3 · Move Team Kian: the units it may go under', model: { kind: 'move', model: { open: true, drag: moveKian, name: 'Team Kian', ask: null, refusal: null, targets: moveTargetsOf(tree, moveKian), choices: moveChoicesOf(tree, moveKian), query: '', busy: false, problem: null } } },
  { id: 'move-ask', label: 'W3 · Move Team Kian under Quality: what moves with it', model: { kind: 'move', model: { open: true, drag: moveKian, name: 'Team Kian', ask: isAsk(asked) ? asked : null, refusal: null, targets: moveTargetsOf(tree, moveKian), query: '', busy: false, problem: null } } },
  { id: 'merge', label: 'W4 · Merge Team Noor with…: Team Kian ticked', model: { kind: 'merge', model: { open: true, draft: merge, tree, candidates: mergeCandidatesOf(tree, 't-noor'), leaders: mergeLeadersOf(tree, merge), moves: mergeMovesOf(tree, merge), query: '', busy: false, problem: null } } },
  { id: 'merge-confirm', label: 'W4 · 2 units become one: which profile stays, its name, its leader', model: { kind: 'merge', model: { open: true, draft: confirm, tree, candidates: mergeCandidatesOf(tree, 't-noor'), leaders: mergeLeadersOf(tree, confirm), moves: mergeMovesOf(tree, confirm), query: '', busy: false, problem: null } } },
  { id: 'close', label: 'W5 · Close Team Noor: what to move first', model: { kind: 'close', model: { open: true, node: node('t-noor'), reading: false, blockers: closeBlockersOf(node('t-noor'), 1), busy: false, problem: null } } },
  { id: 'ready', label: 'W6 · Ready-made factory structures: three to start from, the one in use marked', model: { kind: 'ready', model: { open: true, inUse: 'SUPERVISORS', pick: null, preview: null, reading: false, busy: false, problem: null } } },
  { id: 'add', label: 'W7 · Add a person', model: { kind: 'add', model: { open: true, floorHref: '/w/demo/people/employees?add=1', roles: ROLES, draft: addDraftOf('t-noor', '2026-11-28'), units: listRowsOf(tree, new Set(), false).map((row) => ({ id: row.unit.id, name: row.unit.name, depth: row.depth })), ...quiet } } },
  { id: 'person', label: 'W8 · Edit the person: role, reads and speaks, with us since', model: { kind: 'person', model: { open: true, roles: ROLES, name: 'Omar Ortis', draft: personDraftOf({ id: 'e-omar', version: 1, jobRole: 'Worker', locale: 'en', startDate: '2024-03-01' }), phone: false, ...quiet } } },
  // owr-s3-5 step 4 (prototype org.js premove): the design's words; Take out starts today's leaver steps (the last working day asked).
  { id: 'take-out', label: 'Take Omar Ortis out (the leaver steps)', model: { kind: 'takeOut', model: { open: true, name: 'Omar Ortis', lastDay: '2026-11-30', held: null, busy: false, problem: null } } },
]

export const designScreen = defineDesignScreen<WindowsLabModel>({
  screen: 'SCR-owb-structure-windows',
  title: 'People › Factory structure — the windows: edit, new unit, move, merge, close, ready-made, add a person, edit the person, take out (owb-ss-lm3e)',
  view: StructureWindowsLab,
  cases,
})
