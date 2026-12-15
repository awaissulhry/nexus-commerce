'use client'

/**
 * One exception card (boards F30 "Needs you", F35 every limit, F42 / F43 phone): the name (opens the exception window,
 * `?exception=<id>`), what stopped it, the limit meter, the checks, its 2–3 fixes (the blue one is Nexus's pick; each says
 * what it does and costs; 44 px on a phone), when Amazon's options end. The same card on Today and in All exceptions;
 * a fix is pressed through `useExceptionDecide` (the same call as the window's).
 */
import { AlertTriangle, Check, CheckCircle2, CircleHelp, X } from 'lucide-react'

import { Countdown } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { laterWords, type CardView, type FixView, type TodayCard } from '../today/todayModel'
import s from '../today/today.module.css'

export function ExceptionCard({ card, view, phone, timeZone, busy, error, done, onFix }: {
  card: TodayCard
  view: CardView
  phone: boolean
  timeZone: string
  busy: string | null
  error: string | null
  done: string | null
  /** A fix pressed (decide, or ask once for a BOOK fix). */
  onFix: (fix: FixView) => void
}) {
  const m = view.meter
  return (
    <article className={s.card} data-tone={view.tone} data-fba-exception={card.proposalId} aria-labelledby={`fba-ex-${card.proposalId}`}>
      <div className={s.rowTop}>
        <div className={s.titleBlock}>
          <Link id={`fba-ex-${card.proposalId}`} className={s.cardTitle} href={view.href}>{view.title}</Link>
          <span className={s.sub}>{view.sub}</span>
        </div>
        <Pill tone={view.tone} dot>{view.pill}</Pill>
      </div>
      <p className={s.flag}><AlertTriangle size={15} aria-hidden /> <span>{view.flag}</span></p>
      {m && (
        <StageBar
          variant="meter"
          size="sm"
          label={`${view.pill}: ${m.words}`}
          max={m.max}
          markers={[{ at: m.limit, label: m.limitLabel }]}
          segments={[{ id: 'value', label: view.pill, value: m.value, tone: 'bad' }]}
          wordsText={`${m.words} · ${m.over}`}
          words={<span className={s.meterWords}>{m.words} · <span className={s.danger}>{m.over}</span></span>}
        />
      )}
      {!phone && (view.chips.length > 0 || view.heldWords) && (
        <div className={s.chips} aria-label="Checks">
          {view.chips.map((c) => (
            <Tag key={c.code} tone={c.state === 'fail' ? 'danger' : 'warning'}>
              {c.state === 'fail' ? <X size={12} aria-label="Stopped:" /> : <CircleHelp size={12} aria-label="Not known:" />} {c.label}
            </Tag>
          ))}
          {view.heldWords && <Tag tone="neutral"><Check size={12} aria-hidden /> {view.heldWords}</Tag>}
        </div>
      )}
      {done ? (
        <p className={s.done} role="status"><CheckCircle2 size={14} aria-hidden /> {done}</p>
      ) : (
        <div className={s.fixes}>
          {view.fixes.map((f) => {
            const label = (
              <span className={s.fixLabel}>
                <span className={s.fixWords}>{f.words}</span>
                <span className={s.fixEffect}>{f.effect}</span>
              </span>
            )
            const variant = f.primary ? 'primary' : 'secondary'
            if (f.action.kind === 'link') return <Button key={f.id} variant={variant} wrap touch={phone} className={s.fix} asChild><Link href={f.action.href}>{label}</Link></Button>
            const held = f.action.kind === 'held' ? f.action.reason : busy ? 'Another pick is being saved…' : null
            return (
              <Button
                key={f.id}
                variant={variant}
                wrap
                touch={phone}
                className={s.fix}
                heldReason={held}
                aria-busy={busy === `${card.proposalId}:${f.id}` || undefined}
                onClick={() => onFix(f)}
              >
                {label}
              </Button>
            )
          })}
        </div>
      )}
      {error && <p className={s.error} role="alert">{error}</p>}
      {view.decided && !done && <p className={s.muted}>{view.decided}</p>}
      {!phone && (
        <p className={s.muted}>
          {view.expiry.at
            ? <>Options from Amazon end <Countdown to={view.expiry.at} label={(left) => `in ${left}`} /> ({new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(Date.parse(view.expiry.at))}). If nobody decides, the plan stays a draft; nothing is booked.</>
            : <>When Amazon’s options end: {view.expiry.later ? laterWords(view.expiry.later) : 'not known'}. If nobody decides, nothing is booked.</>}
        </p>
      )}
    </article>
  )
}
