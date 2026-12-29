'use client'

import { UserRound } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { StepUpModal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'

export interface AloneModel {
  /** MAY: the yes is theirs, and the history says so. SWITCH: it would be; the company switches it on here. PROTECTS: never, and why. */
  readonly says: 'MAY' | 'SWITCH' | 'PROTECTS'
  readonly busy: boolean
  /** A message key of `alone`: the press did not go through. */
  readonly problem: string | null
  readonly code: { readonly open: boolean; readonly busy: boolean; readonly problem: string | null }
}
export interface AloneActions {
  readonly onSwitch?: () => void
  readonly onCode?: (code: string) => void
  readonly onCodeClose?: () => void
}

/** Where a person is stopped by their own ask and nobody else could say yes: the sentence, and the one press. View only. */
export function AloneView({ model, actions }: { readonly model: AloneModel; readonly actions?: AloneActions }) {
  const t = useT('alone')
  if (model.says === 'PROTECTS') return <Banner tone="info" icon={<UserRound size={16} aria-hidden />} title={t('protects.title')}>{t('protects.line')}</Banner>
  if (model.says === 'MAY') return <Banner tone="info" icon={<UserRound size={16} aria-hidden />} title={t('may.title')}>{t('may.line')}</Banner>
  return (
    <>
      <Banner
        tone="info"
        icon={<UserRound size={16} aria-hidden />}
        title={t('switch.title')}
        action={
          <Button size="sm" onClick={actions?.onSwitch} disabled={model.busy} aria-busy={model.busy || undefined}>
            {t('switch.on')}
          </Button>
        }
      >
        {t('rule')} {t('switch.always')}
        {model.problem ? <span role="alert"> {t(model.problem)}</span> : null}
      </Banner>
      {model.code.open ? (
        <StepUpModal open title={t('code.title')} sentence={t('code.sentence')} busy={model.code.busy} error={model.code.problem ? t(model.code.problem) : null} onSubmit={(code) => actions?.onCode?.(code)} onClose={() => actions?.onCodeClose?.()} />
      ) : null}
    </>
  )
}
