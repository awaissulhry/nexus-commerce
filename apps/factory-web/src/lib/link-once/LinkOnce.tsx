'use client'

import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { useT } from '../i18n/provider'
import './link-once.css'

/**
 * gh-s1-mail-links (glitch hunt 12-07, T1): a link an act made while no mail could go (the company has no sending address yet: a
 * live server with mail off) — the quote's accept link, a deposit page. Said in words, read-only (selected on focus, for a copy by
 * keyboard), with one Copy button that says what happened. The server answers it ONCE: it lives only in this window's state.
 * The same shape as Admin › Users' sign-in link (owr-b-95).
 */
export function LinkOnce({ url }: { url: string }) {
  const t = useT('link-once')
  const [said, setSaid] = useState<'copied' | 'failed' | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setSaid('copied')
    } catch {
      setSaid('failed')
    }
  }
  return (
    <div className="fw-link-once" role="group" aria-label={t('label')}>
      <p className="fw-link-once-said">{t('said')}</p>
      <div className="fw-link-once-row">
        <Input readOnly size="sm" value={url} aria-label={t('label')} onFocus={(event) => event.currentTarget.select()} />
        <Button size="sm" onClick={() => void copy()}>
          {said === 'copied' ? <Check aria-hidden size={14} /> : <Copy aria-hidden size={14} />}
          {t(said === 'copied' ? 'copied' : 'copy')}
        </Button>
      </div>
      {said === 'failed' && <span role="status">{t('copyFailed')}</span>}
    </div>
  )
}
