'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { readPaperMail, type PaperMail } from '../lib/paper-mail/api'
import { needsAWord, PaperMailLine } from '../lib/paper-mail/view/PaperMailLine'
import { useMailNow } from '../lib/mail-now/context'
import { useOfficeApi, useOfficeSession } from '../lib/session/context'
import { WithMessages } from './i18n'
import { useLiveChanges } from './live'

/**
 * A record's paper went by mail: does that mail wait, or did it not go? Read once, and again when a mail of this record changes. One line on
 * the record's page, only when "sent" is not the whole truth. `onChange`: the mail changed, so the page may read its record again (a
 * confirmation whose mail did not go is "not sent" any more). Without the right to read the record's thread, nothing is asked.
 */
export function PaperMailState({ record, onChange }: { readonly record: { readonly type: string; readonly id: string }; readonly onChange?: () => void }) {
  const api = useOfficeApi()
  const { permissions } = useOfficeSession()
  const now = useMailNow()
  const may = permissions.includes('threads.read')
  const [mail, setMail] = useState<PaperMail | null>(null)
  const { type, id } = record
  const load = useCallback(() => {
    if (may) readPaperMail(api, { type, id }).then(setMail).catch(() => undefined) // Not known: nothing is claimed.
  }, [api, may, type, id])
  useEffect(load, [load])
  const late = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (late.current && clearTimeout(late.current)), [])
  useLiveChanges({
    onChange: (change) => {
      if (change.type !== 'email.status_changed' || change.fields.recordId !== id) return
      load()
      // The record follows a moment later (the server's own work on the same news).
      if (late.current) clearTimeout(late.current)
      late.current = setTimeout(() => onChange?.(), 1_500)
    },
    onReconnect: load,
  })
  if (!needsAWord(mail)) return null
  return (
    <WithMessages namespaces={['connections-home']}>
      <PaperMailLine model={{ mail, type, href: now && permissions.includes('email.delivery.view') && permissions.includes('integrations.view') ? `${now.href}?view=not-sent` : null }} />
    </WithMessages>
  )
}
