'use client'

/** Two small windows of Settings: a secret that is shown once, and "Do you really want this?" for a step that has no way back. */
import { useEffect, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import p from './parts.module.css'

export interface Once { title: string; /** What it is for, and what happens now. */ words: string; secret: string }
/** Nexus keeps only a print of the secret, so it can never be shown again: the window closes after "Copy", or when the person says they kept it. */
export function OnceWindow({ once, onClose }: { once: Once | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false), [refused, setRefused] = useState(false)
  useEffect(() => { setCopied(false); setRefused(false) }, [once])
  const copy = async () => { try { await navigator.clipboard.writeText(once?.secret ?? ''); setCopied(true) } catch { setRefused(true) } }
  return (
    <Modal open={once !== null} onClose={onClose} size="md" title={once?.title ?? ''} closeHeld={copied ? null : 'Copy it first, or press “I kept it”.'}
      footer={<><Button onClick={onClose}>I kept it</Button><Button variant="primary" onClick={() => void copy()}>{copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} <SteadyWords now={copied ? 'Copied' : 'Copy'} all={['Copied', 'Copy']} /></Button></>}>
      <div className={p.stack}>
        <Banner tone="warning" title="You see it only now">{once?.words}</Banner>
        <div className={p.secret}><code>{once?.secret}</code></div>
        {refused && <p className={p.note} role="alert">The browser did not allow it. Mark the line and copy it by hand.</p>}
      </div>
    </Modal>
  )
}

export interface Ask { title: string; words: ReactNode; verb: string; /** Answers why it did not work, or null. */ run: () => Promise<string | null>; /** Default: a red button. */ calm?: boolean }
export function AskWindow({ ask, onClose }: { ask: Ask | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { setBusy(false); setProblem(null) }, [ask])
  const go = async () => {
    if (!ask || busy) return
    setBusy(true); setProblem(null)
    const why = await ask.run()
    if (why) { setBusy(false); setProblem(why) } else onClose()
  }
  return (
    <Modal open={ask !== null} onClose={onClose} size="sm" busy={busy} title={ask?.title ?? ''}
      footer={<><Button data-autofocus onClick={onClose}>Cancel</Button><Button variant={ask?.calm ? 'primary' : 'danger'} heldReason={busy ? 'One moment…' : null} onClick={() => void go()}>{ask?.verb}</Button></>}>
      <div className={p.stack}>{problem && <Banner tone="danger" title="It was not done">{problem}</Banner>}<div>{ask?.words}</div></div>
    </Modal>
  )
}
