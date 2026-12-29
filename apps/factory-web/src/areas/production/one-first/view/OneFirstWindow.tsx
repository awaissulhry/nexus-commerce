'use client'

import { Printer, Sparkles } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { FilterChip, RadioCard, Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { OldPiece } from '@nexus/factory-domain/production/one-first/rules'
import type { OneFirst } from '../api'
import { OLD_PIECE } from '@nexus/factory-domain/production/one-first/rules'
import { offeredLines, offerOf, ONE_FIRST_NS, othersToo, restOf, type Pick } from '../model'
import { sized } from '../../../../lib/size'
import '../one-first.css'

export interface OneFirstModel {
  /** null: it is being read. */
  readonly offer: OneFirst | null
  readonly pick: Pick | null
  readonly busy: boolean
  /** What stops it, one sentence each. */
  readonly stops: readonly string[]
  readonly refusal: string | null
  /** The piece another one is made in place of; null: it is the first of its product. */
  readonly another: string | null
  /** What becomes of the piece that is there. */
  readonly old: OldPiece | null
}
export interface OneFirstActions {
  readonly onPick: (pick: Pick) => void
  readonly onOld: (old: OldPiece) => void
  readonly onMake: () => void
  readonly onClose: () => void
}

/** "Make one first": which piece (one is picked already), then one press makes it and prints its papers. The rest waits for the customer's yes. */
export function OneFirstWindow({ model, actions }: { readonly model: OneFirstModel; readonly actions: OneFirstActions }) {
  const t = useT(ONE_FIRST_NS)
  const { offer, pick, old } = model
  const open = offer ? offerOf(offer, model.another) : null
  const counts = open?.piece?.another.counts ?? null
  const lines = open ? offeredLines(open, old) : []
  const line = lines.find((one) => one.salesOrderLineId === pick?.salesOrderLineId) ?? null
  const held = model.refusal ?? (offer === null ? t('reading') : pick === null ? t('pickOne') : null)
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      icon={Sparkles}
      tone="violet"
      width={520}
      title={t(model.another ? 'another.title' : 'title')}
      subtitle={offer ? t('line', { order: offer.order.number }) : undefined}
      closeHeld={model.busy ? t('busy') : null}
      act={{ words: t('make'), onAct: actions.onMake, busy: model.busy, held, icon: <Printer size={14} /> }}
    >
      {model.refusal ? <Banner tone="warning" title={model.refusal} /> : null}
      {model.stops.length > 0 ? (
        <Banner tone="danger" title={t('stopped')}>
          {model.stops.map((stop) => (
            <p key={stop}>{stop}</p>
          ))}
        </Banner>
      ) : null}
      {offer === null ? (
        <Skeleton height={120} />
      ) : (
        <>
          {lines.length > 1 ? (
            <Field label={t('which')}>
              <div className="fw-of-lines" role="radiogroup" aria-label={t('which')}>
                {lines.map((one) => (
                  <RadioCard key={one.salesOrderLineId} name="fw-one-first" variant="row" checked={one.salesOrderLineId === pick?.salesOrderLineId} selected={one.salesOrderLineId === pick?.salesOrderLineId} title={one.label} description={t('pieces', { count: one.sizes.reduce((sum, size) => sum + size.open, 0) })} onChange={() => actions.onPick({ salesOrderLineId: one.salesOrderLineId, size: one.sizes[Math.floor((one.sizes.length - 1) / 2)]?.size ?? '' })} />
                ))}
              </div>
            </Field>
          ) : null}
          {line && line.sizes.length > 1 ? (
            <Field label={t('size')}>
              <span className="fw-of-sizes" role="group" aria-label={t('size')}>
                {line.sizes.map((size) => (
                  <FilterChip key={size.size} pressed={pick?.size === size.size} onClick={() => actions.onPick({ salesOrderLineId: line.salesOrderLineId, size: size.size })}>
                    {sized(size.size)}
                  </FilterChip>
                ))}
              </span>
            </Field>
          ) : null}
          {old && counts ? <p>{t(`another.counts.${counts}`)}</p> : null}
          {old && !counts ? (
            <Field label={t('another.old')}>
              <div className="fw-of-lines" role="radiogroup" aria-label={t('another.old')}>
                {OLD_PIECE.map((one) => (
                  <RadioCard key={one} name="fw-of-old" variant="row" checked={old === one} selected={old === one} title={t(`another.${one}`)} description={t(`another.line.${one}`)} onChange={() => actions.onOld(one)} />
                ))}
              </div>
            </Field>
          ) : null}
          {model.refusal ? null : <p>{[t('then', { count: restOf(line, old) }), offer && !model.another && othersToo(offer, line) ? t('others') : null, old ? t('another.noUndo') : null].filter(Boolean).join(' ')}</p>}
        </>
      )}
    </WindowShell>
  )
}
