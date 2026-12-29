'use client'

/**
 * Messages › Automatic — the words of one product in five languages. Left: the text with its parts to fill in, at the level
 * it comes from (this product, its type, all), and the rule check of every channel. Right: what a buyer of a real order
 * would read, filled by the server exactly as the engine does it. ↑ ↓ go to the next product; nothing is saved without a press.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bot, CheckCircle2, Languages, Lock, Send, Sparkles } from 'lucide-react'
import { languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { PARTS_OF_KIND, RULE_KIND_WORDS, RULE_PART_WORDS, type PreviewView, type RuleKind, type TextLevel, type TextsRow, type TextWindowView } from '@nexus/shared/messages'
import { Listbox, Thumbnail, useToast } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, SegmentedControl, Skeleton, Textarea, Toggle, TokenChip } from '@/design-system/primitives'
import { get, send } from '../../_lib/api'
import { momentWords } from '../../_lib/timeWords'
import { ChannelMark } from '../../_parts/ChannelMark'
import { hasDrafts, LANGUAGES, putPart, savesOf, shownText, sourceLanguage, startLevel, type Draft, type Drafts } from './automaticModel'
import { auto } from './useAutomatic'
import s from './textWindow.module.css'

const NONE = { value: '', label: 'An example' }

export interface TextWindowProps {
  ruleId: string
  kind: RuleKind
  /** The message goes to buyers by itself now: a change of its words ends that. */
  alone?: boolean
  rows: readonly TextsRow[]
  /** The place on show: "" = the general text. */
  current: string
  now: Date
  held: string | null
  aiHeld: string | null
  narrow: boolean
  onGo: (targetId: string) => void
  onClose: () => void
  /** A save can give the rule its real id. */
  onSaved: (ruleId: string) => Promise<void>
}

export function TextWindow({ ruleId, kind, alone, rows, current, now, held, aiHeld, narrow, onGo, onClose, onSaved }: TextWindowProps) {
  const { toast } = useToast()
  const row = rows.find((r) => r.targetId === current) ?? rows[0]
  const [view, setView] = useState<TextWindowView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [language, setLanguage] = useState<MessageLanguage>('it')
  const [level, setLevel] = useState<TextLevel>('ALL')
  const [drafts, setDrafts] = useState<Drafts>({})
  const [orderId, setOrderId] = useState('')
  const [seen, setSeen] = useState<{ view: PreviewView | null; error: string | null }>({ view: null, error: null })
  const [busy, setBusy] = useState<string | null>(null)
  /** What went wrong at the last press: in the foot until the next one, not in a note that lies over the buttons. */
  const [wrong, setWrong] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const turn = useRef(0)
  const place = current ? { level: 'LINE', targetId: current } : { level: 'ALL', targetId: '' }

  const read = useCallback(async () => {
    const mine = ++turn.current
    const answer = await get<TextWindowView>(auto.texts(ruleId, current ? { level: 'LINE', targetId: current } : { level: 'ALL', targetId: '' }))
    if (mine !== turn.current) return
    setError(answer.error)
    if (answer.data) { setView(answer.data); setOrderId((was) => (answer.data.orders.some((o) => o.id === was) ? was : answer.data.orders[0]?.id ?? '')) }
  }, [ruleId, current])
  useEffect(() => { setView(null); setDrafts({}); setWrong(null); void read() }, [read])
  // Another product, or another language: the box opens where its words stand.
  useEffect(() => { if (view) setLevel(startLevel(view.levels, language)) }, [view, language])

  const levels = view?.levels ?? []
  const at = levels.find((l) => l.level === level)
  const shown = view ? shownText(levels, drafts, level, language) : { text: '', level: null, own: false, old: false }
  const draft = drafts[level]?.[language]
  const value = draft ? draft.text : shown.text
  // Only the English of the same place says the same as these words.
  const inEnglish = view && language !== 'en' ? shownText(levels, drafts, level, 'en') : null
  const english = inEnglish && inEnglish.level === (draft ? level : shown.level) ? inEnglish.text : ''
  const put = useCallback((text: string, more: Partial<Draft> = {}, to: MessageLanguage = language) => setDrafts((was) => ({ ...was, [level]: { ...was[level], [to]: { text, by: 'PERSON', fromLanguage: null, ...more } } })), [level, language])

  // What the buyer reads: asked again a moment after the last key.
  useEffect(() => {
    if (!view) return
    let gone = false
    const timer = window.setTimeout(() => {
      void send<PreviewView>('POST', auto.preview, { ruleId, ...place, orderId: orderId || null, language, text: value, textEn: english || null }).then((answer) => { if (!gone) setSeen((was) => ({ view: answer.data ?? was.view, error: answer.error })) })
    }, 350)
    return () => { gone = true; window.clearTimeout(timer) }
  }, [view, ruleId, current, orderId, language, value, english]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (then: 'close' | 'next') => {
    setBusy('save'); setWrong(null)
    let id = ruleId
    for (const one of savesOf(levels, drafts)) {
      const answer = await send<{ ruleId: string }>('PUT', auto.texts(id), one)
      if (!answer.data) {
        setBusy(null)
        setWrong(`Not saved. ${answer.error}`)
        if (answer.code === 'VERSION') { setDrafts({}); await read() }
        return
      }
      id = answer.data.ruleId
    }
    await onSaved(id)
    setBusy(null)
    toast(`Saved: ${row.name}`, 'success')
    const i = rows.indexOf(row)
    if (then === 'close') onClose()
    else onGo(rows[(i + 1) % rows.length].targetId)
  }
  const never = async (next: boolean) => {
    setBusy('never'); setWrong(null)
    const answer = await send<{ ruleId: string }>('PUT', auto.texts(ruleId), { level: 'LINE', targetId: current, texts: {}, never: next })
    if (answer.data) { await onSaved(answer.data.ruleId); await read(); toast(next ? `Nexus never asks about ${row.name}.` : `Nexus may ask about ${row.name} again.`, 'success') } else setWrong(answer.error)
    setBusy(null)
  }
  const from = view ? sourceLanguage(levels, drafts, level, language === 'it' ? undefined : language) : null
  const translate = async () => {
    if (!from) return
    const source = shownText(levels, drafts, level, from).text
    // On the language the others come from, all that is missing or old is written; else this one language.
    const into = from === language ? LANGUAGES.filter((l) => { const t = shownText(levels, drafts, level, l); return l !== from && (!t.text || t.old || (shown.own && !t.own)) }) : [language]
    if (!into.length) { toast('All languages are there.', 'info'); return }
    setBusy('ai'); setWrong(null)
    let done = 0
    for (const to of into) {
      const answer = await send<{ text: string }>('POST', auto.translate, { ruleId, text: source, from, to })
      if (!answer.data) { setWrong(`${languageName(to)}: ${answer.error}`); break }
      put(answer.data.text, { by: 'AI', fromLanguage: from }, to)
      done++
    }
    setBusy(null)
    if (done) toast(`${done === 1 ? languageName(into[0]) : `${done} languages`} written. Read ${done === 1 ? 'it' : 'them'}, then save.`, 'success')
  }
  const write = async () => {
    setBusy('ai'); setWrong(null)
    const answer = await send<{ text: string; by: string }>('POST', auto.write(ruleId), { language, text: value, product: current ? row.name : '' })
    setBusy(null)
    if (!answer.data) { setWrong(answer.error); return }
    put(answer.data.text, { by: 'AI' })
    toast(`${answer.data.by} wrote a text. Read it, then save.`, 'success')
  }
  const test = async () => {
    setBusy('mail'); setWrong(null)
    const answer = await send<{ to: string }>('POST', auto.testMail, { ruleId, ...place, orderId: orderId || null, language, text: value, textEn: english || null })
    setBusy(null)
    if (answer.data) toast(`The test is on its way to ${answer.data.to}. No buyer got it.`, 'success'); else setWrong(answer.error)
  }
  const insert = (part: string) => {
    const next = putPart(value, box.current?.selectionStart ?? value.length, part)
    put(next.text)
    window.requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(next.cursor, next.cursor) })
  }

  const order = view?.orders.find((o) => o.id === orderId) ?? null
  const changed = hasDrafts(drafts)
  const wait = busy ? 'One moment…' : null
  const size = narrow ? { touch: true } : { size: 'sm' as const }
  const levelName = at?.name.toLowerCase() ?? ''
  const checks = value.trim() ? seen.view?.checks ?? [] : []

  return (
    <DetailModal open onClose={onClose} fixedHeight loading={!view && !error} loadingBody={<div role="status" aria-label="The text is being read"><Skeleton height={380} radius={12} /></div>} error={!view ? error ?? undefined : undefined} onRetry={() => void read()}
      title={<span className={s.title}>{row.image && <Thumbnail src={row.image} size="grid" alt="" />}{row.name}</span>}
      subtitle={<>{RULE_KIND_WORDS[kind]} · {row.sub}{alone && '. It goes by itself now: with new words it writes drafts again, until an owner says yes'}</>}
      nav={{ ids: rows.map((r) => r.targetId || 'general'), current: current || 'general', onGo: (id: string) => { if (changed) toast('The words of the last product were not saved.', 'warning'); onGo(id === 'general' ? '' : id) }, noun: 'text' }}
      footer={(
        <div className={s.foot}>
          <p className={s.wrong} role="alert">{wrong}</p>
          <Button touch={narrow} heldReason={held ?? wait ?? (value.trim() ? null : 'Write the text first.')} onClick={() => void test()}><Send size={14} aria-hidden />Send a test to me</Button>
          {at?.changedAt && <span className={s.changed}>Last change: {momentWords(at.changedAt, now)}{at.changedBy ? `, ${at.changedBy}` : ''}</span>}
          <span className={s.grow} />
          <Button touch={narrow} onClick={onClose}>Cancel</Button>
          <Button touch={narrow} heldReason={held ?? wait ?? (changed ? null : 'Nothing is changed.')} onClick={() => void save('next')}>Save and next</Button>
          <Button touch={narrow} variant="primary" heldReason={held ?? wait ?? (changed ? null : 'Nothing is changed.')} onClick={() => void save('close')}>Save</Button>
        </div>
      )}
    >
      <div className={s.body}>
        <div className={s.edit}>
          <div className={s.row}>
            <SegmentedControl ariaLabel="Language" size="sm" touch={narrow} value={language} onChange={(v) => setLanguage(v as MessageLanguage)} overflow="scroll"
              options={LANGUAGES.map((l) => { const t = view ? shownText(levels, drafts, levels[0].level, l) : null; const bad = !!t && (!t.text || t.old); return { value: l, title: bad ? `${languageName(l)}: ${t!.text ? 'old' : 'missing'}` : languageName(l), label: <span className={s.lang} data-bad={bad ? '' : undefined}>{bad && <AlertTriangle size={12} aria-label={t!.text ? 'old' : 'missing'} />}{narrow ? l.toUpperCase() : languageName(l)}</span> } })} />
          </div>
          {levels.length > 1 && (
            <div className={s.row}>
              <span className={s.label}>Text comes from</span>
              <SegmentedControl ariaLabel="Where the text comes from" size="sm" touch={narrow} overflow="scroll" value={level} onChange={(v) => setLevel(v as TextLevel)} options={levels.map((l) => ({ value: l.level, label: l.name }))} />
            </div>
          )}
          <Textarea ref={box} rows={7} honourRows value={value} readOnly={!!held} lang={language} maxLength={2000} onChange={(e) => put(e.target.value)} aria-label={`The ${languageName(language)} text`} placeholder={`No ${languageName(language)} text yet.`} />
          {shown.old && <p className={s.note} data-warn="">The words this was translated from have changed. <Button {...size} heldReason={held} onClick={() => put(value, { seen: true })}>It is still right</Button></p>}
          {draft === undefined && !shown.own && shown.text ? <p className={s.note}>These are the words of “{levels.find((l) => l.level === shown.level)?.name}”. Change them here, and only {levelName} gets the new ones.</p>
            : level !== levels[0]?.level ? <p className={s.note} data-warn={draft ? '' : undefined}>{level === 'ALL' ? 'These words count for every product without own words.' : `These words count for ${levelName}.`} {!held && <Button {...size} variant="quiet" onClick={() => setLevel(levels[0].level)}>Own words for this product</Button>}</p>
              : shown.own && level !== 'ALL' && !held ? <p className={s.note}><Button {...size} variant="quiet" onClick={() => setDrafts((was) => ({ ...was, [level]: { ...was[level], [language]: null } }))}>Take these own words away</Button></p> : null}
          <div className={s.parts}><span className={s.label}>Put in</span>{PARTS_OF_KIND[kind].map((part) => <TokenChip key={part} disabled={!!held} onSelect={() => insert(part)}>{RULE_PART_WORDS[part]}</TokenChip>)}</div>
          <div className={s.row}>
            <Button {...size} heldReason={held ?? aiHeld ?? wait} onClick={() => void write()}><Sparkles size={14} aria-hidden />Write with Claude</Button>
            <Button {...size} heldReason={held ?? aiHeld ?? wait ?? (from ? null : 'There are no words to translate.')} onClick={() => void translate()}><Languages size={14} aria-hidden />Translate from {languageName(from ?? 'it')}</Button>
          </div>
          <div className={s.checks} role="status">
            {!value.trim() && <div data-bad=""><AlertTriangle size={14} aria-hidden /><span>No words</span><span>Nexus asks nobody in {languageName(language)}.</span></div>}
            {checks.map((c) => { const lock = !c.ok && c.channel === 'ETSY'; return <div key={c.channel} data-bad={c.ok || lock ? undefined : ''} data-lock={lock ? '' : undefined}>{c.ok ? <CheckCircle2 size={14} aria-hidden /> : lock ? <Lock size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}<ChannelMark channel={c.channel} /><span>{c.words}</span></div> })}
          </div>
          {current && view && <label className={s.never}><Toggle size="sm" checked={levels[0].never} disabled={!!held || !!busy} onChange={(next) => void never(next)} aria-label={`Never ask about ${row.name}`} />Never ask about this product</label>}
        </div>
        <div className={s.see}>
          <div className={s.row}><span className={s.label}>What the buyer reads</span><span className={s.grow} /><Listbox size={narrow ? 'md' : 'sm'} ariaLabel="Show it for this order" value={orderId} onChange={setOrderId} width={226} options={view?.orders.length ? [...view.orders.map((o) => ({ value: o.id, label: o.words })), NONE] : [NONE]} /></div>
          <div className={s.phone} data-old={seen.error ? '' : undefined}>
            <div className={s.from}><Bot size={14} aria-hidden /><b>{seen.view?.shop ?? 'Your shop'}</b>{order && <ChannelMark channel={order.channel} market={order.market} />}</div>
            {value.trim() ? <div className={s.bubble} lang={language}>{seen.view?.text ?? '…'}</div> : <div className={s.nothing}>Nothing: there is no {languageName(language)} text yet.</div>}
            {!!seen.view?.missing.length && value.trim() && <p className={s.note} data-warn="">This order cannot fill {seen.view.missing.map((part) => `{${part}}`).join(', ')}: then nothing is sent.</p>}
            {language !== 'en' && value.trim() && (english ? seen.view?.textEn && <div className={s.english}><b>In English</b>{seen.view.textEn}</div> : <p className={s.note}>These words have no English yet.</p>)}
            {seen.error && <p className={s.note} role="alert">{seen.error}</p>}
          </div>
          {current && view && (
            <dl className={s.facts}>
              <div><dt>Sent, 30 days</dt><dd>{view.numbers.sent}</dd></div>
              {view.numbers.changed !== null && <div><dt>Other size</dt><dd>{view.numbers.changed}</dd></div>}
              {kind === 'SIZE_CHECK' && <div><dt>Wrong-size returns</dt><dd data-unknown={view.numbers.before === null && view.numbers.after === null ? '' : undefined}>{view.numbers.before === null && view.numbers.after === null ? 'Not known yet' : `${view.numbers.before === null ? 'Not known' : `${view.numbers.before} %`}${view.numbers.after === null ? ' until now' : ` → ${view.numbers.after} %`}`}</dd></div>}
            </dl>
          )}
        </div>
      </div>
    </DetailModal>
  )
}
