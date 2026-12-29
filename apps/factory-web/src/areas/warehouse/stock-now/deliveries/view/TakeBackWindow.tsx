'use client'

import Link from 'next/link'
import { Undo2 } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Input, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import type { Came, Used } from '../api'
import { useStockWords } from '../../words'

export interface TakeBackState {
  readonly row: Came
  /** Undefined: it is still read. */
  readonly used: Used | undefined
  readonly readFailed: boolean
  readonly reason: string
  readonly busy: boolean
  readonly problem: string | null
}

/** "Take back…" of a delivery: what happens, and, when its goods were used, where they are now instead of a button that fails. View only. */
export function TakeBackWindow({ state, prefix, onReason, onPress, onClose }: { readonly state: TakeBackState; readonly prefix: string; readonly onReason: (reason: string) => void; readonly onPress: () => void; readonly onClose: () => void }) {
  const t = useStockWords()
  const { row, used } = state
  const stands = used && !used.possible ? used.blockers : []
  const told = row.badDelivery && row.badDelivery.status !== 'DRAFT' ? row.badDelivery : null
  const held = used === undefined && !state.readFailed ? t('reading') : state.reason.trim().length < 3 ? t('back.held') : null
  return (
    <WindowShell
      open
      onClose={onClose}
      width={520}
      icon={Undo2}
      tone="slate"
      title={t('back.title', { from: row.from.name })}
      subtitle={[row.number, row.order ? t('deliveries.order', { number: row.order.number }) : null].filter(Boolean).join(' · ')}
      closeHeld={state.busy ? t('busy') : null}
      act={stands.length > 0 ? null : { words: t('back.press'), icon: <Undo2 size={14} aria-hidden />, onAct: onPress, held, busy: state.busy }}
    >
      <div className="fw-bn-stack">
        {state.problem ? <Banner tone="danger" title={state.problem} /> : null}
        {used === undefined && !state.readFailed ? (
          <Skeleton height={48} />
        ) : stands.length > 0 ? (
          <Banner tone="warning" title={t('back.usedTitle')}>
            <ul className="fw-sn-list">
              {stands.map((stand) => (
                <li key={`${stand.code}-${stand.where}`}>{t(`back.used.${stand.code}`, { count: stand.items.length, things: stand.items.slice(0, 3).map((item) => item.code).join(', '), where: stand.where })}</li>
              ))}
            </ul>
            <p className="fw-bn-hint">{t('back.usedHint')}</p>
          </Banner>
        ) : (
          <>
            <p>{t(row.order ? `back.order.${row.order.takenBack}` : 'back.whatNoOrder', { number: row.order?.number ?? '' })}</p>
            {row.fromCustomer ? <p>{t('back.others')}</p> : null}
            {told ? (
              <Banner tone="info" title={t('back.told', { from: row.from.name, number: told.number })}>
                <Link className="fw-bn-link" href={`${prefix}/purchasing/claims/${told.id}`}>
                  {t('back.toldOpen')}
                </Link>
              </Banner>
            ) : row.badDelivery ? (
              <p className="fw-bn-hint">{t('back.badGoes')}</p>
            ) : null}
            <Field label={t('back.why')}>
              <Input value={state.reason} maxLength={300} placeholder={t('back.whyExample')} onChange={(event) => onReason(event.target.value)} />
            </Field>
            <p className="fw-bn-hint">{t(row.fromCustomer || row.order?.takenBack === 'WAITS' ? 'back.after' : 'back.afterNoOrder')}</p>
          </>
        )}
      </div>
    </WindowShell>
  )
}
