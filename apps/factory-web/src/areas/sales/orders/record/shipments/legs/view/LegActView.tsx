'use client'

import type { ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { Truck, Warehouse } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { RadioCard } from '@nexus/ui/primitives'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { useT } from '../../../../../../../lib/i18n/provider'
import { PartReading } from '../../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../../lib/window-shell/view/WindowShell'
import type { Leg } from '../api'
import { sendOnActKey, sendOnLines, type LegAct, type OwnRefusal } from '../model'
import '../legs.css'

/**
 * owb-ss3 (design plan § 7; ship.js `arrive`, `sendOn`; settles L2, L5) — the ONE window of the warehouse leg, drawn with the ONE window
 * frame (lib/window-shell): **It arrived at the warehouse** (one line + Confirm) or **Send on to the customer** (carrier and tracking,
 * both optional; the yellow line "No label from the customer yet" while the customer sent none; after a 409 the yellow line of the
 * payment that is due, in words and with no amount, and the act says "Send it anyway"). With several shipments that fit, the person picks
 * one first. The order's Shipments tab, the Warehouse shipment record and Our warehouses all open it. Draws its model; fetches nothing.
 *
 * owr-s3-5 (R6 B2, B3): drawn only when the one press cannot act at once — several shipments fit, none fits, or the act came back refused
 * or warned. Send on has no carrier and no tracking field (the design asks none); the payment that is due is a yellow line before the
 * press when the legs read says so; no sale DDT yet → its own words and the link to the shipment's Documents in Warehouse.
 */

export interface LegChoice {
  readonly shipmentId: string
  readonly number: string | null
  readonly pieces: number | null
  readonly place: string
}

export interface LegActViewModel {
  readonly open: boolean
  readonly act: LegAct
  readonly state: 'reading' | 'failed' | 'none' | 'ready'
  /** Why it could not be read (a `shipments` word). */
  readonly readProblem: string | null
  readonly choices: readonly LegChoice[]
  readonly picked: string | null
  readonly leg: Leg | null
  /** The picked shipment's home in Warehouse (DDT, pack, labels stay there). */
  readonly href: string | null
  /** owr-s3-5: the picked shipment's Documents tab in Warehouse (where the sale DDT is issued: one path). */
  readonly ddtHref: string | null
  readonly warnings: readonly OrderWarningKind[] | null
  readonly busy: boolean
  /** A refused act, in the Warehouse's words (`shipments`: problem.write.*), with the API's sentence. */
  readonly writeProblem: { readonly key: string; readonly detail: string | null } | null
  /** owr-s3-5: a refusal the window has its own words for (no sale DDT yet). */
  readonly refused: { readonly code: OwnRefusal } | null
  /** The customs papers of the way to the customer (the container's part), when it crosses a border. */
  readonly papers?: ReactNode
  /** The papers of the law that are missing, each with who makes it: the act was refused for them. */
  readonly law?: ReactNode
}

export interface LegActViewActions {
  readonly onClose: () => void
  readonly onPick?: (shipmentId: string) => void
  readonly onAct?: () => void
  readonly onRetry?: () => void
}

/** The design index draws the window without a host: Cancel / Close then does nothing. */
const NO_ACTIONS: LegActViewActions = Object.freeze({ onClose: () => undefined })

export function LegActView({ model, actions = NO_ACTIONS }: { model: LegActViewModel; actions?: LegActViewActions }): ReactElement {
  const t = useT('ship-ways')
  const s = useT('shipments')
  const arrived = model.act === 'ARRIVED'
  const choice = model.choices.find((entry) => entry.shipmentId === model.picked) ?? null
  const ready = model.state === 'ready' && model.leg !== null
  const held = !ready ? t('leg.held.nothing') : model.busy ? t('leg.held.busy') : null
  const title = arrived ? t('leg.arrived.title') : t('leg.sendOn.title')
  const subtitle = choice ? [choice.number, choice.place].filter(Boolean).join(' · ') : undefined
  const act = model.state === 'ready' ? { words: arrived ? t('leg.arrived.act') : t(sendOnActKey(model.leg, model.warnings)), onAct: () => actions.onAct?.(), held, busy: model.busy } : null
  return (
    // owb-ss-lm1e: the head's tinted tile is the window frame's own (WindowShell icon/tone, #2132): warehouse slate · truck blue.
    <WindowShell open={model.open} onClose={actions.onClose} icon={arrived ? Warehouse : Truck} tone={arrived ? 'slate' : 'blue'} title={title} subtitle={subtitle} act={act} size="md">
      <div className="fw-leg">
        {model.state === 'reading' ? <PartReading rows={2} /> : null}
        {model.state === 'failed' ? <Banner tone="danger" title={t('leg.readFailed')}>{model.readProblem ? s(model.readProblem) : null}</Banner> : null}
        {model.state === 'none' ? <p className="fw-leg-line">{arrived ? t('leg.none.arrived') : t('leg.none.sendOn')}</p> : null}
        {model.state === 'ready' && model.choices.length > 1 ? (
          <fieldset className="fw-leg-pick">
            <legend className="fw-leg-legend">{t('leg.pick')}</legend>
            {model.choices.map((entry) => (
              <RadioCard
                key={entry.shipmentId}
                variant="row"
                name="fw-leg-pick"
                checked={entry.shipmentId === model.picked}
                selected={entry.shipmentId === model.picked}
                onChange={() => actions.onPick?.(entry.shipmentId)}
                title={entry.number ?? t('leg.aShipment')}
                description={[entry.place, entry.pieces !== null ? t('leg.pieces', { count: entry.pieces }) : null].filter(Boolean).join(' · ')}
              />
            ))}
          </fieldset>
        ) : null}
        {ready && model.leg && arrived ? <p className="fw-leg-line">{t('leg.arrived.line', { place: model.leg.warehouse.name })}</p> : null}
        {ready && model.leg && !arrived ? (
          <>
            <p className="fw-leg-line">{t('leg.sendOn.line', { place: model.leg.warehouse.name })}</p>
            {model.papers}
            {sendOnLines(model.leg, model.warnings).map((line) => (
              <Banner key={line.key} tone="warning" title={t(line.key, line.params)}>
                {line.key === 'leg.noLabel' ? t('leg.noLabelWhy') : t('leg.warningWhy')}
              </Banner>
            ))}
            <p className="fw-leg-hint">{t('leg.sendOn.ddt')}</p>
          </>
        ) : null}
        {model.law ? (
          <>
            <Banner tone="danger" title={t('leg.lawMissing')} />
            {model.law}
          </>
        ) : null}
        {model.refused ? (
          <Banner tone="danger" title={t(`leg.refused.${model.refused.code}.title`)}>
            {t(`leg.refused.${model.refused.code}.body`)}{' '}
            {model.ddtHref ? (
              <Link className="fw-leg-link" href={model.ddtHref}>
                {t(`leg.refused.${model.refused.code}.link`)}
              </Link>
            ) : null}
          </Banner>
        ) : null}
        {model.writeProblem ? (
          <Banner tone="danger" title={s(model.writeProblem.key)}>
            {model.writeProblem.detail}
          </Banner>
        ) : null}
        {model.href ? (
          <p className="fw-leg-hint">
            <Link className="fw-leg-link" href={model.href}>
              {t('leg.openInWarehouse', { number: choice?.number ?? '' })}
            </Link>
          </p>
        ) : null}
      </div>
    </WindowShell>
  )
}
