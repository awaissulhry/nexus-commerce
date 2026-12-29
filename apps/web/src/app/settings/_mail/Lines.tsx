'use client'

/** The lines (DNS) a person copies to the company that holds the domain: one box for each line, one button for each thing to copy. */
import { useState } from 'react'
import { Check, Copy, ExternalLink, RefreshCw } from 'lucide-react'
import { Banner, useToast } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { copyWords } from '../../messages/_lib/clipboard'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { boughtDomain, lineTitle, linesWords, type LineView } from './mailModel'
import s from './mail.module.css'

export function CopyPart({ label, value }: { label: string; value: string }) {
  const { toast } = useToast()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (await copyWords(value)) { setCopied(true); window.setTimeout(() => setCopied(false), 4_000) } else toast('The browser did not allow it. Mark the words and copy them by hand.', 'warning', { duration: 9_000 })
  }
  return (
    <div className={s.part}>
      <span>{label}</span><code>{value}</code>
      <Button size="sm" aria-label={`Copy: ${label}`} onClick={() => void copy()}>{copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} <SteadyWords now={copied ? 'Copied' : 'Copy'} all={['Copy', 'Copied']} /></Button>
    </div>
  )
}

export interface LinesProps { lines: readonly LineView[]; domain: string; failed: boolean; connect: { name: string; url: string } | null; lookedAt: string | null; error: string | null; busy: boolean; held: string | null; onLook: () => void }
export function Lines({ lines, domain, failed, connect, lookedAt, error, busy, held, onLook }: LinesProps) {
  const open = lines.filter((line) => line.state === 'OPEN'), say = linesWords(lines, failed), root = boughtDomain(domain)
  return (
    <>
      {connect && open.length > 0 ? (
        <>
          <p>{connect.name} holds your domain, and it can put the {lines.length === 1 ? 'line' : 'lines'} in by itself. A window opens there: say yes to it. Then come back.</p>
          <div className={s.main}><Button variant="primary" asChild><a href={connect.url} target="_blank" rel="noopener noreferrer">Let {connect.name} do it <ExternalLink size={13} aria-hidden /></a></Button></div>
          <p className={s.note}>Or do it by hand, as below.</p>
        </>
      ) : null}
      <ol className={s.todo}>
        <li>Open the page of the company where you bought <b>{root}</b>.</li>
        <li>Look there for the word <b>DNS</b>, and press “Add a line” (or “Add record”).</li>
        <li>{lines.length === 1 ? 'Copy the line from here to there.' : `Copy these ${lines.length} lines from here to there, one by one.`} Change nothing that stands there already.</li>
      </ol>
      {lines.map((line, i) => (
        <section key={`${line.type}${line.name}${line.value}`} className={s.line} aria-label={lineTitle(line, i, lines.length)}>
          <div className={s.lineTop}><b>{lineTitle(line, i, lines.length)}</b><Tag tone={line.state === 'OK' ? 'success' : 'neutral'}>{line.state === 'OK' ? 'Seen' : 'Not seen yet'}</Tag></div>
          <CopyPart label="Name" value={line.name} />
          <CopyPart label="Value" value={line.value} />
          {line.priority !== null && <CopyPart label="Priority" value={String(line.priority)} />}
          {line.whole !== line.name && <p className={s.note}>If they want the whole name, it is {line.whole}</p>}
        </section>
      ))}
      <Banner tone={error || failed ? 'warning' : 'info'} title={error ? 'Nexus could not look' : say.title}>{error ?? say.words}</Banner>
      <div className={s.main}>
        <Button variant={connect && open.length > 0 ? undefined : 'primary'} heldReason={held ?? (busy ? 'Looking…' : null)} onClick={onLook}><RefreshCw size={13} aria-hidden /> <SteadyWords now={busy ? 'Looking…' : 'Look now'} all={['Look now', 'Looking…']} /></Button>
        {lookedAt && <span className={s.note}>Last look: {new Date(lookedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
      </div>
    </>
  )
}
