'use client'

import { ShieldCheck } from 'lucide-react'
import type { ProtectionGroup } from '@nexus/factory-domain/product/styles/protects-by-name'
import { Banner } from '@nexus/ui/components'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { SAY_PROTECTION_NS } from '../model'
import './protection.css'

export interface AskedProduct {
  readonly id: string
  readonly code: string
  readonly name: string
  /** Ordered or made before anybody was asked. */
  readonly began: boolean
  /** Somebody said "no" before, and kept no reason. */
  readonly saidNo?: boolean
  /** What it is asked with. For what was ordered before and for what usually protects a "no" is a declaration: its right, and a reason. */
  readonly group: ProtectionGroup
}
export interface ManyProtectionModel {
  readonly products: readonly AskedProduct[]
  readonly ticked: ReadonlySet<string>
  readonly busy: boolean
  readonly problem: string | null
}
export interface ManyProtectionActions {
  readonly onTick?: (id: string, on: boolean) => void
  readonly onTickAll?: () => void
  readonly onSay?: (protects: boolean) => void
  readonly onClose?: () => void
}

/** One answer for many products: every name is there before the press, and the one with another answer loses its tick. View only. */
export function ManyProtection({ model, actions }: { readonly model: ManyProtectionModel; readonly actions?: ManyProtectionActions }) {
  const t = useT(SAY_PROTECTION_NS)
  const { products, ticked, busy, problem } = model
  const all = (group: ProtectionGroup) => products.every((product) => product.group === group)
  const [named, unsure] = [all('PROTECTS'), all('UNSURE')]
  const count = products.filter((product) => ticked.has(product.id)).length
  const declared = products.filter((product) => (product.began || product.saidNo === true || product.group !== 'HARMLESS') && ticked.has(product.id)).length
  const held = busy ? t('busy') : count === 0 ? t('many.tickFirst') : null
  return (
    <Modal
      open
      onClose={() => actions?.onClose?.()}
      closeHeld={busy ? t('busy') : null}
      title={t('many.title', { count: products.length })}
      size="md"
      footer={
        <>
          <Button heldReason={held} onClick={() => actions?.onSay?.(false)}>
            {t('many.no', { count: Math.max(count, 1) })}
          </Button>
          <Button heldReason={held} onClick={() => actions?.onSay?.(true)}>
            <ShieldCheck size={15} aria-hidden /> {t('many.yes', { count: Math.max(count, 1) })}
          </Button>
        </>
      }
    >
      <div className="fw-prot-many">
        {products.length > 1 ? <p>{t(unsure ? 'many.leadUnsure' : named ? 'many.leadNamed' : 'many.lead')}</p> : null}
        <p className="fw-prot-why">{t(unsure ? 'hintUnsure' : named ? 'hintNamed' : 'hint')}</p>
        {/* What nobody can tell from its name gets no quick answer for all. */}
        {count < products.length && products.some((product) => product.group === 'PROTECTS') && !products.some((product) => product.group === 'UNSURE') ? (
          <div>
            <Button size="sm" disabled={busy} onClick={() => actions?.onTickAll?.()}>
              {t('many.tickAll')}
            </Button>
          </div>
        ) : null}
        <ul className="fw-prot-list" aria-label={t('many.title', { count: products.length })}>
          {products.map((product) => (
            <li key={product.id}>
              <Checkbox checked={ticked.has(product.id)} disabled={busy} onChange={(event) => actions?.onTick?.(product.id, event.target.checked)} label={`${product.name} · ${product.code}${product.group === 'UNSURE' && !unsure ? ` (${t('many.unknown')})` : ''}${product.began ? ` (${t('many.began')})` : ''}${product.saidNo ? ` (${t('many.saidNo')})` : ''}`} />
            </li>
          ))}
        </ul>
        {declared > 0 ? <Banner tone="info" title={count === 1 ? t('many.declareIt') : t('many.declare', { count: declared })} /> : null}
        {problem ? <Banner tone="danger" title={problem} /> : null}
      </div>
    </Modal>
  )
}
