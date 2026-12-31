'use client'

import { UserRound } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { StepUpModal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import type { AloneDoor } from '@nexus/factory-domain/approvals/alone'
import '../alone.css'

/** The short list, in five lines: whose doors stand together. */
const DOOR_GROUPS = ['money', 'quality', 'floor', 'product', 'self'] as const
const GROUP_OF: Readonly<Record<AloneDoor, (typeof DOOR_GROUPS)[number]>> = {
  REQUESTS: 'money',
  QUOTES: 'money',
  SUPPLIER_INVOICES: 'money',
  PAYMENT_LISTS: 'money',
  BANK_ACCOUNTS: 'money',
  LAST_CHECK: 'quality',
  HOLDS: 'quality',
  FIRST_PIECE: 'quality',
  LOTS: 'quality',
  NONCONFORMITIES: 'quality',
  AMENDMENTS: 'quality',
  CUT_ANYWAY: 'floor',
  CORRECTIONS: 'floor',
  SUBSTITUTIONS: 'floor',
  COUNTS: 'floor',
  LOST_TIME: 'floor',
  VERSIONS: 'product',
  MEASURES: 'product',
  PROMISES: 'product',
  CUSTOMERS_YES: 'product',
  OWN_WORKER: 'self',
}

export interface AloneModel {
  /** MAY: the yes is theirs, and the history says so. SWITCH: it would be; the company switches it on here. PROTECTS: never, and why. */
  readonly says: 'MAY' | 'SWITCH' | 'PROTECTS'
  /** It is on already: what is left is to say that the worker of their own name is them. */
  readonly on?: boolean
  readonly company?: string
  /** What the press opens, by name: all of it while it is off, the ones that came later while it is on. */
  readonly opens?: readonly AloneDoor[]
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
  const opens = model.opens ?? []
  const on = model.on === true
  // On already: the list grew, or only the question who they are is left.
  const joins = on && opens.length === 0
  const held = joins && !workers.some((worker) => worker.me) ? t('me.held') : null
  return (
    <>
      <Banner
        tone="info"
        icon={icon}
        title={t(joins ? 'me.title' : on ? 'more.title' : 'switch.title')}
        action={
          <Button size="sm" onClick={actions?.onSwitch} heldReason={held} disabled={model.busy} aria-busy={model.busy || undefined}>
            {t(joins ? 'me.yes' : on ? 'more.yes' : 'switch.on')}
          </Button>
        }
      >
        <div className="fw-aln-card">
          <span>{joins ? t('me.why') : on ? t('more.why') : `${t('rule')} ${t('switch.always')}`}</span>
          {!joins && opens.length > 0 && (
            <div>
              <strong>{t(on ? 'more.opens' : 'switch.opens')}</strong>
              <ul className="fw-aln-opens">
                {DOOR_GROUPS.map((group) => ({ group, doors: opens.filter((door) => GROUP_OF[door] === group) }))
                  .filter(({ doors }) => doors.length > 0)
                  .map(({ group, doors }) => (
                    <li key={group}>
                      {t(`group.${group}`)}: {doors.map((door) => t(`door.${door}`)).join(', ')}
                    </li>
                  ))}
              </ul>
            </div>
          )}
          {workers.map((worker) => (
            <Checkbox key={worker.id} checked={worker.me} label={t('me.worker', { name: worker.name, company: model.company ?? '', site: worker.site })} onChange={(event) => actions?.onMe?.(worker.id, event.target.checked)} />
          ))}
          {!joins && workers.length > 0 && <span className="fw-aln-hint">{t('me.why')}</span>}
          {model.problem ? <span role="alert">{t(model.problem)}</span> : null}
        </div>
      </Banner>
      {model.code.open ? (
        <StepUpModal open title={t('code.title')} sentence={t(joins ? 'code.joins' : on ? 'code.more' : 'code.sentence')} busy={model.code.busy} error={model.code.problem ? t(model.code.problem) : null} onSubmit={(code) => actions?.onCode?.(code)} onClose={() => actions?.onCodeClose?.()} />
      ) : null}
    </>
  )
}
