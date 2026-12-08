'use client'

import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import '../../shared/admin.css' // glitch hunt C1: its .fw-adm-copy-link wherever the link is shown (the customer's Portal access too)

/**
 * owr-b-95 (no-stops S10, the Owner's answer A of 2026-12-05): a one-time sign-in link to give by hand while no mail can
 * go — read-only (selected on focus, for a copy by keyboard), with one Copy button that says what happened. The link
 * lives only in the open window's state: closing it forgets it.
 */
export function CopyLink({ link, label }: { link: string; label: string }) {
  const t = useT('admin')
  const [said, setSaid] = useState<'copied' | 'failed' | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setSaid('copied')
    } catch {
      setSaid('failed')
    }
  }
  return (
    <div className="fw-adm-copy-link">
      <Input readOnly size="sm" value={link} aria-label={label} onFocus={(event) => event.currentTarget.select()} />
      <Button size="sm" onClick={() => void copy()}>
        {said === 'copied' ? <Check aria-hidden size={14} /> : <Copy aria-hidden size={14} />}
        {t(said === 'copied' ? 'users.invite.copied' : 'users.invite.copy')}
      </Button>
      {said === 'failed' && (
        <span role="status" className="fw-adm-hint">
          {t('users.invite.copyFailed')}
        </span>
      )}
    </div>
  )
}
