'use client'

/** The mailbox for the chats: made with one press, then one account after the other gets its address. The rows are those of Messages › Settings. */
import { useState, type ReactNode } from 'react'
import { ExternalLink, Radio } from 'lucide-react'
import type { SourceView } from '@nexus/shared/messages'
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { send, useRead } from '../../channels/_lib/api'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { SetCard } from '../_shell/SettingsShell'
import { CopyPart, Lines } from './Lines'
import { accountState, accountTitle, mailAccounts, nextAccount, type MailView } from './mailModel'
import s from './mail.module.css'

export interface MailboxProps { mail: MailView; busy: boolean; held: string | null; /** Why the last press here did not work, with its place. */ trouble: ReactNode; onMake: () => void; onLook: () => void }
export function Mailbox({ mail, busy, held, trouble, onMake, onLook }: MailboxProps) {
  const { box } = mail
  return (
    <SetCard id="mailbox" title="Mailbox for the chats" used="Amazon, your own shop and Etsy bring the words of a buyer only by e-mail. Here they come into Messages">
      <div className={s.step}>
        {box.held ? <p>{box.held}</p>
          : box.step === 'START' ? (
            <>
              <p>One press: Nexus makes a mailbox at Resend that only Nexus reads. After that you copy one more line, as before. Your own mailboxes stay as they are.</p>
              <div className={s.main}><Button variant="primary" heldReason={held ?? (busy ? 'Making it…' : null)} onClick={onMake}><SteadyWords now={busy ? 'Making it…' : 'Make the mailbox'} all={['Make the mailbox', 'Making it…']} /></Button></div>
            </>
          ) : box.step === 'LINES' ? <Lines lines={box.lines} domain={box.domain ?? ''} failed={box.failed} connect={box.connect} lookedAt={mail.lookedAt} error={mail.lookError} busy={busy} held={held} onLook={onLook} />
            : <Accounts held={held} />}
        {trouble}
      </div>
    </SetCard>
  )
}

/** One account, one step, one button. */
function Accounts({ held }: { held: string | null }) {
  const read = useRead<{ sources: SourceView[] }>('/messages/sources', 15_000)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  if (!read.data) return read.error ? <Banner tone="danger" title="The accounts could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner> : <p>Reading your accounts…</p>
  const all = mailAccounts(read.data.sources), next = nextAccount(read.data.sources)
  if (!all.length) return <p>The mailbox works. No account of yours needs it: connect Amazon, your shop or Etsy in Channels first.</p>
  const press = async (work: () => ReturnType<typeof send<{ source: SourceView }>>) => {
    setBusy(true); setProblem(null)
    const answer = await work()
    if (answer.error) setProblem(answer.error)
    await read.reload(); setBusy(false)
  }
  const why = held ?? (busy ? 'One moment…' : null)
  const path = (source: SourceView, more = '') => `/messages/sources/${encodeURIComponent(source.id)}${more}`
  return (
    <>
      {next ? (
        <section className={s.line} aria-label={accountTitle(next.source)}>
          <div className={s.lineTop}><b>{accountTitle(next.source)}</b><span className={s.note}>Step {next.at} of {next.of}</span></div>
          {!next.step ? (
            <>
              <p>{next.source.why ?? 'Nexus gives this account an address of its own.'}</p>
              <div className={s.main}><Button variant="primary" heldReason={why ?? next.source.action?.held} onClick={() => void press(() => send('POST', '/messages/sources', { kind: next.source.kind, connectionId: next.source.connectionId, markets: next.source.markets }))}>Give it an address</Button></div>
            </>
          ) : next.step.by === 'PERSON' ? (
            <>
              <p>{next.step.words}.</p>
              {next.step.copy && <CopyPart label="Address" value={next.step.copy} />}
              <div className={s.main}>
                {next.source.action?.kind === 'OPEN' && next.source.action.url && <Button asChild><a href={next.source.action.url} target="_blank" rel="noopener noreferrer">{next.source.action.words} <ExternalLink size={13} aria-hidden /></a></Button>}
                <Button variant="primary" heldReason={why} onClick={() => void press(() => send('PATCH', path(next.source), { step: { id: next.step!.id, done: true } }))}>I did this</Button>
              </div>
            </>
          ) : next.source.testAskedAt && !next.source.testOkAt ? <p role="status"><Radio size={13} aria-hidden /> Nexus waits for the first mail. That can take a while: somebody must write first. You can close this page.</p> : (
            <>
              <p>Now Nexus waits for the first mail. When it comes, everything works.</p>
              <div className={s.main}><Button variant="primary" heldReason={why ?? next.source.action?.held} onClick={() => void press(() => send('POST', path(next.source, '/test'), {}))}>Wait for the first mail</Button></div>
            </>
          )}
        </section>
      ) : <Banner tone="success" title="All your accounts are done">What buyers write stands in Messages.</Banner>}
      <ul className={s.accounts} aria-label="Accounts">{all.map((source) => <li key={source.id}><span>{accountTitle(source)}</span><span>{accountState(source)}</span></li>)}</ul>
      <p className={s.note}>All of it stands also in <Button variant="link" inline wrap asChild><Link href="/messages/settings">Messages, Settings</Link></Button>. There you say too if answers may go out.</p>
      <div className={s.say} role="status">{problem && <Banner tone="danger" title="It did not work">{problem}</Banner>}</div>
    </>
  )
}
