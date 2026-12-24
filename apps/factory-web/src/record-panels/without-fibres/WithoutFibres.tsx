'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { Printer } from 'lucide-react'
import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { FIBRE_REASONS } from '@nexus/factory-domain/quality/release/basket'
import { Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../lib/api/client'
import { useLocale, useT } from '../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../lib/session/context'
import { companyPrefix } from '../../lib/session/session'
import { WithMessages } from '../i18n'
import { sayWithoutFibres, type FibresWhy } from './api'
import './without-fibres.css'

export const WITHOUT_FIBRES_NS = 'without-fibres'

/**
 * "The label names no fibres for: lining. The law asks for them on textile parts": the place where they are filled in, and "Print without them"
 * with a reason, for who may print labels. One reason is for every garment of the work order; then the page goes on (`onSaid`: it reads again).
 */
export function WithoutFibres(props: { readonly workOrderIds: readonly string[]; /** Their numbers, where the page shows more than one work order. */ readonly orders?: readonly string[]; readonly why: FibresWhy | null | undefined; readonly onSaid: () => void }) {
  return (
    <WithMessages namespaces={[WITHOUT_FIBRES_NS]}>
      <Act {...props} />
    </WithMessages>
  )
}

function Act({ workOrderIds, orders, why, onSaid }: { readonly workOrderIds: readonly string[]; /** Their numbers, where the page shows more than one work order. */ readonly orders?: readonly string[]; readonly why: FibresWhy | null | undefined; readonly onSaid: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const keys = useRef(new Map<string, string>())
  const say = async (reason: string) => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      for (const id of workOrderIds) {
        const name = `${id}|${reason}`
        const key = keys.current.get(name) ?? newIdempotencyKey()
        keys.current.set(name, key)
        await sayWithoutFibres(api, id, reason, key)
      }
      setOpen(false)
      onSaid()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const may = session.permissions
  return <WithoutFibresView why={why} orders={orders} open={open} busy={busy} failed={failed} prefix={companyPrefix(session.company?.code ?? '')} may={{ fill: may.includes('product.materials.manage'), print: workOrderIds.length > 0 && may.includes('print.labels') }} onOpen={setOpen} onSay={(reason) => void say(reason)} />
}

export interface WithoutFibresModel {
  readonly why: FibresWhy | null | undefined
  readonly orders?: readonly string[] | undefined
  readonly open: boolean
  readonly busy: boolean
  readonly failed: boolean
  readonly prefix: string
  readonly may: { readonly fill: boolean; readonly print: boolean }
}

/** The words and the two ways. View only. */
export function WithoutFibresView({ why, orders = [], open, busy, failed, prefix, may, onOpen, onSay }: WithoutFibresModel & { readonly onOpen: (open: boolean) => void; readonly onSay: (reason: string) => void }) {
  const t = useT(WITHOUT_FIBRES_NS)
  const locale = useLocale()
  const [own, setOwn] = useState('')
  const list = (names: readonly string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
  const materials = why?.materials ?? []
  const nameOf = (one: (typeof materials)[number]) => one.name || one.code
  // What a material's own page can put right; a substitute is put right by nobody there.
  const material = materials.find((one) => one.lacks !== 'SUBSTITUTE')
  const held = busy ? t('busy') : null
  const short = own.trim().length < OVERRIDE_REASON.min ? t('short') : null
  return (
    <span className="fw-nf">
      <span>{t('names', { parts: list((why?.parts ?? []).map((part) => t(`part.${part}`))) })}{materials.map((one) => (one.lacks === 'FIBRES' ? '' : ` ${t(one.lacks === 'WEIGHT' ? 'weight' : 'substitute', { material: nameOf(one), by: one.by ?? '' })}`)).join('')}</span>
      <span className="fw-nf-acts">
        {may.fill && material ? (
          <Button size="sm" asChild>
            <Link href={`${prefix}/products/materials/${encodeURIComponent(material.id)}?tab=properties`}>{t(material.lacks === 'WEIGHT' ? 'fillWeight' : 'fill', { material: nameOf(material) })}</Link>
          </Button>
        ) : null}
        {may.print ? (
          <Button size="sm" variant="ghost" aria-expanded={open} heldReason={held} onClick={() => onOpen(!open)}>
            <Printer size={14} aria-hidden /> {t('without')}
          </Button>
        ) : null}
      </span>
      {!may.print && !(may.fill && material) ? <span>{t('who')}</span> : null}
      {open && may.print ? (
        <span className="fw-nf" role="group" aria-label={t('why')}>
          <b>{t('why')}</b>
          <span>{orders.length > 0 ? t('forThese', { orders: list(orders) }) : t('forAll')}</span>
          <span className="fw-nf-acts">
            {FIBRE_REASONS.map(({ code, words }) => (
              <Button key={code} size="sm" heldReason={held} onClick={() => onSay(words.en)}>
                {words[locale === 'it' ? 'it' : 'en']}
              </Button>
            ))}
          </span>
          <Field label={t('own')}>
            <Input value={own} maxLength={OVERRIDE_REASON.max} onChange={(event) => setOwn(event.target.value)} />
          </Field>
          <span className="fw-nf-acts">
            <Button size="sm" variant="primary" heldReason={held ?? short} onClick={() => onSay(own.trim())}>
              {t('save')}
            </Button>
          </span>
        </span>
      ) : null}
      {failed ? <span role="alert">{t('failed')}</span> : null}
    </span>
  )
}
