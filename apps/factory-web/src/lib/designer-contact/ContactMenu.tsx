'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ContactStep } from '@nexus/factory-domain/threads/designer/contact'
import { WithMessages } from '../../record-panels/i18n'
import { isApiError } from '../api/errors'
import { formatDate } from '../i18n/format'
import { useLocale, useT } from '../i18n/provider'
import { todayIn } from '../order-draft/model'
import { useUndo } from '../undo/use-undo'
import type { DesignerContactApi, OrderRef } from './api'
import { wallChanged } from './bus'
import { changed, DESIGNER_CONTACT_NS, firstNameOf, formOf, saidKey, type ContactForm } from './model'
import type { DesignerContact } from './schemas'
import { ContactMenuView } from './view/ContactMenuView'
import { ContactChip } from './view/ContactMenuView'

/**
 * The menu "<designer> and <customer>" with its reads and its picks: the order page's people, the chat's people, the customer's page and the list
 * of every open contact draw this ONE. A pick goes at once; the message under it takes it back (the server's own undo of that press).
 */

export interface ContactMenuProps {
  readonly api: DesignerContactApi
  readonly designer: { readonly id: string; readonly name: string }
  readonly party: { readonly id: string; readonly name: string }
  /** Null: for all orders of the customer. */
  readonly order: OrderRef | null
  /** How it stands, where the page knows it. */
  readonly step: ContactStep
  /** What stands behind the step, where the page read it; absent: the menu reads it as it opens. */
  readonly contact?: Pick<DesignerContact, 'step' | 'here' | 'all'> | null
  readonly mayChange: boolean
  readonly onChanged?: () => void
}

const WORDS: readonly string[] = [DESIGNER_CONTACT_NS]

export function ContactMenu(props: ContactMenuProps) {
  return (
    <WithMessages namespaces={WORDS}>
      <Menu key={`${props.designer.id}:${props.party.id}:${props.order?.id ?? 'all'}`} {...props} />
    </WithMessages>
  )
}

/** The step alone, with its words (a reader who may not change it). */
export function ContactStepChip({ step }: { readonly step: ContactStep }) {
  return (
    <WithMessages namespaces={WORDS}>
      <ContactChip step={step} />
    </WithMessages>
  )
}

function Menu({ api, designer, party, order, step, contact, mayChange, onChanged }: ContactMenuProps) {
  const t = useT(DESIGNER_CONTACT_NS)
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const orderType = order?.type ?? null
  const orderId = order?.id ?? null
  const known = useMemo(() => formOf(contact ?? { step, here: null, all: null }, orderId !== null), [contact, step, orderId])
  const [form, setForm] = useState<ContactForm>(known)
  const [approved, setApproved] = useState(false)
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<'reading' | 'ready' | 'saving' | 'failed'>('ready')
  const [problem, setProblem] = useState<string | null>(null)
  // How it stands on the server, as last heard: what the closed menu shows (a day begun and not picked is dropped with the menu).
  const stands = useRef<ContactForm>(known)
  const isOpen = useRef(false)
  isOpen.current = open
  useEffect(() => {
    if (isOpen.current) return // the open menu knows more than the page: it read, or its pick was answered
    stands.current = known
    setForm(known)
  }, [known])
  const onOpen = (next: boolean) => {
    setOpen(next)
    setProblem(null)
    if (!next) setForm(stands.current)
  }

  // Opened: how it stands now (its scope, its end, and whether the design is approved already).
  const read = useRef(api)
  read.current = api
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (!open) return
    const control = new AbortController()
    setState('reading')
    read.current
      .here(orderType && orderId ? { type: orderType, id: orderId } : { partyId: party.id }, control.signal)
      .then((answer) => {
        setApproved(answer.designApproved)
        stands.current = formOf(answer.designers.find((one) => one.user.id === designer.id) ?? null, orderId !== null, { approved: answer.designApproved, today: todayIn() })
        setForm(stands.current)
        setState('ready')
      })
      .catch(() => {
        if (!control.signal.aborted) setState('failed')
      })
    return () => control.abort()
  }, [open, turn, orderType, orderId, party.id, designer.id])

  const told = () => {
    if (order) wallChanged(order)
    onChanged?.()
  }
  const pick = (next: Partial<ContactForm>) => {
    const step = changed(form, next, approved)
    const before = form
    setForm(step.form)
    setProblem(null)
    if (!step.send) return
    const { form: now } = step
    // "For" moved an open contact: the one it was ends with this press (an order's and all orders' would both stand).
    const was = stands.current
    const moves = was.step !== 'NONE' && was.scope !== now.scope && order !== null
    setState('saving')
    api
      .set({ userId: designer.id, partyId: party.id, order: now.scope === 'order' ? order : null, step: now.step, until: now.step === 'NONE' ? 'NO_END' : now.until, untilDay: now.step !== 'NONE' && now.until === 'DAY' ? now.day : null, ...(moves && order ? { replaces: was.scope === 'all' ? ('ALL' as const) : order } : {}) })
      .then((answer) => {
        // The menu stays open: "For" and "Until" can still be changed, each at once.
        stands.current = now
        setState('ready')
        told()
        const { actId } = answer
        if (actId === null) return
        doneWithUndo({
          message: t(saidKey(now), { name: firstNameOf(designer.name), customer: party.name, day: now.day ? formatDate(`${now.day}T12:00:00Z`, { locale }) : '' }),
          undo: async (key) => {
            await api.undo(actId, key)
          },
          onAnswer: () => {
            told()
            setTurn((count) => count + 1) // an open menu reads how it stands again
          },
        })
      })
      .catch((error: unknown) => {
        setForm(before)
        setState('ready')
        const words = isApiError(error) ? error.issues.find((issue) => issue.words)?.words : undefined
        setProblem(words ? words[locale === 'it' ? 'it' : 'en'] : t('menu.failed'))
      })
  }

  return <ContactMenuView model={{ designer: designer.name, customer: party.name, form, onOrder: order !== null, open, state, problem, mayChange, approved, today: todayIn() }} onOpen={onOpen} onChange={pick} />
}
