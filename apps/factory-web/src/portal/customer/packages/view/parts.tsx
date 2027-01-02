import { ArrowLeftRight, Check, CheckCheck, Clock, Mail, Package, RotateCcw, Shirt, Truck, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { PackageStage } from '@nexus/factory-domain/shipping-packages/rules'
import { Button, Pill, Skeleton } from '@nexus/ui/primitives'
import { Card, EmptyState } from '@nexus/ui/components'
import { StoreImage } from '../../../../lib/store-address/StoreImage'
import type { Piece, Share } from '../api'
import { lookOf, pictureSet, pieceName, STAGE_TONE, type Translate } from '../model'
import { FootWaits } from '../../../shell/FootWaits'

/** The small parts every tab of Packages shares: the picture of a piece, the chip and the bar of a state, reading and failed. */

export function PiecePicture({ piece, count }: { readonly piece: Pick<Piece, 'name' | 'picture'>; readonly count?: number | undefined }) {
  return (
    <span className="fw-ppk-pic">
      {/* The picture says what the words beside it say already. */}
      {piece.picture ? <StoreImage src={piece.picture.url} alt="" loading="lazy" fallback={<Shirt size={20} aria-hidden />} /> : <Shirt size={20} aria-hidden />}
      {count !== undefined && count > 1 ? <span className="fw-ppk-pic-count">{count}</span> : null}
    </span>
  )
}

export function Pictures({ shares }: { readonly shares: readonly Share[] }) {
  const { shown, more } = pictureSet(shares)
  return (
    <span className="fw-ppk-pics" aria-hidden="true">
      {shown.map((share) => (
        <PiecePicture key={lookOf(share.piece)} piece={share.piece} count={share.quantity} />
      ))}
      {more > 0 ? <span className="fw-ppk-pics-more">+{more}</span> : null}
    </span>
  )
}

const ICONS: Readonly<Record<PackageStage, ReactNode>> = {
  ASKED: <Mail size={14} aria-hidden />,
  CHANGED: <ArrowLeftRight size={14} aria-hidden />,
  CONFIRMED: <Check size={14} aria-hidden />,
  REFUSED: <X size={14} aria-hidden />,
  TAKEN_BACK: <RotateCcw size={14} aria-hidden />,
  PACKING: <Package size={14} aria-hidden />,
  ON_THE_WAY: <Truck size={14} aria-hidden />,
  ARRIVED: <CheckCheck size={14} aria-hidden />,
  CAME_BACK: <RotateCcw size={14} aria-hidden />,
}
export const StageChip = ({ stage, t }: { readonly stage: PackageStage; readonly t: Translate }) => (
  <Pill tone={STAGE_TONE[stage]} icon={ICONS[stage]}>
    {t(`stage.${stage}`)}
  </Pill>
)
export const ReadyChip = ({ children, soon }: { readonly children: ReactNode; readonly soon?: boolean }) => (
  <Pill tone={soon ? 'warning' : 'success'} icon={soon ? <Clock size={14} aria-hidden /> : <Check size={14} aria-hidden />}>
    {children}
  </Pill>
)

/** The thin bar under a state in a list: how far it is. The chip beside it says it in words. */
export const MiniBar = ({ steps, bad }: { readonly steps: readonly ('done' | 'now' | 'open')[]; readonly bad?: boolean }) => (
  <span className={`fw-ppk-mini${bad ? ' is-bad' : ''}`} aria-hidden="true">
    {steps.map((step, index) => (
      <span key={index} className={`is-${step}`} />
    ))}
  </span>
)

const BAR_ICONS = [<Mail key="0" size={16} aria-hidden />, <Check key="1" size={16} aria-hidden />, <Package key="2" size={16} aria-hidden />, <Truck key="3" size={16} aria-hidden />, <CheckCheck key="4" size={16} aria-hidden />]
export interface BarStep {
  readonly state: 'done' | 'now' | 'open'
  readonly label: string
  readonly under: string | null
  /** The step waits for the reader ("your yes?"). */
  readonly asks?: boolean
}
export function StageBar({ steps, label }: { readonly steps: readonly BarStep[]; readonly label: string }) {
  return (
    <ol className="fw-ppk-bar" aria-label={label}>
      {steps.map((step, index) => (
        <li key={index} className={`is-${step.state}${step.asks ? ' is-asking' : ''}`} aria-current={step.state === 'now' ? 'step' : undefined}>
          <span className="fw-ppk-bar-dot">{step.asks ? <ArrowLeftRight size={16} aria-hidden /> : step.state === 'done' ? <Check size={16} aria-hidden /> : BAR_ICONS[index]}</span>
          <span className="fw-ppk-bar-words">
            <strong>{step.label}</strong>
            {step.under ? <span>{step.under}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  )
}

/** One piece in a card: picture, name, what stands under it, and at the end what the page puts there. */
export function PieceLine({ t, piece, under, aside, struck }: { readonly t: Translate; readonly piece: Piece; readonly under: ReactNode; readonly aside?: ReactNode; readonly struck?: boolean }) {
  return (
    <div className="fw-ppk-piece">
      <PiecePicture piece={piece} />
      <span className="fw-ppk-piece-words">
        <strong className={struck ? 'is-struck' : undefined}>{pieceName(t, piece)}</strong>
        <span>{under}</span>
        {piece.paperName ? <small>{t('onPapers', { name: piece.paperName })}</small> : null}
      </span>
      {aside ? <span className="fw-ppk-piece-aside">{aside}</span> : null}
    </div>
  )
}

export const Reading = () => (
  <div className="fw-ppk-stack" aria-busy="true">
    <FootWaits />
    <Skeleton height={56} />
    <Skeleton height={320} />
  </div>
)
export const Failed = ({ t, onRetry }: { readonly t: Translate; readonly onRetry: () => void }) => (
  <Card padded>
    <EmptyState
      icon={<Package size={22} aria-hidden />}
      title={t('error.read')}
      action={
        <Button size="sm" onClick={onRetry}>
          {t('error.again')}
        </Button>
      }
    />
  </Card>
)
