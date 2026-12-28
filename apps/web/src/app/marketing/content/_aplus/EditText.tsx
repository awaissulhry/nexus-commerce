'use client'

/** A text on the copy of Amazon's page that is changed where it stands. It looks like Amazon's text and works like a field: Tab reaches it, a screen reader says its name. */
import { useLayoutEffect, useRef, useState } from 'react'
import s from './preview.module.css'

/** What stands in the box now. A browser writes a new line as `\n` or `<br>`, and one more at the very end. */
const readBox = (box: HTMLElement) => { let out = ''; const walk = (node: Node) => { if (node.nodeType === Node.TEXT_NODE) out += node.nodeValue ?? ''; else if (node.nodeName === 'BR') out += '\n'; else { if (/^(DIV|P)$/.test(node.nodeName) && out && !out.endsWith('\n')) out += '\n'; node.childNodes.forEach(walk) } }; box.childNodes.forEach(walk); return out.replace(/\u00a0/g, ' ') }
function fill(box: HTMLElement, value: string, marks: readonly string[]) {
  const words = marks.filter(Boolean).map(m => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), parts = words.length ? value.split(new RegExp(`(${words.join('|')})`, 'iu')) : [value]
  box.replaceChildren(...parts.filter(Boolean).map(part => { if (!marks.some(m => m.toLowerCase() === part.toLowerCase())) return document.createTextNode(part); const mark = document.createElement('mark'); mark.textContent = part; return mark }))
}
export function EditText({ value, onChange, label, max, lines = false, look, marks = [], lang, needed }: { value: string; onChange?: ((value: string) => void) | null; label: string; max?: number; lines?: boolean; look: 'title' | 'small' | 'text' | 'cell'; marks?: readonly string[]; lang?: string; needed?: boolean }) {
  const box = useRef<HTMLDivElement>(null), [focus, setFocus] = useState(false), key = marks.join('|')
  useLayoutEffect(() => {
    const node = box.current; if (!node) return
    const mine = document.activeElement === node
    if (mine && readBox(node).replace(/\n$/, '') === value.replace(/\n$/, '')) return
    fill(node, value, mine ? [] : key ? key.split('|') : [])
    if (mine) { const range = document.createRange(); range.selectNodeContents(node); range.collapse(false); const now = window.getSelection(); now?.removeAllRanges(); now?.addRange(range) }
  }, [value, key, focus])
  const long = max !== undefined && value.length > max
  if (!onChange) return value ? <div className={s[look]} ref={box} lang={lang} /> : null
  return <>
    <div ref={box} className={`${s[look]} ${s.edit}`} contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" tabIndex={0} aria-label={label} aria-multiline={lines} aria-invalid={long || undefined} data-placeholder={needed ? `${label} (needed)` : label} lang={lang} spellCheck
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      onInput={event => { const text = readBox(event.currentTarget); onChange(lines ? text.replace(/\n$/, '') : text.replace(/\s*\n\s*/g, ' ')) }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.blur() } else if (event.key === 'Enter' && !lines) { event.preventDefault(); event.currentTarget.blur() } }} />
    {(long || (focus && max !== undefined && value.length > max * 0.7)) && <span className={s.counter} data-long={long || undefined} role="status">{long ? `${value.length - max!} too long` : `${value.length} / ${max}`}</span>}
  </>
}
