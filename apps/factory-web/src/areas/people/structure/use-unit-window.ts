'use client'

import { useCallback, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import type { OfficeScope } from '../../../shell/scope/scope-model'
import { getProductionCustomers } from '../../production/_shared/customer/use-customers'
import { problemKeyOf } from '../../production/teams/model'
import { setTeamLead } from '../_shared/api'
import { createUnit, patchUnit, type UnitRecord } from './api'
import {
  leaderChanged,
  newUnitDraftOf,
  newUnitParentOf,
  pickColour,
  pickIcon,
  pickLetters,
  toggleWorksFor,
  unitBodyOf,
  unitDraftOf,
  unitHeldOf,
  withLeader,
  type Tree,
  type UnitDraft,
} from './model'
import type { UnitWindowActions, UnitWindowModel } from './view/StructureWindows'

/**
 * owr-s3-fin3 (finish audit row 19; prototype teams.js:154, :64, org.js:285, :294-295) — "A new unit" / "Edit the profile" as ONE hook,
 * for the two pages that open the window over themselves: People › Factory structure (New unit…, a profile's Edit, the `?new=team` and
 * `&edit=1` addresses) and Production › Teams (New team… = `unew||team`, a column's pencil = `uedit|<id>`). Moved here from
 * StructurePage.tsx with no change: it keeps the draft (model.ts), reads the customers "Works for" offers once, and saves as before — a
 * new unit is ONE POST with the window's own key (owr-b-44: a second press replays it, one unit is made); an edit is today's PUT …/lead
 * when the leader changed, then ONE PATCH at the version it holds. Made → `onMade(id, name)`; saved → `onSaved()`; the window closes
 * first. Close (Cancel) only closes. The page mounts `<UnitWindow model={…} actions={…} />` (view/StructureWindows.tsx) from the answer.
 */
export interface UnitWindowHost {
  /** The structure's tree (null: not read yet): a new unit's parent and site, the names a name may not repeat, "Under …", its colour. */
  readonly tree: Tree | null
  /** The office's site (a new unit's site when its parent names none). */
  readonly scope: Pick<OfficeScope, 'siteId' | 'sites'>
  /** The catalogue's "Group" (`kind.GROUP`): a new unit's kind word (a team has none). */
  readonly groupWord: string
  /** owr-s3-10b: Admin › Fields & lists for "Add your own fact" (fields.manage), else null. */
  readonly factsHref: string | null
  /** A new unit is made (its id, its name as typed). */
  readonly onMade: (id: string, name: string) => void
  /** A unit's profile is saved. */
  readonly onSaved: () => void
}

export interface UnitWindowHook {
  readonly model: UnitWindowModel
  readonly actions: UnitWindowActions
  /** "A new unit" under the unit asked for (else the first unit at the top that is no team; none: the top); a team when `takesOrders`. */
  readonly openNew: (parentId: string | null, takesOrders?: boolean) => void
  /** "Edit the profile" of the unit as read (GET /people/units/:id: its people for the leader and the stand-in). */
  readonly openEdit: (record: UnitRecord) => void
}

interface UnitWinState {
  readonly draft: UnitDraft | null
  readonly record: UnitRecord | null
  readonly busy: boolean
  readonly problem: string | null
}

const CLOSED: UnitWinState = { draft: null, record: null, busy: false, problem: null }

export function useUnitWindow(api: ApiClient, host: UnitWindowHost): UnitWindowHook {
  const { tree, scope, groupWord, factsHref } = host
  const [unitWin, setUnitWin] = useState<UnitWinState>(CLOSED)
  // owr-b-44: ONE key per New unit window — every press of Save sends it, so the API makes the unit once (a second press replays it).
  const newUnitKey = useRef(newIdempotencyKey())
  const [customers, setCustomers] = useState<readonly { id: string; name: string }[] | null>(null)
  const readCustomers = useCallback(() => {
    if (customers) return
    getProductionCustomers(api, 'work-orders')
      .then((answer) => setCustomers(answer.customers.map((party) => ({ id: party.id, name: party.name }))))
      .catch(() => setCustomers([]))
  }, [api, customers])
  const openNewUnit = useCallback(
    (parentId: string | null, takesOrders = false) => {
      const parent = parentId ? tree?.byId.get(parentId)?.unit : null
      const siteId = parent?.siteId ?? scope.siteId ?? tree?.roots[0]?.unit.siteId ?? scope.sites[0]?.id ?? ''
      // owr-s3-15 (org.js:184 oeInit): under the unit asked for, else the first unit at the top that is no team; none: the top
      newUnitKey.current = newIdempotencyKey()
      setUnitWin({ draft: newUnitDraftOf({ siteId, parentId: newUnitParentOf(tree, parentId), takesOrders, count: tree?.order.length ?? 0, kindWord: groupWord }), record: null, busy: false, problem: null })
      readCustomers()
    },
    [tree, scope.siteId, scope.sites, readCustomers, groupWord],
  )
  const openEditUnit = useCallback(
    (record: UnitRecord) => {
      setUnitWin({ draft: unitDraftOf(record), record, busy: false, problem: null })
      readCustomers()
    },
    [readCustomers],
  )

  const setUnitDraft = (next: (draft: UnitDraft) => UnitDraft) => setUnitWin((current) => (current.draft && !current.busy ? { ...current, draft: next(current.draft), problem: null } : current))
  const otherNames = (tree?.order ?? []).filter((node) => node.unit.id !== unitWin.draft?.id).map((node) => node.unit.name)
  const unitHeld = unitWin.draft ? unitHeldOf(unitWin.draft, otherNames) : null
  const saveUnit = async () => {
    const draft = unitWin.draft
    if (!draft || unitWin.busy || unitHeld) return
    setUnitWin((current) => ({ ...current, busy: true, problem: null }))
    try {
      if (draft.id === null) {
        const made = await createUnit(api, { ...unitBodyOf(draft), siteId: draft.siteId, parentId: draft.parentId }, newUnitKey.current)
        setUnitWin(CLOSED)
        host.onMade(made.id, draft.name.trim())
      } else {
        let version = draft.version
        if (leaderChanged(draft, unitWin.record)) version = (await setTeamLead(api, draft.id, { version, employeeId: draft.leaderId })).version
        await patchUnit(api, draft.id, { ...unitBodyOf(draft), version })
        setUnitWin(CLOSED)
        host.onSaved()
      }
    } catch (error) {
      setUnitWin((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }

  return {
    model: { open: unitWin.draft !== null, draft: unitWin.draft, record: unitWin.record, parentName: unitWin.draft?.parentId ? (tree?.byId.get(unitWin.draft.parentId)?.unit.name ?? null) : null, customers, factsHref, held: unitHeld, busy: unitWin.busy, problem: unitWin.problem },
    actions: {
      onClose: () => setUnitWin((current) => (current.busy ? current : CLOSED)),
      onTeam: (team) => setUnitDraft((draft) => ({ ...draft, takesOrders: team, kindWord: team ? '' : draft.kindWord || groupWord })),
      onName: (name) => setUnitDraft((draft) => ({ ...draft, name })),
      onKind: (kindWord) => setUnitDraft((draft) => ({ ...draft, kindWord })),
      onAbout: (about) => setUnitDraft((draft) => ({ ...draft, about })),
      onLetters: () => setUnitDraft((draft) => ({ ...draft, picture: pickLetters(draft.picture) })),
      onIcon: (icon) => setUnitDraft((draft) => ({ ...draft, picture: pickIcon(draft.picture, icon) })),
      onColour: (colour) => setUnitDraft((draft) => ({ ...draft, picture: pickColour(draft.picture, colour) })),
      onLeader: (employeeId) => setUnitDraft((draft) => withLeader(draft, employeeId)),
      onStandIn: (employeeId) => setUnitDraft((draft) => ({ ...draft, standInId: employeeId, standInUntil: employeeId ? draft.standInUntil : '' })),
      onStandInUntil: (day) => setUnitDraft((draft) => ({ ...draft, standInUntil: day })),
      onWorksFor: (partyId) => setUnitDraft((draft) => toggleWorksFor(draft, partyId)),
      onMax: (maxBaskets) => setUnitDraft((draft) => ({ ...draft, maxBaskets })),
      onTakesNew: (takesNewOrders) => setUnitDraft((draft) => ({ ...draft, takesNewOrders })),
      onSave: () => void saveUnit(),
    },
    openNew: openNewUnit,
    openEdit: openEditUnit,
  }
}
