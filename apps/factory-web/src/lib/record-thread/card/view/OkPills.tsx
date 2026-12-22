'use client'

import { Check, Clock } from 'lucide-react'
import { useT } from '../../../i18n/provider'

/** What people said under a message with one tap ("OK · 3", "Later · 1"), and what the reader said. */
export interface MessageOks {
  readonly ok: number
  readonly later: number
  readonly mine: 'OK' | 'LATER' | null
  /** Who of them the reader reads by name. */
  readonly who?: readonly string[] | undefined
}

/**
 * One tap says "OK" under a message ("I read it, I do it"), one more tap takes it back; no reading is recorded, only who pressed. The newest message of the
 * other side offers it by itself (`offer`); any other has it in its tools.
 */
export function OkPills({ oks, offer, onSay }: { oks: MessageOks | null; offer: boolean; onSay?: ((word: 'OK' | 'LATER' | null) => void) | undefined }) {
  const t = useT('record-thread-card')
  const pill = (word: 'OK' | 'LATER', count: number) => {
    const name = t(word === 'OK' ? 'oks.ok' : 'oks.later')
    const mine = oks?.mine === word
    const who = oks?.who ?? []
    const more = (oks?.ok ?? 0) + (oks?.later ?? 0) - who.length
    // By name only where one word was said: two words and one list of names would mix who said which.
    const names = who.length > 0 && (oks?.ok === 0 || oks?.later === 0) ? (more > 0 ? t('oks.whoMore', { word: name, names: who.join(', '), count: more }) : t('oks.who', { word: name, names: who.join(', ') })) : t('oks.counted', { count, word: name })
    const label = mine ? `${t('oks.saidWord', { word: name })} · ${names}` : names
    const inside = (
      <>
        {word === 'OK' ? <Check size={12} aria-hidden /> : <Clock size={12} aria-hidden />}
        {count > 1 ? t('oks.count', { word: name, count }) : name}
      </>
    )
    return onSay ? (
      <button key={word} type="button" className={`fw-rt-ok is-${word.toLowerCase()}`} aria-pressed={mine} aria-label={label} title={names} onClick={() => onSay(mine ? null : word)}>
        {inside}
      </button>
    ) : (
      <span key={word} className={`fw-rt-ok is-${word.toLowerCase()}`} role="img" aria-label={names} title={names}>
        {inside}
      </span>
    )
  }
  const shown = [oks && oks.ok > 0 ? pill('OK', oks.ok) : null, oks && oks.later > 0 ? pill('LATER', oks.later) : null].filter(Boolean)
  const offered =
    offer && onSay && !oks?.mine && !(oks && oks.ok > 0) ? (
      <button key="offer" type="button" className="fw-rt-ok is-offer" aria-label={t('oks.say')} title={t('oks.say')} onClick={() => onSay('OK')}>
        <Check size={12} aria-hidden />
        {t('oks.ok')}
      </button>
    ) : null
  return shown.length > 0 || offered ? (
    <span className="fw-rt-oks">
      {shown}
      {offered}
    </span>
  ) : null
}
