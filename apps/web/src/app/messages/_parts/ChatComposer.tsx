'use client'

/**
 * The write box of a chat: two boxes side by side — what we write in English, what the buyer gets in their language — with
 * the tools above, one check line under them and the buttons at the right. A "/" in a box opens the saved answers. While a
 * message leaves, the box shows the seconds and Undo. When nothing may go out from here, one line says why, with the way
 * out beside it. In a narrow column (a phone) one box stands at a time, with two buttons to change it.
 */
import { useEffect, useId, useImperativeHandle, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { AlertTriangle, CheckCircle2, Languages, Lock, Paperclip, PencilLine, Undo2, X } from 'lucide-react'
import { ProgressBar } from '@/design-system/components'
import { Button, Textarea } from '@/design-system/primitives'
import { slashAt, type Box, type CheckLine } from '../_lib/composerModel'
import s from './chatComposer.module.css'

export type Side = 'local' | 'en'
export interface Suggestion { id: string; name: string; hint: string }
export interface ChatComposerHandle { focus: (side?: Side) => void; show: (side: Side) => void }

export interface ChatComposerProps {
  label: string
  /** "Marco gets" */
  gets: string
  language: string
  languageCode: string
  /** The buyer reads English: one box. */
  english: boolean
  box: Box
  onBox: (box: Box, side: Side) => void
  /** Tools above the boxes; the last thing on that line says who filled the box. */
  tools: ReactNode
  prepared: string | null
  /** The words could not be kept: why, on a line of its own that everybody sees. */
  notKept?: string | null
  /** The files that go with the answer. */
  files?: { id: string; name: string; size: string | null; href: string | null }[]
  onRemoveFile?: (id: string) => void
  filesHeld?: string | null
  placeholder: Record<Side, string>
  check: CheckLine
  /** Nothing may go out from here: why, and the way out. */
  reason: string | null
  reasonActions?: ReactNode
  actions: ReactNode
  sending: { words: string; text: string; seconds: number; onUndo: () => void; busy: boolean } | null
  /** "Somebody else writes an answer now." */
  presence: string | null
  /** Saved answers for the word after "/". */
  suggest: (q: string) => Suggestion[]
  onSuggestion: (id: string, side: Side, from: number, to: number) => void
  /** A paste that fills the whole box: true = the page took it (cleaned, on the right side). */
  onPasteWhole: (raw: string, side: Side) => boolean
  onSend: () => void
  readOnly?: boolean
  ref?: Ref<ChatComposerHandle>
}

const UNDO_SECONDS = 10

export function ChatComposer(props: ChatComposerProps) {
  const { label, gets, language, languageCode, english, box, onBox, tools, prepared, notKept, placeholder, check, reason, reasonActions, actions, sending, presence, suggest, onSuggestion, onPasteWhole, onSend, readOnly, ref, files = [], onRemoveFile, filesHeld } = props
  const [side, setSide] = useState<Side>('local')
  const areas = useRef<Record<Side, HTMLTextAreaElement | null>>({ local: null, en: null })
  const [slash, setSlash] = useState<{ side: Side; from: number; to: number; q: string; at: number } | null>(null)
  const listId = useId()
  const items = slash ? suggest(slash.q).slice(0, 6) : []

  useEffect(() => { setSide('local'); setSlash(null) }, [languageCode, label])
  useImperativeHandle(ref, () => ({
    show: setSide,
    focus: (which = 'local') => {
      setSide(which)
      requestAnimationFrame(() => {
        const area = areas.current[which] ?? areas.current.local
        area?.focus()
        area?.setSelectionRange(area.value.length, area.value.length)
      })
    },
  }), [])

  if (sending) {
    return (
      <section className={s.box} aria-label="Sending">
        <div className={s.sending} role="status">
          <div className={s.sendingWords}><b>{sending.words}</b><span>{sending.text}</span></div>
          <Button variant="primary" onClick={sending.onUndo} heldReason={sending.seconds === 0 ? 'Too late to undo: it is on its way.' : sending.busy ? 'Taking it back…' : null}><Undo2 size={15} aria-hidden />Undo</Button>
        </div>
        <ProgressBar value={((UNDO_SECONDS - Math.min(UNDO_SECONDS, sending.seconds)) / UNDO_SECONDS) * 100} ariaLabel="Time to undo" />
      </section>
    )
  }

  const read = (area: HTMLTextAreaElement, which: Side) => {
    const found = slashAt(area.value, area.selectionStart)
    setSlash(found ? { side: which, from: found.from, to: area.selectionStart, q: found.q, at: 0 } : null)
  }
  const pick = (id: string) => { if (!slash) return; onSuggestion(id, slash.side, slash.from, slash.to); setSlash(null) }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); onSend(); return }
    if (slash && items.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setSlash({ ...slash, at: (slash.at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length }); return }
      if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); pick(items[Math.min(slash.at, items.length - 1)].id); return }
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      if (slash) setSlash(null)
      else event.currentTarget.blur()
    }
  }
  const pane = (which: Side, cap: ReactNode, lang: string) => {
    const open = slash?.side === which && items.length > 0
    return (
      <div className={s.pane} data-pane={which}>
        <div className={s.capRow}>
          <label className={s.cap} htmlFor={`${listId}-${which}`}>{cap}</label>
          {/* In the row of the buttons it took a line of its own and pushed the boxes down while a person typed. */}
          {which === 'local' && prepared && <span className={s.prepared} role="status" title={prepared}>{prepared}</span>}
        </div>
        <Textarea
          ref={(area) => { areas.current[which] = area }}
          id={`${listId}-${which}`} rows={5} honourRows className={s.area} style={{ minHeight: 'var(--pane-h)' }} lang={lang} spellCheck
          value={which === 'local' ? box.text : box.textEn}
          placeholder={placeholder[which]}
          readOnly={readOnly}
          aria-controls={open ? `${listId}-list` : undefined}
          aria-activedescendant={open ? `${listId}-${slash.at}` : undefined}
          onChange={(event) => { onBox(which === 'local' ? { ...box, text: event.target.value } : { ...box, textEn: event.target.value }, which); read(event.target, which) }}
          onClick={(event) => { if (slash) read(event.currentTarget, which) }}
          onKeyDown={onKeyDown}
          onBlur={() => setSlash(null)}
          onPaste={(event: ClipboardEvent<HTMLTextAreaElement>) => {
            const area = event.currentTarget
            const whole = !area.value.trim() || (area.selectionStart === 0 && area.selectionEnd >= area.value.length)
            const raw = event.clipboardData.getData('text/plain')
            if (whole && raw && onPasteWhole(raw, which)) event.preventDefault()
          }}
        />
        {open && (
          <ul id={`${listId}-list`} className={s.suggest} role="listbox" aria-label="Saved answers">
            {items.map((item, i) => (
              <li key={item.id} id={`${listId}-${i}`} role="option" aria-selected={i === slash.at} data-on={i === slash.at ? '' : undefined}
                onPointerEnter={() => setSlash({ ...slash, at: i })} onPointerDown={(event) => { event.preventDefault(); pick(item.id) }}>
                <b>{item.name}</b><span>{item.hint}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  return (
    <section className={s.box} aria-label={label} data-composer="">
      <div className={s.tools}>
        {tools}
        <span className={s.grow} />
        {presence ? <span className={s.presence} role="status"><PencilLine size={13} aria-hidden />{presence}</span> : null}
      </div>
      {!english && (
        <div className={s.sides} role="group" aria-label="Which text">
          <Button size="sm" variant={side === 'local' ? 'tonal' : 'quiet'} aria-pressed={side === 'local'} onClick={() => setSide('local')}>{language}</Button>
          <Button size="sm" variant={side === 'en' ? 'tonal' : 'quiet'} aria-pressed={side === 'en'} onClick={() => setSide('en')}>English</Button>
        </div>
      )}
      <div className={s.panes} data-side={english ? 'local' : side}>
        {!english && pane('en', 'You write · English', 'en')}
        {pane('local', <><Languages size={13} aria-hidden /><b>{gets} · {language}</b></>, languageCode)}
      </div>
      {files.length > 0 && (
        <ul className={s.files} aria-label="Files that go with it">
          {files.map((file) => (
            <li key={file.id}>
              <Paperclip size={13} aria-hidden />
              {file.href ? <a href={file.href} target="_blank" rel="noopener noreferrer">{file.name}</a> : <span>{file.name}</span>}
              {file.size && <small>{file.size}</small>}
              <Button size="xs" variant="quiet" heldReason={filesHeld ?? null} aria-label={`Take ${file.name} off`} onClick={() => onRemoveFile?.(file.id)}><X size={13} aria-hidden /></Button>
            </li>
          ))}
        </ul>
      )}
      {notKept && <p className={s.notKept} role="alert"><AlertTriangle size={14} aria-hidden />{notKept}</p>}
      {reason && (
        <div className={s.reason} role="status">
          <span className={s.why}><Lock size={13} strokeWidth={2.25} aria-hidden />{reason}</span>
          {reasonActions}
        </div>
      )}
      <div className={s.foot}>
        <span className={s.check} data-tone={check.tone} role="status">
          {check.tone === 'ok' ? <CheckCircle2 size={14} aria-hidden /> : check.tone === 'empty' ? null : <AlertTriangle size={14} aria-hidden />}
          <span className={s.long}>{check.tone === 'ok' && <><b>OK</b> · </>}{check.words}</span>
          <span className={s.short}>{check.tone === 'ok' && <><b>OK</b> · </>}{check.short}</span>
        </span>
        <span className={s.grow} />
        {actions}
      </div>
    </section>
  )
}
