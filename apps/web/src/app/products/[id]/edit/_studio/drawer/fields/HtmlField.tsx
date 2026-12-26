'use client'

/**
 * PES.4.4 — the DS long-form editor. No dependency.
 *
 * Decision B, 2026-09-01: there is no rich-text library anywhere in this repo (no TipTap, Quill,
 * Lexical, Slate or ProseMirror in any package.json), and description editing today is a raw HTML
 * `<textarea>`. Marketplace descriptions are a narrow HTML subset — Amazon strips nearly all of
 * it, eBay allows a little more — so a full editing framework would be a large dependency bought
 * for tables nobody is allowed to ship. This is `contenteditable` plus the six marks that survive
 * a marketplace, and a source view for the operators who would rather type the tags.
 *
 * THREE invariants:
 *
 * 1. **Clean on the way IN and on the way OUT, always.** Pasting into a contenteditable brings whatever
 *    was on the clipboard, and a stored text can come from a sheet, a file or a channel. `cleanHtml()`
 *    (lib/clean-html.ts) is an ALLOWLIST: unknown elements are unwrapped (their text survives), every
 *    attribute except a tiny set is dropped, and an `href` that is not http/https/mailto is removed.
 *    Nothing stands in the field and nothing reaches the server that did not pass it, in either mode.
 *
 * 2. **Never write into the DOM while the caret is in it.** A controlled contenteditable that
 *    re-renders on its own value puts the caret back at position zero on every keystroke. So the
 *    element is uncontrolled while focused and re-synced only when the value changed elsewhere —
 *    a copy-across from the compare pane, a 409 repaint — and the operator is not typing.
 *
 * 3. **Nothing goes out of a text without a word.** Nobody typed: nothing is saved, whatever was clicked. A stored text with
 *    something that the cleaner takes out (a picture, a table, a style) is shown without it, and the field is locked and
 *    says so until the person presses "Take them out and edit" (2026-12-25: a click in and out dropped a table, and a look
 *    at the HTML source emptied the text).
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent } from 'react'
import { Bold, Code, Italic, Link2, List, ListOrdered, RemoveFormatting } from 'lucide-react'
import { Button } from '@/design-system/primitives/Button'
import { Textarea } from '@/design-system/primitives/Textarea'
import { Input } from '@/design-system/primitives/Input'
import { ToolbarButton } from '@/design-system/primitives/ToolbarButton'
import { longTextState } from '@/design-system/grid/renderers/longTextState'
import { SAFE_HREF, cleanHtml, takenOut } from '@/lib/clean-html'
import { overCapNote } from '../format'
import styles from '../drawer.module.css'

export interface HtmlFieldProps {
  value: string
  onCommit: (next: string) => void
  placeholder?: string
  disabled?: boolean
  /**
   * Caps from the channel schema, counted on the TEXT rather than the markup.
   *
   * 🔴 BOTH units, because neither always binds (#382). This took `maxLength` alone, so
   * `product_description` (no `maxLength` on the wire at all, `maxBytes: 20000`) rendered NO cap
   * whatsoever — the uncapped unit is OMITTED, not sent as null (measured 2026-09-02, null 0 of 96) — and
   * `RecordField` suppresses its own counter for `longtext` precisely because this component is
   * supposed to own it. Worse, the call site never passed even the character cap, so every
   * rich-text field in the drawer was uncapped while the sheet enforced one.
   */
  maxLength?: number | null
  maxBytes?: number | null
  /** Which channel imposes the binding cap, e.g. "Amazon · IT". */
  capFrom?: string | null
  ariaLabel?: string
}

export function HtmlField({
  value,
  onCommit,
  placeholder,
  disabled,
  maxLength,
  maxBytes,
  capFrom,
  ariaLabel,
}: HtmlFieldProps) {
  const area = useRef<HTMLDivElement>(null)
  const [source, setSource] = useState(false)
  const [draft, setDraft] = useState(value)
  /** Plain text as typed, for the cap count only. Null = not typing; read the DOM instead. */
  const [liveText, setLiveText] = useState<string | null>(null)
  const id = useId()
  /**
   * The markup as it stands in the field. It is not always the stored text letter by letter (it is cleaned, and `<br/>` reads
   * back as `<br>`), so a click into the field and out again looked like an edit and was saved (2026-12-24).
   */
  const shown = useRef('')
  /** What of the stored text this field cannot keep; locked until the person says that it may go. */
  const loses = useMemo(() => takenOut(value), [value])
  const [mayGo, setMayGo] = useState(false)
  const locked = !!loses && !mayGo && !disabled
  const held = disabled || locked
  /** What the cleaner took out of the HTML that was just typed in the source view. */
  const [dropped, setDropped] = useState<ReturnType<typeof takenOut>>(null)

  // Re-sync from the prop only when the operator is not in the field. See invariant 2.
  useEffect(() => {
    setDraft(value)
    // A new value from outside supersedes anything typed — re-derive rather than keep a stale count.
    setLiveText(null)
    setMayGo(false)
  }, [value])

  // Also when the HTML source closes: that makes a new, empty field.
  useEffect(() => {
    const el = area.current
    if (!el || document.activeElement === el) return
    const clean = cleanHtml(value)
    if (el.innerHTML !== clean) el.innerHTML = clean
    shown.current = el.innerHTML
  }, [value, source])

  const commit = useCallback(
    (html: string) => {
      // Nobody changed a letter (the HTML source was only looked at): nothing to save.
      if (html === value) return
      const clean = cleanHtml(html)
      setDraft(clean)
      if (clean !== value) onCommit(clean)
    },
    [onCommit, value],
  )

  const commitSource = () => {
    if (draft !== value) setDropped(takenOut(draft))
    commit(draft)
  }

  /**
   * `document.execCommand` is formally deprecated and has no replacement that works on a plain
   * contenteditable — every editor framework that claims otherwise ships its own model. It is
   * implemented in every browser this app supports, and the output is cleaned on commit
   * regardless of what any engine produces.
   */
  const exec = useCallback(
    (cmd: string, arg?: string) => {
      const el = area.current
      if (!el || held) return
      el.focus()
      document.execCommand(cmd, false, arg)
      commit(el.innerHTML)
    },
    [commit, held],
  )

  // Paste as PLAIN TEXT. The cleaner would strip a Word paste to nothing recognisable anyway,
  // and doing it here means the operator sees what they will get at the moment they paste,
  // rather than after a save round-trip changed it under them.
  const onPaste = useCallback(
    (e: ReactClipboardEvent<HTMLDivElement>) => {
      e.preventDefault()
      const text = e.clipboardData.getData('text/plain')
      document.execCommand('insertText', false, text)
      if (area.current) commit(area.current.innerHTML)
    },
    [commit],
  )

  /**
   * Linking is an inline row, not `window.prompt`. A native prompt is unstyleable, untestable,
   * blocks the whole tab, and — the reason that actually decides it — it steals the SELECTION:
   * by the time the operator has typed a URL the range they highlighted is gone, so the link
   * lands nowhere. The range is captured before the row opens and restored before the command.
   */
  const [linking, setLinking] = useState(false)
  const [href, setHref] = useState('')
  const savedRange = useRef<Range | null>(null)

  const openLink = useCallback(() => {
    const sel = window.getSelection()
    savedRange.current = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null
    setHref('')
    setLinking(true)
  }, [])

  const applyLink = useCallback(() => {
    const url = href.trim()
    if (!SAFE_HREF.test(url)) return
    const el = area.current
    if (el && savedRange.current) {
      el.focus()
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(savedRange.current)
    }
    exec('createLink', url)
    setLinking(false)
  }, [exec, href])

  // `liveText` while the operator is typing; otherwise derive from what is actually in the DOM.
  const text = liveText ?? (typeof document === 'undefined' ? draft : (area.current?.innerText ?? '').trim())
  // The shared reader, so this field and the sheet cell cannot disagree about one value — and so
  // the byte/character choice is made per CONTENT rather than picked here.
  const reading = longTextState(text, { maxLength, maxBytes, capFrom })
  const over = reading.state === 'over'

  return (
    <div className={styles.rt}>
      <div className={styles.rtBar} role="toolbar" aria-label="Formatting" aria-controls={id}>
        <ToolbarButton icon={<Bold size={13} />} label="Bold" onClick={() => exec('bold')} disabled={held || source} />
        <ToolbarButton icon={<Italic size={13} />} label="Italic" onClick={() => exec('italic')} disabled={held || source} />
        <ToolbarButton icon={<List size={13} />} label="Bulleted list" onClick={() => exec('insertUnorderedList')} disabled={held || source} />
        <ToolbarButton icon={<ListOrdered size={13} />} label="Numbered list" onClick={() => exec('insertOrderedList')} disabled={held || source} />
        <ToolbarButton icon={<Link2 size={13} />} label="Add link" onClick={openLink} disabled={held || source} aria-expanded={linking} />
        <ToolbarButton icon={<RemoveFormatting size={13} />} label="Clear formatting" onClick={() => exec('removeFormat')} disabled={held || source} />
        <span className={styles.rtSpacer} />
        <ToolbarButton
          icon={<Code size={13} />}
          label={source ? (locked ? 'Back to the text' : 'Back to visual editing') : locked ? 'See the HTML source' : 'Edit the HTML source'}
          active={source}
          onClick={() => {
            // Leaving source view commits what is in the box, so the two views never disagree.
            if (source) commitSource()
            setSource((s) => !s)
          }}
          disabled={disabled}
        />
      </div>

      {linking && (
        <div className={styles.rtBar}>
          <Input
            size="sm"
            autoFocus
            value={href}
            placeholder="https://…"
            aria-label="Link URL"
            onChange={(e) => setHref(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                applyLink()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                // Stop here: the dock's Esc-to-close is listening on document, and cancelling a
                // link entry must not also shut the record.
                e.stopPropagation()
                setLinking(false)
              }
            }}
          />
          <Button
            size="xs"
            variant="primary"
            disabled={!SAFE_HREF.test(href.trim())}
            title={SAFE_HREF.test(href.trim()) ? undefined : 'Only http://, https:// and mailto: links can be saved'}
            onClick={applyLink}
          >
            Add
          </Button>
          <Button size="xs" onClick={() => setLinking(false)}>
            Cancel
          </Button>
        </div>
      )}

      {source ? (
        <Textarea
          id={id}
          className={styles.rtSource}
          value={draft}
          disabled={disabled}
          aria-label={ariaLabel ? `${ariaLabel} — HTML source` : 'HTML source'}
          readOnly={locked}
          onChange={(e) => { setDraft(e.target.value); setDropped(null) }}
          onBlur={commitSource}
          spellCheck={false}
        />
      ) : (
        <div
          id={id}
          ref={area}
          className={styles.rtArea}
          contentEditable={!held}
          aria-readonly={held || undefined}
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={ariaLabel}
          data-placeholder={placeholder ?? ''}
          onPaste={onPaste}
          /**
           * 🔴 Without this the cap counter never moved while you typed.
           *
           * `draft` only changed on blur, and the reading was derived from `area.current.innerText`
           * — a REF, which does not trigger a render. So the count updated only after leaving the
           * field: the one moment it is useless, since the point of a cap is to warn you before you
           * commit 24,000 bytes to a 20,000-byte column.
           *
           * It sets a separate `liveText` rather than `draft` deliberately: writing draft on every
           * keystroke re-renders the contentEditable with new children and collapses the caret to
           * the start. This value is only ever READ for the count, never written back into the DOM.
           */
          onInput={(e) => setLiveText(e.currentTarget.innerText)}
          onBlur={(e) => {
            const html = e.currentTarget.innerHTML
            if (html === shown.current) return
            shown.current = html
            commit(html)
          }}
        />
      )}

      {loses && (
        <div className={`${styles.note} ${styles.noteInfo}`}>
          <span>
            This text has {loses.words}.{' '}
            {disabled ? `This field does not show ${loses.one ? 'it' : 'them'}.`
              : mayGo ? `Your next change saves the text without ${loses.one ? 'it' : 'them'}.`
              : `This field cannot keep ${loses.one ? 'it' : 'them'}, so it is locked. To keep ${loses.one ? 'it' : 'them'}, change the text in its cell in the sheet: the cell holds the HTML as it is.`}
          </span>
          {locked && <Button size="xs" onClick={() => setMayGo(true)}>{loses.one ? 'Take it out and edit' : 'Take them out and edit'}</Button>}
        </div>
      )}
      {!loses && dropped && (
        <div className={`${styles.note} ${styles.noteWarn}`} role="status">Taken out of what you typed: {dropped.words}. This field cannot keep {dropped.one ? 'it' : 'them'}.</div>
      )}

      {reading.cap != null && (
        <div className={styles.capRow}>
          {/* 🔴 Exactly ONE surface names the source at a time, and which one depends on state
              (DS1-25 / DS.1's ruling). Not over: there is no message, so this span carries it.
              Over: `overCapNote` carries it and this span stands down. The condition is written as
              "only when nothing else is saying it" rather than "not while over", because the span
              is the source-carrier of LAST RESORT, not a label — read as an exception, the next
              person deletes the `!over` as dead tidying. The drawer is the only surface with a left
              span (DS.1 checked the mark and the validator), so this is the only place the source
              could appear twice, and only in the over state. */}
          <span>{!over && reading.capFrom ? `cap from ${reading.capFrom}` : ''}</span>
          <span className={over ? styles.capOver : undefined}>
            {reading.length} / {reading.cap} {reading.unit}
            {over ? overCapNote(reading.capFrom) : ''}
          </span>
        </div>
      )}
    </div>
  )
}
