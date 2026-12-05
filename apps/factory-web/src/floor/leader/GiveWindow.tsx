'use client'

import { useEffect, useRef, useState } from 'react'
import { UserCheck } from 'lucide-react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useT } from '../../lib/i18n/provider'
import type { OverrideWarning } from '../../lib/window-shell/override'
import { useFloor } from '../FloorApp'
import { fetchTeam, giveBasket, type Assigned, type BasketTeam, type TeamPerson } from '../basket/api'
import { basketNameOf } from '../basket/model' // owr-s5-17 (W-82 (4)): the window names the basket "B-0001J1"
import { BASKET_NS } from '../basket/parts'
import { problemWordsOf } from '../basket/refusal'
import { undoStore } from '../basket/undo/store'
import { addSent, sentEntryOf } from '../me/sent-log' // owr-s5-f2: My record keeps a give (device only)
import { FLOOR_GIVE_KIND } from '../me/record'
import { FloorDoItAnyway } from '../tasks/shared/view/FloorDoItAnyway'
import { giveBasketsOf, givePeopleOf, giveWarningsOf, holderOf, holdsToneOf, namesNoWorkers, personLabel } from './give'
import { GiveWindowView, type GiveAction } from './view/GiveWindowView'

/**
 * owb-fl6 step 3, owb-fl-lm3a — Give to…'s container: from a basket (its leader row: the people) or from a person (Who has what: the baskets). It uses
 * the team read the leader's home has, or reads it (`GET /production/baskets/team`); one tap sends today's
 * `POST /production/dispatch/assignments` naming the basket only (fl4's seam), puts the Undo bar's entry (back to who held it) and closes.
 * Online only, as today's reassign.
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C45; build/notes/owr-s5-ov-c4-web-design.md, main's yes of
 * 2026-12-04): a give the API holds because the person lacks a skill (409 `override/NOT_QUALIFIED`) puts BASE's FloorDoItAnyway in this
 * window's place (never a sheet over a sheet; Cancel brings the people back, nothing sent); its "Give it to ‹name›" sends the SAME give
 * again with `override`, then ends as a give does. An authorisation (`refusal/NOT_AUTHORISED`) stays the refusal, as before.
 */

/** owr-s5-ov-c4-web (C45): the give the window holds (who, which basket), with its warnings. */
type GiveAnyway = { readonly personKey: string; readonly bundleId: string; readonly code: string; readonly warnings: readonly OverrideWarning[] }

export type GiveFrom = { readonly kind: 'basket'; readonly bundleId: string; readonly code: string } | { readonly kind: 'person'; readonly key: string }

export function GiveWindow({ open, onClose, from, team: given, onChanged }: { readonly open: boolean; readonly onClose: () => void; readonly from: GiveFrom | null; readonly team?: BasketTeam | null; readonly onChanged: () => void }) {
  const { api, me, sessionEnded, floorLocale: locale, online } = useFloor()
  const tb = useT(BASKET_NS)
  const tl = useT('floor-board')
  const feedback = useConfirmFeedback()
  const [team, setTeam] = useState<BasketTeam | null>(given ?? null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>(given ? 'ready' : 'loading')
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [readAt, setReadAt] = useState(() => Date.now())
  // owr-s5-ov-c4-web (C45): the give held by a skill, while the window asks why.
  const [anyway, setAnyway] = useState<GiveAnyway | null>(null)
  const givenNow = useRef(given)
  givenNow.current = given

  useEffect(() => {
    if (!open) return
    setSaid(null)
    setAnyway(null)
    setReadAt(Date.now())
    if (givenNow.current) {
      setTeam(givenNow.current)
      return setState('ready')
    }
    setState('loading')
    let live = true
    void fetchTeam(api).then((answer) => {
      if (!live) return
      if (answer.ok) {
        setTeam(answer.value)
        setState('ready')
      } else setState('failed')
    })
    return () => {
      live = false
    }
  }, [open, api])

  if (!me || !from) return null
  const words = (n: number) => tb('give.person', { n })
  const rowOf = (bundleId: string) => team?.orders.flatMap((order) => order.baskets).find((row) => row.bundleId === bundleId) ?? null

  const give = async (personKey: string, bundleId: string, code: string) => {
    if (busy || !team) return
    const person = team.people.find((one) => one.key === personKey)
    if (!person) return
    const index = team.people.indexOf(person)
    const was = holderOf(team, bundleId)
    if (was?.key === personKey) return onClose()
    setBusy(true)
    setSaid(null)
    const answer = await giveBasket(api, personKey, bundleId)
    setBusy(false)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      // owr-s5-ov-c4-web (C45): a skill hold the team leader may pass — the window asks why.
      const warnings = giveWarningsOf(answer.problem, tb)
      if (warnings) {
        feedback('warning')
        return setAnyway({ personKey, bundleId, code, warnings })
      }
      feedback('error')
      // owr-s5-24 step 9 (b): a refusal in the floor's own words (basket/refusal.ts), never the office's English
      return setSaid(problemWordsOf(answer.problem, tb))
    }
    afterGive(answer, person, index, was, bundleId, code)
  }

  /** The give went through: My record, the Undo bar (back to who held it), read again, close. */
  const afterGive = (answer: { readonly value: Assigned }, person: TeamPerson, index: number, was: TeamPerson | null, bundleId: string, code: string) => {
    if (!team) return
    feedback('success')
    // owr-s5-f2 (FLOOR finish audit row 4; P fplus.js:229 "Given to · — → Petra Printer"): My record keeps the give, on this device only.
    addSent(sentEntryOf(FLOOR_GIVE_KIND, { code }, answer.value.assignment.id, me.worker.id, new Date(), { code, givenTo: personLabel(person, index, words) }))
    undoStore.put(me.worker.id, {
      kind: 'give',
      code,
      from: was ? personLabel(was, team.people.indexOf(was), words) : null,
      to: personLabel(person, index, words),
      assignment: { id: answer.value.assignment.id, version: answer.value.assignment.version },
      backTo: was?.key ?? null,
      pic: { id: bundleId, label: null, picture: rowOf(bundleId)?.picture ?? null, at: Date.now() },
    })
    onChanged()
    onClose()
  }

  /** owr-s5-ov-c4-web (C45): "Give it to ‹name›" — the held give again with the reason (online only); the window closes first. */
  const giveAnyway = async (override: OverrideInput) => {
    const held = anyway
    if (!held || busy || !team) return
    const person = team.people.find((one) => one.key === held.personKey)
    if (!person) return setAnyway(null)
    if (!online) {
      setAnyway(null)
      feedback('error')
      return setSaid(tb('dock.needsNetwork'))
    }
    const was = holderOf(team, held.bundleId)
    setBusy(true)
    const answer = await giveBasket(api, held.personKey, held.bundleId, override)
    setBusy(false)
    setAnyway(null)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setSaid(problemWordsOf(answer.problem, tb))
    }
    afterGive(answer, person, team.people.indexOf(person), was, held.bundleId, held.code)
  }

  const codeOf = (bundleId: string): string => rowOf(bundleId)?.code ?? ''
  const onAction = (action: GiveAction) => {
    switch (action.type) {
      case 'close':
        return onClose()
      case 'person':
        return from.kind === 'basket' ? void give(action.key, from.bundleId, from.code) : undefined
      case 'basket':
        return from.kind === 'person' ? void give(from.key, action.bundleId, codeOf(action.bundleId)) : undefined
    }
  }

  const personOf = from.kind === 'person' && team ? team.people.find((one) => one.key === from.key) : null
  const anywayPerson = anyway && team ? team.people.find((one) => one.key === anyway.personKey) : null
  return (
    <>
      <GiveWindowView
        model={{
          open: open && anyway === null,
          title: from.kind === 'basket' ? tl('give.title', { code: basketNameOf(from.code) }) : tb('give.titlePerson', { name: personOf ? personLabel(personOf, team!.people.indexOf(personOf), words) : '' }),
          state,
          people: team && from.kind === 'basket' ? givePeopleOf(team, from.bundleId, words).map((person) => ({ ...person, holdsTone: holdsToneOf(team, person.key, locale) })) : null,
          baskets: team && from.kind === 'person' ? giveBasketsOf(team, from.key, locale) : null,
          readAt,
          said,
          busy,
          noNames: team ? namesNoWorkers(team) : false,
        }}
        onAction={onAction}
      />
      {/* owr-s5-ov-c4-web (C45): the skill hold's "Do it anyway" in Give to…'s place (Cancel: back to the people). */}
      <FloorDoItAnyway
        open={open && anyway !== null}
        onClose={() => setAnyway(null)}
        warnings={anyway?.warnings ?? []}
        act={{ words: tb('anyway.act.give', { name: anywayPerson && team ? personLabel(anywayPerson, team.people.indexOf(anywayPerson), words) : '' }), icon: <UserCheck />, busy, run: (override) => void giveAnyway(override) }}
      />
    </>
  )
}
