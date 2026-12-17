'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { Textarea } from '../../i18n/ds-parts'
import { useLocale } from '../../i18n/provider'
import { overrideOf, reasonReady, warningWordsIn, type OverrideWarning } from '../override'
import { useWindowWords } from '../words'
import { WindowShell } from './WindowShell'

/**
 * owr-b-61 — THE "Do it anyway…" window (the override kit; the Owner 2026-12-04: "in manufacturing, everything should be able to be
 * overridden"; design precedent: the floor's "Cut anyway?" — what differs, a reason, the act). ONE window for every page: the
 * warnings the act stopped on, a reason box (3 characters or more: it stays in the history with the person's name), and the act's
 * OWN button ("Confirm the order") — pressed, the page sends the act again with `override: { reason, codes }`.
 */
export interface DoItAnywayWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The warnings (lib/window-shell/override.ts `overrideWarningsOf` of the refusal). */
  readonly warnings: readonly OverrideWarning[]
  /** The act's own words, and what it does with the override (sends the act again). */
  readonly act: { readonly words: string; readonly run: (override: OverrideInput) => void; readonly busy?: boolean }
  /** Session 2 PR 4: a reason the page knows already (a made-to-measure row made an order): it stands in the box, to send or to change. */
  readonly reason?: string
  /** gh-s1-desk (E9): the act sent anyway was refused — said IN the window (the reason typed stays), not behind it. */
  readonly problem?: string | null
}

export function DoItAnywayWindow({ open, onClose, warnings, act, reason: known = '', problem = null }: DoItAnywayWindowProps) {
  const t = useWindowWords()
  const locale = useLocale()
  const [reason, setReason] = useState(known)
  useEffect(() => {
    if (open) setReason(known)
  }, [open, known])
  const ready = reasonReady(reason)
  return (
    <WindowShell
      open={open}
      onClose={onClose}
      icon={AlertTriangle}
      tone="orange"
      title={t('override.title')}
      act={{ words: act.words, onAct: () => (ready ? act.run(overrideOf(warnings, reason)) : undefined), held: ready ? null : t('override.reasonFirst'), busy: act.busy ?? false }}
    >
      <Banner tone="warning" title={t('override.lead')}>
        <ul>
          {warnings.map((warning) => (
            <li key={warning.code}>{warningWordsIn(warning, locale)}</li>
          ))}
        </ul>
      </Banner>
      <Field label={t('override.reason')} hint={t('override.reasonHint')}>
        <Textarea rows={3} maxLength={OVERRIDE_REASON.max} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      {problem ? <Banner tone="danger" title={problem} /> : null}
    </WindowShell>
  )
}
