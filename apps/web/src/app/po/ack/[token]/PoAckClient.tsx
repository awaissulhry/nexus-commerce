'use client'

/**
 * What a supplier opens from our mail: the order with its sizes, the day, and three answers: yes, another day, no. No sign-in.
 * Phone first; in their language, with the English line below. The page never shows our stock, our sales or our prices, and it
 * always says what is so now: after an answer, when the order changed, when it was cancelled, when the link is too old.
 */
import { useEffect, useRef, useState } from 'react'
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/components.css'
import { CalendarDays, Check, CircleCheck, CircleX, Clock, Download, MapPin, PackageCheck, RotateCw, Unlink, X } from 'lucide-react'
import { Banner, DateField, Field, useNarrow } from '@/design-system/components'
import { PortalActionBar } from '@/design-system/patterns/PortalActionBar'
import { Button, Input, SegmentedControl, Spinner, Textarea } from '@/design-system/primitives'
import { PublicEnd, PublicLine, PublicSheet } from '../../_public/PublicOrder'
import type { PublicOrderBody } from '../../_public/publicTypes'
import { countWords, dayWords, LANGUAGES, localeOf, moneyWords, publicLang, reasonForBuyer, WORDS, type PublicLang, type WordKey } from '../../_public/publicWords'
import { usePublicLink, type Answered } from '../../_public/usePublicLink'
import s from '../../_public/publicOrder.module.css'

type Panel = 'date' | 'decline' | 'answers' | null

export default function PoAckClient({ token, lang: asked }: { token: string; lang?: string }) {
  const narrow = useNarrow()
  const link = usePublicLink<PublicOrderBody>('ack', token)
  const o = link.body
  const [picked, setPicked] = useState<PublicLang | null>(asked ? publicLang(asked) : null)
  const [panel, setPanel] = useState<Panel>(null)
  const [date, setDate] = useState<string | null>(null)
  const [reference, setReference] = useState<string | null>(null)
  const [why, setWhy] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<WordKey | null>(null)
  const [fresh, setFresh] = useState<'sent' | 'asked' | null>(null)
  const lang = picked ?? publicLang(o?.language)
  const t = WORDS[lang]
  const company = o?.company.name ?? t.buyer
  const say = (key: WordKey, of = t) => of[key].replace('{company}', o?.company.name ?? of.buyer)
  /** The English line under Italian and Chinese. */
  const also = (key: WordKey) => (lang === 'en' ? null : <span className={s.also} lang="en">{say(key, WORDS.en)}</span>)
  const both = (key: WordKey) => <>{say(key)}{also(key)}</>

  // The page tells once that it is open. (A mail scanner that follows the link runs no page.)
  const told = useRef(false)
  useEffect(() => {
    if (!o || told.current) return
    told.current = true
    void fetch(`${link.base}/opened`, { method: 'POST' }).catch(() => undefined)
  }, [o, link.base])

  const speak = (next: PublicLang) => {
    setPicked(next)
    const url = new URL(window.location.href); url.searchParams.set('lang', next)
    window.history.replaceState(window.history.state, '', url)
  }
  const switcher = <SegmentedControl size="sm" touch={narrow} ariaLabel="Language" value={lang} onChange={(v) => speak(publicLang(v))} options={[...LANGUAGES]} />
  const sheetLang = localeOf(lang)

  if (!o) {
    return (
      <PublicSheet company={null} aside={switcher} lang={sheetLang}>
        {link.fail
          ? <PublicEnd icon={<Unlink size={40} className={s.warn} aria-hidden />} title={both(link.fail === 'unknown' ? 'unknown' : 'loadFailed')} words={t[link.fail === 'unknown' ? 'unknownSub' : 'loadFailedSub']}>
              {link.fail === 'load' && <Button size="lg" touch onClick={() => void link.load()}><RotateCw size={16} aria-hidden /> {t.again}</Button>}
            </PublicEnd>
          : <div className={s.reading}><Spinner /></div>}
      </PublicSheet>
    )
  }

  const answered = (a: Answered) => {
    if (a.code === 'BUSY') return
    if (a.ok) { setPanel(null); setProblem(null); return }
    // FAILED = no network, or our fault: pressing again can help. Every other code is an answer.
    setProblem(a.code === 'ARRIVED' || a.code === 'ON_THE_WAY' ? 'moving' : a.code && a.code !== 'FAILED' ? 'refused' : 'notSaved')
    if (['CANCELLED', 'LINK_REPLACED', 'LINK_ENDED', 'ARRIVED'].includes(a.code ?? '')) { setPanel(null); if (a.code !== 'ARRIVED') setProblem(null) } // the page now says what is so
  }
  const askedDay = o.expectedDeliveryDate?.slice(0, 10) ?? ''
  const day = date ?? o.supplierConfirmedDeliveryDate?.slice(0, 10) ?? askedDay
  const theirRef = reference ?? o.theirNumber ?? ''
  const yes = async (on: string | null) => answered(await link.send('confirm', { ...(on ? { confirmedDeliveryDate: on } : {}), ...(theirRef.trim() ? { reference: theirRef.trim() } : {}) }))
  const no = async () => { if (why != null) answered(await link.send('decline', { reason: reasonForBuyer(why, note) })) }
  const newLink = async () => { const a = await link.send('new-link'); if (a.ok) setFresh(a.body.mailed === true ? 'sent' : 'asked'); else answered(a) }
  const open = (next: Panel) => { setProblem(null); setPanel(next) }

  const closed = o.state === 'expired' || o.state === 'replaced'
  const waits = o.state === 'ask' || o.state === 'changed'
  const asking = panel === null ? waits : panel === 'answers'
  const yesLabel = askedDay ? `${t.yes} ${dayWords(askedDay, lang, false)}` : t.yes
  // Without a day in the order, the yes needs one: the same panel asks for it.
  const sayYes = () => (askedDay ? void yes(askedDay) : open('date'))
  const yesButton = <Button key="yes" variant="primary" size="lg" touch className={narrow ? s.barYes : s.big} heldReason={link.busy ? `${t.yes}…` : null} onClick={sayYes}>{link.busy === 'confirm' ? <Spinner size={16} /> : <Check size={16} aria-hidden />} {yesLabel}</Button>
  const otherButton = <Button key="other" size={narrow ? undefined : 'lg'} touch onClick={() => open('date')}>{!narrow && <CalendarDays size={16} aria-hidden />} {t.other}</Button>
  const noButton = <Button key="no" size={narrow ? undefined : 'lg'} touch onClick={() => open('decline')}>{!narrow && <X size={16} aria-hidden />} {t.no}</Button>
  const place = o.deliverTo
  const address = place && (place.city || place.country) ? place.lines.filter((l) => l !== place.country && l !== place.city) : []
  const questions = o.company.email ? <p className={s.sub}>{t.questions} <a href={`mailto:${o.company.email}`} className="nds-cell-title-link">{o.company.email}</a></p> : null

  return (
    <PublicSheet company={o.company} aside={switcher} lang={sheetLang}>
      <div className={s.title}>
        <div><p className={s.kicker}>{both('hello')}</p><h1>{o.poNumber}</h1>{o.supplier && <p className={s.sub}>{o.supplier.name}</p>}</div>
        {o.pdfHref && <Button touch={narrow} asChild><a href={`${link.base}/order.pdf`} target="_blank" rel="noreferrer"><Download size={14} aria-hidden /> {t.pdf}</a></Button>}
      </div>

      {o.state === 'changed' && panel === null && <Banner variant="warning" title={say('changed')}>{also('changed')}</Banner>}
      {problem && !(narrow && asking && o.canAnswer) && <Banner variant="danger" title={say(problem)}>{also(problem)}</Banner>}

      {panel === 'date' && (
        <section className={s.panel} aria-label={t.askDate}>
          <h2>{both('askDate')}</h2>
          <DateField size="md" className={s.touchDate} labels={{ weekdays: t.weekdays, previousMonth: t.lastMonth, nextMonth: t.nextMonth }} value={day} onChange={(v) => setDate(v ?? '')} clearable={false} locale={localeOf(lang)} min={new Date().toISOString().slice(0, 10)} ariaLabel={t.askDate} />
          <Field label={t.ref}><Input touch value={theirRef} maxLength={80} onChange={(e) => setReference(e.target.value)} /></Field>
          <div className={s.actions}>
            <Button variant="primary" size="lg" touch className={s.big} heldReason={!day ? t.pickDate : link.busy ? `${t.yes}…` : null} onClick={() => void yes(day)}>{link.busy ? <Spinner size={16} /> : <Check size={16} aria-hidden />} {t.sendDate}</Button>
            <Button size="lg" touch onClick={() => open(waits ? null : 'answers')}>{t.back}</Button>
          </div>
        </section>
      )}
      {panel === 'decline' && (
        <section className={s.panel} aria-label={t.why}>
          <h2>{both('why')}</h2>
          <div className={s.reasons} role="group" aria-label={t.why}>
            {t.reasons.map((r, i) => <Button key={r} size="lg" touch aria-pressed={why === i} variant={why === i ? 'primary' : 'secondary'} onClick={() => setWhy(i)}>{r}</Button>)}
          </div>
          <Textarea rows={2} className={s.reasonNote} aria-label={t.note} placeholder={t.note} maxLength={400} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className={s.actions}>
            <Button variant="danger" size="lg" touch className={s.big} heldReason={why == null ? t.why : link.busy ? `${t.sendNo}…` : null} onClick={() => void no()}>{link.busy && <Spinner size={16} />}{t.sendNo}</Button>
            <Button size="lg" touch onClick={() => open(waits ? null : 'answers')}>{t.back}</Button>
          </div>
        </section>
      )}

      {panel === null && (o.state === 'confirmed' || o.state === 'new_date') && (
        <PublicEnd icon={<CircleCheck size={40} className={s.good} aria-hidden />} title={both(o.state === 'confirmed' ? 'thanks' : 'newDate')} words={say('sees')}>
          {o.supplierConfirmedDeliveryDate && <p><b>{t.yourDate}: {dayWords(o.supplierConfirmedDeliveryDate, lang)}</b></p>}
          {o.canAnswer && <Button size="lg" touch onClick={() => open('answers')}>{t.change}</Button>}
        </PublicEnd>
      )}
      {panel === null && o.state === 'declined' && (
        <PublicEnd icon={<CircleX size={40} className={s.bad} aria-hidden />} title={both('noDone')} words={say('noSub')}>
          {o.canAnswer && <Button size="lg" touch onClick={() => open('answers')}>{t.change}</Button>}
        </PublicEnd>
      )}
      {o.state === 'cancelled' && <PublicEnd icon={<CircleX size={40} className={s.bad} aria-hidden />} title={both('cancelled')} words={<>{say('cancelledSub')}{also('cancelledSub')}</>}>{questions}</PublicEnd>}
      {o.state === 'received' && <PublicEnd icon={<PackageCheck size={40} className={s.good} aria-hidden />} title={both('received')} words={say('receivedSub')}>{questions}</PublicEnd>}
      {closed && (
        <PublicEnd icon={<Clock size={40} className={s.warn} aria-hidden />} title={both(fresh === 'sent' ? 'freshSent' : fresh === 'asked' || o.linkAsked ? 'freshAsked' : o.state === 'expired' ? 'old' : 'replaced')}
          words={fresh || o.linkAsked ? null : o.state === 'expired' && o.canAskNewLink ? t.oldSub : o.state === 'expired' ? t.unknownSub : t.replacedSub}>
          {o.canAskNewLink && !fresh && !o.linkAsked && <Button variant={o.state === 'expired' ? 'primary' : 'secondary'} size="lg" touch heldReason={link.busy ? `${t.fresh}…` : null} onClick={() => void newLink()}>{link.busy && <Spinner size={16} />}{t.fresh}</Button>}
          {questions}
        </PublicEnd>
      )}

      {!closed && o.groups && (
        <>
          <dl className={s.facts}>
            <div><dt><CalendarDays size={14} aria-hidden /> {both('by')}</dt><dd>{o.expectedDeliveryDate ? dayWords(o.expectedDeliveryDate, lang) : t.notSet}</dd></div>
            <div><dt><MapPin size={14} aria-hidden /> {both('to')}</dt><dd>{place ? [place.city, place.country].filter(Boolean).join(', ') || place.lines[0] : t.notSet}{address.length > 0 && <span className={s.address}>{address.join(', ')}</span>}</dd></div>
            {o.payment && <div><dt>{both('pay')}</dt><dd>{o.payment}</dd></div>}
          </dl>
          {o.groups.map((g) => <PublicLine key={g.key} group={g} currency={o.currencyCode} words={t} lang={lang} />)}
          <p className={s.total}><span>{t.total} · {countWords(o.pieces ?? 0, lang)} {o.pieces === 1 ? t.piece : t.pieces}</span><b>{o.totalCents === null ? t.notKnown : moneyWords(o.totalCents, o.currencyCode, lang)}</b></p>
          {o.notes && <p className={s.note}><b>{t.note}:</b> {o.notes}</p>}
        </>
      )}

      {asking && o.canAnswer && (narrow
        ? <PortalActionBar aboveBottomBar={false} className={s.bar} label={company} note={problem && <span role="alert" className={s.barProblem}>{say(problem)}{also(problem)}</span>} secondary={<>{otherButton}{noButton}{yesButton}</>} />
        : <div className={s.actions}>{yesButton}{otherButton}{noButton}</div>)}
    </PublicSheet>
  )
}
