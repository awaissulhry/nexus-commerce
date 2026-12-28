'use client'

/**
 * FBA v3 FW-21 — "Turn on Auto within limits" (board F33 bottom): opened by picking step 4 on the ladder (Rules) or
 * "Set Auto within limits" in the header pill's menu — both through `useLevelControl`, so raising to Auto asks ONCE,
 * here. Every requirement is shown from what the server holds (`autoRequirements`); a missing one keeps that market on
 * Propose (the run's rule), so the dialog shows it and does not block on it. The yes waits for the "I understand" tick
 * naming the € Auto may spend. Reads, only while open: GET …/automation/limits and GET …/settings/markets.
 * The level write itself stays `useLevelControl`'s (PUT …/automation/level { mode: 'AUTO', confirm: true }).
 */
import { useEffect, useState } from 'react'
import { AlertTriangle, Check, HelpCircle, Info, Zap } from 'lucide-react'

import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, Skeleton } from '@/design-system/primitives'

import { TODAY_ROUTE } from '../today/todayModel'
import { useGet } from '../useGet'
import {
  AUTO_COPY, LIMITS_ROUTE, MARKET_SETTINGS_ROUTE, autoRequirements, readLimitsView, readMarketSettings, readTried, type RequirementState,
} from './limitsModel'
import s from './rules.module.css'

const ICON: Record<RequirementState, typeof Check> = { ok: Check, warn: AlertTriangle, unknown: HelpCircle }
const STATE_WORDS: Record<RequirementState, string> = { ok: 'Done', warn: 'Not yet', unknown: 'Not known' }

export function TurnOnAutoDialog({ open, busy, autoSwitch, runAt, onCancel, onConfirm }: {
  open: boolean
  busy: boolean
  autoSwitch: boolean
  runAt: string
  onCancel: () => void
  onConfirm: () => void
}) {
  const limits = useGet(open ? LIMITS_ROUTE : null, readLimitsView)
  const markets = useGet(open ? MARKET_SETTINGS_ROUTE : null, readMarketSettings)
  const tried = useGet(open ? TODAY_ROUTE : null, readTried)
  const [understood, setUnderstood] = useState(false)
  useEffect(() => { if (!open) setUnderstood(false) }, [open])

  const reqs = autoRequirements({ limits: limits.data, markets: markets.data, tried: tried.data, autoSwitch: limits.data?.autoSwitch ?? autoSwitch, now: Date.now() })
  const held = busy ? 'Turning on…' : !understood ? AUTO_COPY.tick : null
  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="sm"
      sheet
      title={AUTO_COPY.title}
      subtitle={AUTO_COPY.sub}
      footer={(
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <span className="grow" />
          <Button variant="primary" heldReason={held} onClick={onConfirm}><Zap size={13} aria-hidden /> {AUTO_COPY.yes}</Button>
        </>
      )}
    >
      <div className={s.stack} data-fba-turn-on-auto>
        {[limits, markets].some((r) => r.error) && (
          <Banner tone="warning" title="A part could not be read">{[limits.error, markets.error].filter(Boolean).join(' · ')}</Banner>
        )}
        {!limits.data && !limits.error && <Skeleton height={20} />}
        <ul className={s.reqList} aria-label="What Auto needs">
          {reqs.map((r) => {
            const Icon = ICON[r.state]
            return (
              <li key={r.id} className={s.req}>
                <span className={`${s.reqMark} ${r.state === 'warn' ? s.reqWarn : r.state === 'unknown' ? s.reqUnknown : ''}`} role="img" aria-label={STATE_WORDS[r.state]}><Icon size={13} aria-hidden /></span>
                <span className={s.reqBody}>
                  <b>{r.title}</b>
                  <span className={s.sub}>{r.sub}</span>
                </span>
              </li>
            )
          })}
        </ul>
        <Banner tone="info" icon={<Info size={15} aria-hidden />} title={AUTO_COPY.tonightTitle}>{AUTO_COPY.tonight(runAt)}</Banner>
        <Checkbox checked={understood} onChange={(e) => setUnderstood(e.currentTarget.checked)} label={AUTO_COPY.understand(limits.data)} />
      </div>
    </Modal>
  )
}
