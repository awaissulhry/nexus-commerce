'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { handPersonOf, takeBackOf, takeBackRows, type HandAct, type HandBasket } from '../../../lib/team-hand/model'
import { HAND_ACTS_NS } from '../../../lib/team-hand/words'
import { WithMessages } from '../../../record-panels/i18n'
import { historyHref } from '../history/model'
import { readHands, type OfficeHands } from './api'
import { giveMoreOf, HAND_NS, handCanOf, handChipsOf } from './model'
import { useHandActs } from './use-hand-acts'
import { PersonWindow } from './view/PersonWindow'
import { PickWindow, type PickModel } from './view/PickWindow'

/**
 * S5 N25 (picture office-person) — the person window of Production › Teams: a member pressed → GET /production/baskets/hands?teamId=, the
 * person's baskets and the hand acts (./use-hand-acts.tsx). One window at a time: "Give to another…", "A basket…" and "A whole order…"
 * stand in its place and Back brings it back. An act that went closes it: the page's toast says it, with the act's Undo.
 */
export interface HandPersonProps {
  /** The member pressed: the person of People (an employee), their name and team. */
  readonly member: { readonly employeeId: string; readonly name: string }
  readonly team: { readonly id: string; readonly name: string }
  /** `/w/<company>`. */
  readonly prefix: string
  /** The page's "Lend…" for this person; null: not theirs to lend. */
  readonly onLend: (() => void) | null
  readonly onClose: () => void
  /** A give, a take back, a start or a done went through: the page reads its teams again. */
  readonly onChanged: () => void
}

export function HandPerson(props: HandPersonProps) {
  return (
    <WithMessages namespaces={[HAND_NS, HAND_ACTS_NS]}>
      <Container {...props} />
    </WithMessages>
  )
}

type Step = { readonly kind: 'person' } | { readonly kind: 'another'; readonly basket: HandBasket } | { readonly kind: 'basket' | 'order' }

function Container({ member, team, prefix, onLend, onClose, onChanged }: HandPersonProps) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const can = handCanOf(session.permissions)
  const [read, setRead] = useState<{ readonly value: OfficeHands | null; readonly state: 'loading' | 'ready' | 'failed' }>({ value: null, state: 'loading' })
  const [step, setStep] = useState<Step>({ kind: 'person' })
  // undefined: the first basket stands open, its acts one press away.
  const [open, setOpen] = useState<string | null | undefined>(undefined)
  const readId = useRef(0)
  // The face pressed: after "Back" from a pick the window's own opener is gone, so the keyboard would start at the top of the page.
  const [opener] = useState(() => document.activeElement)
  useEffect(
    () => () => {
      setTimeout(() => {
        if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) opener.focus()
      }, 0)
    },
    [opener],
  )

  const load = useCallback(() => {
    const id = ++readId.current
    setRead((now) => ({ value: now.value, state: now.value ? 'ready' : 'loading' }))
    readHands(api, { teamId: team.id })
      .then((value) => id === readId.current && setRead({ value, state: 'ready' }))
      .catch(() => id === readId.current && setRead((now) => ({ value: now.value, state: now.value ? 'ready' : 'failed' })))
  }, [api, team.id])
  useEffect(() => load(), [load])

  const hand = useHandActs({
    can,
    onChanged: () => {
      setStep({ kind: 'person' })
      load()
      onChanged()
    },
    onDone: onClose,
  })

  const hands = read.value
  const key = hands?.people.find((person) => person.employeeId === member.employeeId)?.key ?? null
  const person = hands && key ? handPersonOf(hands, key, null) : null
  const who = person ? { key: person.key, label: person.label } : null
  const none = hands && !person ? (hands.named ? ('noAccount' as const) : ('noNames' as const)) : null

  const goTo = (next: Step) => {
    hand.clear()
    setStep(next)
  }
  const act = (what: HandAct, basket: HandBasket) => {
    if (!person || !who) return
    if (what === 'takeBack') return hand.takeBack(who, takeBackOf(person.baskets, basket))
    if (what === 'give') return goTo({ kind: 'another', basket })
    hand.openFor(what, who, basket)
  }

  const pick = (): PickModel | null => {
    if (!hands || !person || step.kind === 'person') return null
    const state = { busy: hand.busy, problem: hand.problem }
    if (step.kind === 'another') return { ...state, kind: 'person', code: step.basket.code, people: handChipsOf(hands.people, step.basket.code) }
    return { ...state, kind: step.kind, name: person.label, orders: giveMoreOf(hands, person.key) }
  }
  const picking = pick()

  return (
    <>
      <PersonWindow
        model={{
          open: picking === null,
          name: member.name,
          team: team.name,
          state: read.state,
          none,
          person,
          basket: open === undefined ? (person?.baskets[0]?.bundleId ?? null) : open,
          can,
          busy: hand.busy,
          problem: hand.problem,
          historyHref: key ? historyHref(prefix, { field: 'person', id: key }) : null,
          lend: onLend !== null,
        }}
        actions={{
          onClose: () => (hand.busy ? undefined : onClose()),
          onRetry: load,
          onBasket: (bundleId) => setOpen((now) => ((now === undefined ? person?.baskets[0]?.bundleId : now) === bundleId ? null : bundleId)),
          onAct: act,
          onTakeBackAll: () => (person && who ? hand.takeBack(who, takeBackRows(person.baskets)) : undefined),
          onGiveBasket: () => goTo({ kind: 'basket' }),
          onGiveOrder: () => goTo({ kind: 'order' }),
          onLend: () => onLend?.(),
        }}
      />
      {picking ? (
        <PickWindow
          open
          model={picking}
          actions={{
            onClose: () => (hand.busy ? undefined : goTo({ kind: 'person' })),
            onPerson: (other) => (step.kind === 'another' ? hand.give(other, step.basket) : undefined),
            onBasket: (basket) => (who ? hand.give(who, basket) : undefined),
            onOrder: (order) => (who ? hand.giveOrder(who, order) : undefined),
          }}
        />
      ) : null}
      {hand.windows}
    </>
  )
}
