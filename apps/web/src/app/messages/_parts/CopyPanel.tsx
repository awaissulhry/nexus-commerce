'use client'

/**
 * "Copy chat for AI": the press copied already; this panel says what is on the clipboard, lets a person take parts out (each
 * change copies again), shows the exact text, and opens ChatGPT, Claude or Gemini to paste it. When the browser refuses the
 * clipboard the text is selected and the panel says so.
 */
import { useEffect, useRef } from 'react'
import { Check, ExternalLink, ShieldCheck, TriangleAlert, X } from 'lucide-react'
import { Button, Checkbox, ToolbarButton } from '@/design-system/primitives'
import s from './copyPanel.module.css'

export interface CopyPart { id: string; label: string; hint: string; on: boolean; /** Nothing of it is in this chat: why. */ none?: string | null }
export interface CopyPanelProps {
  title: string
  /** false = the browser did not let us copy. */
  copied: boolean
  parts: readonly CopyPart[]
  onPart: (id: string, on: boolean) => void
  text: string
  links: readonly { name: string; href: string }[]
  backWords: string
  onClose: () => void
}

export function CopyPanel({ title, copied, parts, onPart, text, links, backWords, onClose }: CopyPanelProps) {
  const panel = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLPreElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    panel.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close.current() } }
    const onDown = (event: PointerEvent) => { const target = event.target as HTMLElement; if (!panel.current?.contains(target) && !target.closest('[data-copy-chat], .nds-toasts')) close.current() }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
      if (panel.current?.contains(document.activeElement) || document.activeElement === document.body) back?.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    if (copied || !words.current) return
    const range = document.createRange()
    range.selectNodeContents(words.current)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }, [copied, text])

  return (
    <div ref={panel} className={s.panel} role="dialog" aria-label="Copy chat for AI" tabIndex={-1}>
      <div className={s.head} data-failed={copied ? undefined : ''}>
        <span className={s.ok}>{copied ? <Check size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />}</span>
        <span className={s.words} role="status">{copied ? title : 'Your browser did not let Nexus copy. The text is picked below: press Ctrl C.'}</span>
        <ToolbarButton icon={<X size={16} />} label="Close" onClick={onClose} />
      </div>
      <div className={s.body}>
        <div className={s.left}>
          <div className={s.sub}>What goes in</div>
          {parts.map((part) => (
            <div key={part.id} className={s.tick}>
              <Checkbox checked={part.on && !part.none} disabled={!!part.none} onChange={() => onPart(part.id, !part.on)} label={part.label} />
              <span className={s.hint}>{part.none ?? part.hint}</span>
            </div>
          ))}
          <p className={s.safe}><ShieldCheck size={14} aria-hidden /><span><b>Left out:</b> name, address, phone, e-mail. Read the text before you paste it.</span></p>
        </div>
        <div className={s.right}>
          <div className={s.sub}>{copied ? 'This text is on your clipboard' : 'Copy this text'}</div>
          <pre ref={words} className={s.text} tabIndex={0}>{text}</pre>
        </div>
      </div>
      <div className={s.foot}>
        <span className={s.footWords}>Open and paste:</span>
        {links.map((link) => <Button key={link.name} size="sm" asChild><a href={link.href} target="_blank" rel="noopener noreferrer">{link.name}<ExternalLink size={12} aria-hidden /></a></Button>)}
        <span className={s.grow} />
        <span className={s.back}>{backWords}</span>
      </div>
    </div>
  )
}
