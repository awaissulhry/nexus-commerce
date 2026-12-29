'use client'

import { UserRound } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { StepUpModal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import '../alone.css'

export interface AloneModel {
  /** MAY: the yes is theirs, and the history says so. SWITCH: it would be; the company switches it on here. PROTECTS: never, and why. */
  readonly says: 'MAY' | 'SWITCH' | 'PROTECTS'
  /** It is on already: what is left is to say that the worker of their own name is them. */
  readonly on?: boolean
  readonly company?: string
  /** The workers of the person's own name on the floor, joined to nobody, and whether each is said to be them. */
  readonly workers?: readonly { readonly id: string; readonly name: string; readonly site: string; readonly me: boolean }[]
  readonly busy: boolean
  /** A message key of `alone`: the press did not go through. */
  readonly problem: string | null
  readonly code: { readonly open: boolean; readonly busy: boolean; readonly problem: string | null }
}
export interface AloneActions {
  readonly onSwitch?: () => void
  readonly onMe?: (workerId: string, me: boolean) => void
  readonly onCode?: (code: string) => void
  readonly onCodeClose?: () => void
}

/** Where a person is stopped by their own ask and nobody else could say yes: the sentence, and the one press. View only. */
export function AloneView({ model, actions }: { readonly model: AloneModel; readonly actions?: AloneActions }) {
  const t = useT('alone')
  const icon = <UserRound size={16} aria-hidden />
  if (model.says === 'PROTECTS') return <Banner tone="info" icon={icon} title={t('protects.title')}>{t('protects.line')}</Banner>
  if (model.says === 'MAY') return <Banner tone="info" icon={icon} title={t('may.title')}>{t('may.line')}</Banner>
  const workers = model.workers ?? []
  const joins = model.on === true
  const held = joins && !workers.some((worker) => worker.me) ? t('me.held') : null
  return (
    <>
      <Banner
        tone="info"
        icon={icon}
        title={t(joins ? 'me.title' : 'switch.title')}
        action={
          <Button size="sm" onClick={actions?.onSwitch} heldReason={held} disabled={model.busy} aria-busy={model.busy || undefined}>
            {t(joins ? 'me.yes' : 'switch.on')}
          </Button>
        }
      >
        <div className="fw-aln-card">
          <span>{joins ? t('me.why') : `${t('rule')} ${t('switch.always')}`}</span>
          {workers.map((worker) => (
            <Checkbox key={worker.id} checked={worker.me} label={t('me.worker', { name: worker.name, company: model.company ?? '', site: worker.site })} onChange={(event) => actions?.onMe?.(worker.id, event.target.checked)} />
          ))}
          {!joins && workers.length > 0 && <span className="fw-aln-hint">{t('me.why')}</span>}
          {model.problem ? <span role="alert">{t(model.problem)}</span> : null}
        </div>
      </Banner>
      {model.code.open ? (
        <StepUpModal open title={t('code.title')} sentence={t(joins ? 'code.joins' : 'code.sentence')} busy={model.code.busy} error={model.code.problem ? t(model.code.problem) : null} onSubmit={(code) => actions?.onCode?.(code)} onClose={() => actions?.onCodeClose?.()} />
      ) : null}
    </>
  )
}
