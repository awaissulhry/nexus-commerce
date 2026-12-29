'use client'

import { useEffect, useRef, useState } from 'react'
import { UserCheck } from 'lucide-react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { TAKE_OVER_RUNNING } from '@nexus/factory-domain/production/terminal/rules'
import { useT } from '../../lib/i18n/provider'
import { ActKeys } from '../../lib/team-hand/act-keys'
import { handShortName } from '../../lib/team-hand/model'
import { giveBasketRequest, giveOrderRequest, giveStepRequest, orderGivenCounts, widerOverride, type HandAssigned, type HandOrderGiven } from '../../lib/team-hand/requests'
import { HAND_ACTS_NS } from '../../lib/team-hand/words'
import type { OverrideWarning } from '../../lib/window-shell/override'
import { useFloor } from '../FloorApp'
import { fetchTeam, sendHandOnce, type BasketTeam, type TeamPerson } from '../basket/api'
import { basketNameOf } from '../basket/model' // owr-s5-17 (W-82 (4)): the window names the basket "B-0001J1"
import { BASKET_NS } from '../basket/parts'
import { problemWordsOf } from '../basket/refusal'
import { undoStore } from '../basket/undo/store'
import { addSent, sentEntryOf } from '../me/sent-log' // owr-s5-f2: My record keeps a give (device only)
import { FLOOR_GIVE_KIND } from '../me/record'
import { FloorDoItAnyway } from '../tasks/shared/view/FloorDoItAnyway'
import { giveBasketsOf, giveOrdersOf, givePeopleOf, giveWarningsOf, holderOf, namesNoWorkers, newWarningsOf, personLabel } from './give'
import { GiveWindowView, type GiveAction } from './view/GiveWindowView'

/**
 * owb-fl6 step 3, owb-fl-lm3a — Give to…'s container: from a basket (its leader row: the people) or from a person (Who has what: the baskets). It uses
 * the team read the leader's home has, or reads it (`GET /production/baskets/team`); one tap sends today's
 * `POST /production/dispatch/assignments` naming the basket only (fl4's seam), puts the Undo bar's entry (back to who held it) and closes.
 * Online only, as today's reassign.
 * S5 N25 (owner round 2026-12-17): also a WHOLE ORDER — "Give the order…" beside Change all (its people), "A whole order…" in the person
 * window (the team's orders): `POST /production/dispatch/orders/:id/give`, one act with ONE Undo. The Undo of a give goes back to the
 * person the ANSWER names (`backTo`), not to who this phone saw.
 * owr-s5-ov-c4-web (BLOCKS.md C45): a give the API holds with warnings (409 `override/…`) puts BASE's FloorDoItAnyway in this window's
 * place (never a sheet over a sheet; Cancel brings the list back, nothing sent); its act sends the SAME give again with `override`, then
 * ends as a give does. S5 N25: the person lacks a skill, someone works on it now ("Pause for ‹name› and give it to …"), the basket or the
 * person is another team's; a whole order asks step by step — the window stays, shows the next warnings and keeps the one reason. A hard
 * stop (an authorisation, a restricted order of another team) stays the refusal, in the floor's words.
 */

export type GiveFrom =
  | { readonly kind: 'basket'; readonly bundleId: string; readonly code: string }
  | { readonly kind: 'person'; readonly key: string }
  | { readonly kind: 'order'; readonly salesOrderId: string; readonly label: string }
  | { readonly kind: 'personOrder'; readonly key: string }

/** One give: to whom, and which basket or order. */
type Give = { readonly personKey: string } & ({ readonly kind: 'basket'; readonly bundleId: string; readonly code: string } | { readonly kind: 'order'; readonly salesOrderId: string })
/** The give the window holds, the warnings it asks now and what was passed before them. */
type GiveAnyway = { readonly give: Give; readonly warnings: readonly OverrideWarning[]; readonly passed: OverrideInput | null }

export function GiveWindow({ open, onClose, from, team: given, onChanged, naming }: { /** Naming somebody of Quality (./day/to-name.ts): the give names this step whole and takes no basket; what these people have now is not known, and nothing is said of it. */ readonly naming?: { readonly operationId?: string | undefined; readonly title: string; readonly question: string; /** The work order's number, while nothing is cut: there is no basket to speak of. */ readonly called?: string | undefined } | undefined; readonly open: boolean; readonly onClose: () => void; readonly from: GiveFrom | null; readonly team?: BasketTeam | null; readonly onChanged: () => void }) {
  const { api, me, sessionEnded, floorLocale: locale, online } = useFloor()
  const tb = useT(BASKET_NS)
  const tl = useT('floor-board')
  const th = useT(HAND_ACTS_NS)
  const feedback = useConfirmFeedback()
  const [team, setTeam] = useState<BasketTeam | null>(given ?? null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>(given ? 'ready' : 'loading')
  /** Read again: "Try again", or the network is back. */
  const [tries, setTries] = useState(0)
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [readAt, setReadAt] = useState(() => Date.now())
  // owr-s5-ov-c4-web (C45): the give held by a warning, while the window asks why.
  const [anyway, setAnyway] = useState<GiveAnyway | null>(null)
  const givenNow = useRef(given)
  // The same give after a lost answer keeps its key; a window opened again starts new acts.
  const keys = useRef(new ActKeys())
  givenNow.current = given

  useEffect(() => {
    if (!open) return
    keys.current = new ActKeys()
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
  }, [open, api, tries])
  const missed = useRef(false)
  missed.current = open && state === 'failed'
  useEffect(() => {
    if (online && missed.current) setTries((before) => before + 1)
  }, [online])

  if (!me || !from) return null
  const words = (n: number) => tb('give.person', { n })
  const rowOf = (bundleId: string) => team?.orders.flatMap((order) => order.baskets).find((row) => row.bundleId === bundleId) ?? null
  const people = team && (from.kind === 'basket' || from.kind === 'order') ? givePeopleOf(team, from.kind === 'basket' ? from.code : null, me.worker.id).map((row) => (naming ? { ...row, free: false, elsewhere: false } : row)) : null

  /** One give, or the held give again with its reason: online only; the window that asked closes before the give ends. */
  const send = async (give: Give, override?: OverrideInput) => {
    if (busy || !team) return
    const person = team.people.find((one) => one.key === give.personKey)
    if (!person) return setAnyway(null)
    if (!online) {
      setAnyway(null)
      feedback('error')
      return setSaid(tb('dock.needsNetwork'))
    }
    setBusy(true)
    setSaid(null)
    const basket = give.kind === 'basket' ? await sendHandOnce(api, keys.current, naming?.operationId ? giveStepRequest(give.personKey, naming.operationId, override) : giveBasketRequest(give.personKey, [give.bundleId], override)) : null
    const order = give.kind === 'order' ? await sendHandOnce(api, keys.current, giveOrderRequest(give.salesOrderId, give.personKey, override)) : null
    setBusy(false)
    const failed = basket && !basket.ok ? basket.problem : order && !order.ok ? order.problem : null
    if (failed) {
      if (failed.kind === 'signedOut') return void sessionEnded()
      // A warning the team leader may pass — the window asks why; what it asked before is not asked again.
      const warnings = newWarningsOf(giveWarningsOf(failed, tb) ?? [], override?.codes ?? [])
      if (warnings.length > 0) {
        feedback('warning')
        return setAnyway({ give, warnings, passed: override ?? null })
      }
      setAnyway(null)
      feedback('error')
      // owr-s5-24 step 9 (b): a refusal in the floor's own words (basket/refusal.ts), never the office's English
      return setSaid(problemWordsOf(failed, tb))
    }
    setAnyway(null)
    if (basket?.ok && give.kind === 'basket') afterGive(basket, person, team.people.indexOf(person), give.bundleId, give.code, override)
    if (order?.ok) afterOrder(order, person, team.people.indexOf(person))
  }

  /** The give went through: My record, the Undo bar (back to whom it came from), read again, close. */
  const afterGive = (answer: { readonly value: HandAssigned }, person: TeamPerson, index: number, bundleId: string, code: string, passed?: OverrideInput) => {
    if (!team) return
    feedback('success')
    // Back to the person the answer names; someone who worked on it without a give (paused for them now) gets it back too.
    const holder = naming ? null : holderOf(team, bundleId)
    const backTo = answer.value.backTo ?? (holder && holder.key !== person.key ? holder.key : null)
    const was = (backTo ? team.people.find((one) => one.key === backTo) : null) ?? null
    // The Undo asks the same again, but never pauses a person who started it since: that give stays, and says so.
    const codes = (passed?.codes ?? []).filter((one) => one !== TAKE_OVER_RUNNING)
    // owr-s5-f2 (FLOOR finish audit row 4; P fplus.js:229 "Given to · — → Petra Printer"): My record keeps the give, on this device only.
    if (naming?.called) addSent(sentEntryOf(FLOOR_GIVE_KIND, {}, answer.value.assignment.id, me.worker.id, new Date(), { givenTo: personLabel(person, index, words) }))
    else addSent(sentEntryOf(FLOOR_GIVE_KIND, { code }, answer.value.assignment.id, me.worker.id, new Date(), { code, givenTo: personLabel(person, index, words) }))
    undoStore.put(me.worker.id, {
      kind: 'give',
      code,
      from: was ? personLabel(was, team.people.indexOf(was), words) : null,
      to: personLabel(person, index, words),
      assignment: { id: answer.value.assignment.id, version: answer.value.assignment.version },
      bundleId,
      ...(naming?.operationId ? { wholeStep: true } : {}),
      ...(naming?.called ? { called: naming.called } : {}),
      backTo,
      ...(passed && codes.length > 0 ? { passed: { ...passed, codes } } : {}),
      pic: naming?.called ? null : { id: bundleId, label: null, picture: rowOf(bundleId)?.picture ?? null, at: Date.now() },
    })
    onChanged()
    onClose()
  }

  /** S5 N25: the whole order went through — one line in My record, ONE Undo for all its baskets. */
  const afterOrder = (answer: { readonly value: HandOrderGiven }, person: TeamPerson, index: number) => {
    feedback('success')
    const to = personLabel(person, index, words)
    addSent(sentEntryOf(FLOOR_GIVE_KIND, {}, answer.value.groupId, me.worker.id, new Date(), { givenTo: to }))
    const counts = orderGivenCounts(answer.value)
    undoStore.put(me.worker.id, { kind: 'give', code: null, from: null, to, group: { id: answer.value.groupId, count: counts.given }, backTo: null })
    onChanged()
    // S5 end check: a basket done at its step already was left out; the window stays open and says so (never dropped without a word).
    if (counts.leftOut > 0) return setSaid(tb('give.leftOut', { count: counts.leftOut }))
    onClose()
  }

  const onAction = (action: GiveAction) => {
    switch (action.type) {
      case 'retry':
        return setTries((before) => before + 1)
      case 'close':
        return onClose()
      case 'person':
        if (people?.find((one) => one.key === action.key)?.current) return onClose() // has it already
        return from.kind === 'basket' ? void send({ personKey: action.key, kind: 'basket', bundleId: from.bundleId, code: from.code }) : from.kind === 'order' ? void send({ personKey: action.key, kind: 'order', salesOrderId: from.salesOrderId }) : undefined
      case 'basket':
        return from.kind === 'person' ? void send({ personKey: from.key, kind: 'basket', bundleId: action.bundleId, code: rowOf(action.bundleId)?.code ?? '' }) : undefined
      case 'order':
        return from.kind === 'personOrder' ? void send({ personKey: from.key, kind: 'order', salesOrderId: action.salesOrderId }) : undefined
    }
  }

  const nameOf = (key: string): string => {
    const person = team?.people.find((one) => one.key === key)
    return person && team ? (person.name ? handShortName(person.name, team.people.map((one) => one.name)) : personLabel(person, team.people.indexOf(person), words)) : ''
  }
  const title = (): string => {
    if (naming) return naming.title
    switch (from.kind) {
      case 'basket':
        return tl('give.title', { code: basketNameOf(from.code) })
      case 'person':
        return tb('give.titlePerson', { name: nameOf(from.key) })
      case 'order':
        return th('order.title', { code: from.label })
      case 'personOrder':
        return th('order.titlePerson', { name: nameOf(from.key) })
    }
  }
  /** "Give it to Petra" · S5 N25: "Pause for Omar and give it to Petra" while someone works on it. */
  const anywayWords = (): string => {
    if (!anyway) return ''
    const name = nameOf(anyway.give.personKey)
    const codes = [...(anyway.passed?.codes ?? []), ...anyway.warnings.map((warning) => warning.code)]
    if (!codes.includes(TAKE_OVER_RUNNING)) return tb('anyway.act.give', { name })
    const holder = anyway.give.kind === 'basket' && team ? holderOf(team, anyway.give.bundleId) : null
    return holder ? th('said.pauseGive', { holder: nameOf(holder.key), name }) : tb('anyway.act.giveRunning', { name })
  }
  return (
    <>
      <GiveWindowView
        model={{
          open: open && anyway === null,
          title: title(),
          state,
          question: naming ? naming.question : from.kind === 'order' ? tb('give.whomOrder') : tb('give.whom'),
          people,
          baskets: team && from.kind === 'person' ? giveBasketsOf(team, from.key, locale) : null,
          orders: team && from.kind === 'personOrder' ? giveOrdersOf(team, from.key) : null,
          readAt,
          said,
          online,
          busy,
          noNames: team ? namesNoWorkers(team) : false,
        }}
        onAction={onAction}
      />
      {/* owr-s5-ov-c4-web (C45): the "Do it anyway" of a held give in Give to…'s place (Cancel: back to the list). */}
      <FloorDoItAnyway
        open={open && anyway !== null}
        onClose={() => setAnyway(null)}
        warnings={anyway?.warnings ?? []}
        act={{ words: anywayWords(), icon: <UserCheck />, busy, run: (override) => (anyway ? void send(anyway.give, widerOverride(anyway.passed, override.codes, override.reason)) : undefined) }}
      />
    </>
  )
}
