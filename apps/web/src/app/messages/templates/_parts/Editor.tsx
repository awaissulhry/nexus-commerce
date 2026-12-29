'use client'

/** Messages › Templates — one saved answer, open to change: its words in five languages, its parts, its short word. */
import { useRef, useState } from 'react'
import { AlertTriangle, Copy, Languages, Lock, Sparkles, Trash2 } from 'lucide-react'
import { languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { channelName, TOPIC_WORDS, type MessageTopic, type TemplateView } from '@nexus/shared/messages'
import { Listbox, useToast } from '@/design-system/components'
import { Button, Input, SegmentedControl, Textarea, TokenChip, ToolbarButton } from '@/design-system/primitives'
import { messagesPath, send } from '../../_lib/api'
import { copyWords } from '../../_lib/clipboard'
import { momentWords } from '../../_lib/timeWords'
import { ChannelMark } from '../../_parts/ChannelMark'
import { LANGUAGES, putPart } from '../../automatic/_parts/automaticModel'
import { CHAT_PARTS, fillsItself, partWords, partsOf, problemOf, stateHelp, stateOf, translateFrom, wordsAt, type EditorDraft } from './templatesModel'
import s from './templates.module.css'

const LONG = { duration: 7_000 }
const CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'INSTAGRAM', 'MESSENGER', 'WHATSAPP']
const NO_TOPIC = 'NONE'
export interface EditorProps {
  row: TemplateView | null
  draft: EditorDraft
  onDraft: (change: (draft: EditorDraft) => EditorDraft) => void
  now: Date
  held: string | null
  aiHeld: string | null
  touch: boolean
  /** Answers what went wrong, or null. */
  onSave: () => Promise<string | null>
  onDelete: () => void
  onCancel: (() => void) | null
}

export function Editor({ row, draft, onDraft, now, held, aiHeld, touch, onSave, onDelete, onCancel }: EditorProps) {
  const { toast } = useToast()
  const [language, setLanguage] = useState<MessageLanguage>(() => LANGUAGES.find((l) => row?.texts[l]?.text) ?? 'it')
  const [busy, setBusy] = useState<string | null>(null)
  /** What went wrong at the last press: over the buttons until the next one, not in a note that lies on them. */
  const [wrong, setWrong] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const text = wordsAt(row, draft, language)
  const english = language === 'en' ? '' : wordsAt(row, draft, 'en')
  // An empty new answer is not "missing" five times: that begins with its first words.
  const begun = !!row || LANGUAGES.some((l) => wordsAt(row, draft, l).trim())
  const state = (l: MessageLanguage) => !begun ? 'ok' : (wordsAt(row, draft, l).trim() ? (draft.texts[l] || !row ? 'ok' : stateOf(row, l)) : 'missing')
  const put = (to: MessageLanguage, words: string, more: { by?: 'AI' | 'PERSON'; fromLanguage?: MessageLanguage | null; seen?: boolean } = {}) => onDraft((d) => ({ ...d, texts: { ...d.texts, [to]: { text: words, by: 'PERSON', fromLanguage: null, ...more } } }))
  const parts = [...new Set(LANGUAGES.flatMap((l) => partsOf(wordsAt(row, draft, l))))]
  const byHand = parts.filter((part) => !fillsItself(part))
  const problem = problemOf(row, draft)
  const wait = busy ? 'One moment…' : null
  const from = translateFrom(row, draft, language)
  const size = touch ? { touch: true } : { size: 'sm' as const }

  const insert = (part: string) => {
    const next = putPart(text, box.current?.selectionStart ?? text.length, part)
    put(language, next.text)
    window.requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(next.cursor, next.cursor) })
  }
  const copy = async () => { if (await copyWords(text)) toast(`Copied: ${draft.name}, ${languageName(language)}`, 'success'); else toast('The browser did not let Nexus copy. Mark the words and copy them.', 'warning', LONG) }
  const save = async () => { setBusy('save'); setWrong(null); const problem = await onSave(); setBusy(null); setWrong(problem) }
  const translate = async () => {
    if (!from) return
    // On a language with words, all missing and old ones are written from it; else only this one.
    const source = text.trim() && state(language) === 'ok' ? language : from
    const into = source === language ? LANGUAGES.filter((l) => l !== language && state(l) !== 'ok') : [language]
    if (!into.length) { toast('All languages are there.', 'info'); return }
    setBusy('ai'); setWrong(null)
    let done = 0
    for (const to of into) {
      const answer = await send<{ text: string }>('POST', messagesPath('/templates/translate'), { id: row?.id ?? null, text: wordsAt(row, draft, source), from: source, to })
      if (!answer.data) { setWrong(`${languageName(to)}: ${answer.error}`); break }
      put(to, answer.data.text, { by: 'AI', fromLanguage: source })
      done++
    }
    setBusy(null)
    if (done) toast(`${done === 1 ? `${languageName(into[0])} is` : `${done} languages are`} written. Read ${done === 1 ? 'it' : 'them'}, then save.`, 'success')
  }
  const write = async () => {
    setBusy('ai'); setWrong(null)
    const answer = await send<{ text: string; by: string }>('POST', messagesPath('/templates/write'), { id: row?.id ?? null, text, language })
    setBusy(null)
    if (!answer.data) { setWrong(answer.error); return }
    put(language, answer.data.text, { by: 'AI' })
    toast(`${answer.data.by} wrote it new. Read it, then save.`, 'success')
  }

  return (
    <div className={s.edit}>
      <div className={s.head}>
        <Input touch={touch} autoFocus={!row} data-autofocus={row ? undefined : ''} value={draft.name} maxLength={80} readOnly={!!held} onChange={(e) => onDraft((d) => ({ ...d, name: e.target.value }))} aria-label="Name" placeholder="Name of the answer" fieldClassName={s.title} />
        <ToolbarButton variant="boxed" tooltipAlign="end" icon={<Copy size={15} />} label="Copy the text" disabled={!text.trim()} onClick={() => void copy()} />
        {row ? <ToolbarButton variant="boxed" tooltipAlign="end" icon={<Trash2 size={15} />} label={held ?? 'Delete'} disabled={!!held} onClick={onDelete} /> : onCancel && <ToolbarButton variant="boxed" tooltipAlign="end" icon={<Trash2 size={15} />} label="Throw this new answer away" onClick={onCancel} />}
      </div>
      <SegmentedControl ariaLabel="Language" size="sm" touch={touch} value={language} onChange={(v) => setLanguage(v as MessageLanguage)} overflow="scroll" className={s.langs}
        options={LANGUAGES.map((l) => { const st = state(l); return { value: l, title: stateHelp(st, l), label: <span className={s.lang} data-bad={st === 'ok' ? undefined : ''}>{st !== 'ok' && <AlertTriangle size={10} aria-label={st === 'old' ? 'old' : 'missing'} />}{touch ? l.toUpperCase() : languageName(l)}</span> } })} />
      <Textarea ref={box} rows={8} honourRows value={text} readOnly={!!held} lang={language} maxLength={5000} onChange={(e) => put(language, e.target.value)} aria-label={`The ${languageName(language)} text`} placeholder={`No ${languageName(language)} text yet.`} />
      {state(language) === 'old' && <p className={s.note}>The words this was translated from have changed. <Button {...size} heldReason={held} onClick={() => put(language, text, { seen: true })}>It is still right</Button></p>}
      {english.trim() && <p className={s.en}><b>In English</b>{english}</p>}
      <div className={s.block}>
        <span className={s.label}>Fills itself in from the order</span>
        <div className={s.parts}>{CHAT_PARTS.map((part) => <TokenChip key={part} disabled={!!held} onSelect={() => insert(part)}>{partWords(part)}</TokenChip>)}</div>
        {byHand.length > 0 && <p className={s.quiet}>You fill in {byHand.map((part) => `{${part}}`).join(', ')} in the chat. It cannot be sent before.</p>}
      </div>
      <div className={s.pair}>
        <div className={s.block}><span className={s.label}>Type this in a chat</span><Input {...(touch ? { touch: true } : { size: 'sm' })} prefix="/" value={draft.shortcut} maxLength={20} readOnly={!!held} onChange={(e) => onDraft((d) => ({ ...d, shortcut: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }))} aria-label="Short word" fieldClassName={s.short} /></div>
        <div className={s.block}><span className={s.label}>Topic</span><Listbox size={touch ? 'md' : 'sm'} ariaLabel="Topic" disabled={!!held} value={draft.topic ?? NO_TOPIC} onChange={(v) => onDraft((d) => ({ ...d, topic: v === NO_TOPIC ? null : (v as MessageTopic) }))} width={160} options={[{ value: NO_TOPIC, label: 'No topic' }, ...(Object.keys(TOPIC_WORDS) as MessageTopic[]).map((id) => ({ value: id, label: TOPIC_WORDS[id].words }))]} /></div>
      </div>
      {row && <div className={s.block}>
        <span className={s.label}>Allowed on</span>
        <div className={s.parts}>{CHANNELS.filter((c) => !row.refusedBy.some((r) => r.channel === c)).map((c) => <ChannelMark key={c} channel={c} />)}</div>
        {row.refusedBy.map((r) => <span key={r.channel} className={s.why}><Lock size={13} aria-hidden />Not on {channelName(r.channel)}: {r.words}</span>)}
      </div>}
      {row && <div className={s.facts}><span>Used <b>{row.used30}</b> times in 30 days, {row.usedCount} in all</span><span>Last: <b>{row.lastUsedAt ? momentWords(row.lastUsedAt, now) : 'never'}</b></span></div>}
      <div className={s.foot}>
        <p className={s.wrong} role="alert">{wrong}</p>
        <Button {...size} heldReason={held ?? aiHeld ?? wait ?? (text.trim() ? null : 'Write a few words first.')} onClick={() => void write()}><Sparkles size={14} aria-hidden />Write with Claude</Button>
        <Button {...size} heldReason={held ?? aiHeld ?? wait ?? (from || text.trim() ? null : 'There are no words to translate.')} onClick={() => void translate()}><Languages size={14} aria-hidden />Translate</Button>
        <span className={s.grow} />
        <Button touch={touch} variant="primary" heldReason={held ?? wait ?? problem} onClick={() => void save()}>Save</Button>
      </div>
    </div>
  )
}
