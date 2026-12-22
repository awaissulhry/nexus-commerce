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
  const known = useMemo(() => formOf(contact ?? { step, here: null, all: null }, order !== null), [contact, step, order])
  const [form, setForm] = useState<ContactForm>(known)
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<'reading' | 'ready' | 'saving' | 'failed'>('ready')
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => setForm(known), [known])

  // Opened: how it stands now (its scope and its end), where the page did not read them.
  const read = useRef(api)
  read.current = api
  useEffect(() => {
    if (!open || contact) return
    const control = new AbortController()
    setState('reading')
    read.current
      .here(order ?? { partyId: party.id }, control.signal)
      .then((answer) => {
        setForm(formOf(answer.designers.find((one) => one.user.id === designer.id) ?? null, order !== null))
        setState('ready')
      })
      .catch(() => {
        if (!control.signal.aborted) setState('failed')
      })
    return () => control.abort()
  }, [open, contact, order, party.id, designer.id])

  const told = () => {
    if (order) wallChanged(order)
    onChanged?.()
  }
  const pick = (next: Partial<ContactForm>) => {
    const step = changed(form, next)
    const before = form
    setForm(step.form)
    setProblem(null)
    if (!step.send) return
    const { form: now } = step
    setState('saving')
    api
      .set({ userId: designer.id, partyId: party.id, order: now.scope === 'order' ? order : null, step: now.step, until: now.step === 'NONE' ? 'NO_END' : now.until, untilDay: now.step !== 'NONE' && now.until === 'DAY' ? now.day : null })
      .then((answer) => {
        setState('ready')
        setOpen(false)
        told()
        const { actId } = answer
        if (actId === null) return
        doneWithUndo({
          message: t(saidKey(now), { name: firstNameOf(designer.name), customer: party.name, day: now.day ? formatDate(`${now.day}T12:00:00Z`, { locale }) : '' }),
          undo: async (key) => {
            await api.undo(actId, key)
          },
          onAnswer: told,
        })
      })
      .catch((error: unknown) => {
        setForm(before)
        setState('ready')
        const words = isApiError(error) ? error.issues.find((issue) => issue.words)?.words : undefined
        setProblem(words ? words[locale === 'it' ? 'it' : 'en'] : t('menu.failed'))
      })
  }

  return <ContactMenuView model={{ designer: designer.name, customer: party.name, form, onOrder: order !== null, open, state, problem, mayChange, today: todayIn() }} onOpen={setOpen} onChange={pick} />
}
