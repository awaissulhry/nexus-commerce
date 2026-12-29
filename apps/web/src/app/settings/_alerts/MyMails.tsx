'use client'

/**
 * Settings › Alerts › By mail to me: each person for themselves. A choice from the time when Nexus could not send these mails starts
 * nothing: it is asked once, and only the answer counts.
 */
import { useState } from 'react'
import { Banner } from '@/design-system/components'
import { Button, Skeleton, Toggle } from '@/design-system/primitives'
import { useMayOpen } from '@/lib/auth/use-may-open'
import Link from '@/lib/workspaces/Link'
import { send, useRead } from '../../channels/_lib/api'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { SetCard, settingsStyles as s } from '../_shell/SettingsShell'
import { asked, doneWords, heldWords, type MyMail, type MyMailsRead } from './myMailsModel'
import c from './alerts.module.css'

const PATH = '/settings/my-mails'

export function MyMails() {
  const read = useRead<MyMailsRead>(PATH), { done, failed } = useUndo(), [busy, setBusy] = useState<string | null>(null)
  const may = useMayOpen()('/settings/mail')
  const choose = async (one: MyMail, mail: boolean) => {
    setBusy(one.id)
    const { data, error } = await send<MyMailsRead>('PUT', PATH, { id: one.id, mail })
    setBusy(null)
    if (!data) { failed(error); void read.reload(); return }
    read.set(() => data); done(doneWords(one, mail))
  }
  const before = read.data ? asked(read.data) : []
  return (
    <SetCard id="my-mails" title="By mail to me" used="Only for you. One mail an hour at most for each, with everything that came">
      {read.error && !read.data && <Banner tone="danger" title="This could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner>}
      {read.loading && !read.error && <Skeleton height={130} />}
      {read.data && !read.data.mailsLeave && <Banner tone="warning" title="No mail can leave yet" action={may ? <Button size="sm" asChild><Link href="/settings/mail">Set it up</Link></Button> : undefined}>You can choose here. The mails begin when an owner sets them up in Settings, Mail.</Banner>}
      {read.data && <ul className={s.lines}>{read.data.items.map((one) => (
        <li key={one.id}>
          <span className={c.rule}><b>{one.label}</b><small>{one.words}</small></span>
          <span title={heldWords(one) ?? undefined}><Toggle size="sm" checked={one.mail} disabled={!one.forMe || busy === one.id} onChange={() => void choose(one, !one.mail)} aria-label={`${one.label}: mail to me`} /></span>
        </li>
      ))}</ul>}
      {before.map((one) => (
        <Banner key={one.id} tone="info" title={`You chose “${one.label}” by mail in the past`} action={<span className={c.tools}><Button size="sm" variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void choose(one, true)}>Send it now</Button><Button size="sm" heldReason={busy ? 'One moment…' : null} onClick={() => void choose(one, false)}>No</Button></span>}>Nexus could not send it then. Shall it come from now on?</Banner>
      ))}
      <p className={s.note}>In your quiet hours nothing comes; it waits for the end of them. Low stock has its own mails, above. Quiet hours and the bell stand in <Link href="/settings/my-account?find=my-alerts">My account</Link>.</p>
    </SetCard>
  )
}
