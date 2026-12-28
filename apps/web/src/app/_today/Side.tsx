'use client'

/** The numbers beside the list: sales by the one definition of Insights, one line for each channel account, and what the next seven days bring. */
import { useState, type ReactNode } from 'react'
import type { TodayChannel, TodaySales } from '@nexus/shared/today'
import { DayBars } from '@/design-system/charts/day-bars'
import { Card } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useMayOpen } from '@/lib/auth/use-may-open'
import { useProfileScope } from '@/app/_shared/ProfileScope'
import { Hidden } from '../_shared/hidden/Hidden'
import Link from '@/lib/workspaces/Link'
import type { Read } from '../insights/_lib/useAnswer'
import { clockAt } from '../messages/_lib/timeWords'
import { plural } from '../orders/_lib/words'
import { dayWords, euros, weekday } from './days'
import { ReportsWindow } from './ReportsWindow'
import { bestDay, nextDays, profitWords, saleNumbers, type CalendarAnswer } from './words'
import s from './today.module.css'

export type Reading<T> = Read<T> & { again: () => void }
/** A link stands there only when this person may open its page. */
export function Head({ title, link, more }: { title: string; link?: { label: string; href: string }; more?: ReactNode }) {
  const mayOpen = useMayOpen()
  return <div className={s.head}><h2>{title}</h2>{more}{link && mayOpen(link.href) && <Button asChild size="xs" variant="link" inline className={s.tap}><Link href={link.href}>{link.label}</Link></Button>}</div>
}
/** What a part says while it is read, when it could not be read, and when this person may not see it. Never a 0. */
export function Unread({ read, rows, narrow }: { read: Reading<unknown>; rows: number; narrow: boolean }): ReactNode {
  if (!read.error) return <div className={s.grey} aria-busy="true">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={26} />)}</div>
  if (read.noRight) return <p className={s.note}>You do not have the right to see this. Ask an owner.</p>
  return <p className={s.note}>Not read. {read.error} <Button size={narrow ? 'md' : 'xs'} touch={narrow} onClick={read.again}>Read again</Button></p>
}

/** How long a sum is for its box: it is never broken in two, a long one is written smaller. */
const longSum = (sum: string, narrow: boolean) => (sum.length > (narrow ? 12 : 13) ? 'very' : sum.length > (narrow ? 9 : 11) || undefined)

export function Sales({ read, narrow }: { read: Reading<TodaySales>; narrow: boolean }) {
  const sales = read.data
  const profit = sales && profitWords(sales)
  const clock = sales ? clockAt(sales.readAt, sales.timeZone) : ''
  const noCost = !sales?.withoutCost ? null : sales.withoutCost === 1 ? '1 size has no cost' : `${sales.withoutCost} sizes have no cost`
  const [mail, setMail] = useState(false)
  const mayOpen = useMayOpen()
  return (
    <Card>
      <Head title="Sales, without VAT" more={<Button size="xs" variant="link" inline className={`${s.pushed} ${s.tap}`} onClick={() => setMail(true)}>By e-mail or PDF</Button>} link={{ label: 'Open Insights', href: '/insights' }} />
      {!sales || !profit ? <Unread read={read} rows={5} narrow={narrow} /> : (
        <>
          <div className={s.sales}>
            {saleNumbers(sales, clock).map((one) => (
              <div key={one.id} className={s.sale}>
                <span className={s.saleNote}><b>{one.name}</b> · {one.orders}</span>
                <span className={s.saleValue} data-long={longSum(one.value, narrow)}>{one.value}</span>
                {one.delta ? <span className={s.delta} data-up={one.delta.up}>{one.delta.words}</span> : <span className={s.muted}>Nothing to compare with</span>}
              </div>
            ))}
            <div className={s.sale}>
              <span className={s.saleNote}><b>{profit.name}</b>{profit.note && ` · ${profit.note}`}</span>
              <span className={s.saleValue} data-long={longSum(profit.value ?? '', narrow)}>{profit.value ?? (sales.seesMoney ? 'Not known' : <Hidden />)}</span>
              {!sales.seesMoney ? <span className={s.muted}>You need the right to see money</span>
                : noCost ? mayOpen('/insights') ? <Button asChild size="xs" variant="link" inline className={s.tap}><Link href="/insights/profit?show=nocost&amp;period=month">{noCost}</Link></Button> : <span className={s.muted}>{noCost}</span>
                  : <span className={s.muted}>{profit.value === null ? 'No sold size has a cost yet' : 'Every size has a cost'}</span>}
            </div>
          </div>
          <div className={s.chart}>
            <DayBars label="Sales per day, the last 14 days" height={32} start={`${weekday(sales.days[0].day)} ${dayWords(sales.days[0].day)}`} end={`Today, until ${clock}`} labels={{ idle: bestDay(sales.days) ?? 'No sale in 14 days', idleTouch: bestDay(sales.days) ?? 'No sale in 14 days' }}
              days={sales.days.map((one, i) => ({ id: one.day, value: one.sales, label: `${i === sales.days.length - 1 ? 'Today' : `${weekday(one.day)} ${dayWords(one.day)}`}: ${euros(one.sales)}, ${plural(one.orders, 'order')}` }))} />
          </div>
        </>
      )}
      {mail && <ReportsWindow onClose={() => setMail(false)} />}
    </Card>
  )
}

export function Strip({ read }: { read: Reading<TodaySales> }) {
  if (!read.data) return read.error ? null : <Skeleton height={76} radius={12} />
  return (
    <div className={s.strip}>
      {saleNumbers(read.data, clockAt(read.data.readAt, read.data.timeZone)).map((one) => <div key={one.id}><span className={s.saleNote}>{one.name}</span><span className={s.saleValue} data-long={one.short.length > 9 ? 'very' : one.short.length > 7 || undefined}>{one.short}</span>{one.delta ? <span className={s.delta} data-up={one.delta.up}>{one.delta.short}</span> : <span className={s.muted}>{one.orders}</span>}</div>)}
    </div>
  )
}

export function Channels({ read, narrow }: { read: Reading<{ rows: TodayChannel[] }>; narrow: boolean }) {
  const rows = read.data?.rows
  // A person who may only look opens the page with the same press; the button does not promise that they can mend it.
  const { has } = useProfileScope()
  const mends = has('listings.edit')
  const signsIn = has('settings.integrations.manage')
  const words = (row: TodayChannel) => (row.state === 'PROBLEM' ? row.words.replace(/^(\d+ problems?) to solve$/, mends ? 'Fix $1' : '$1') : row.state === 'SIGN_IN' && !signsIn ? 'Signed out' : row.button!.label)
  const twice = (row: TodayChannel) => (rows?.filter((one) => one.channel === row.channel).length ?? 0) > 1
  return (
    <Card>
      <Head title="Channels" link={{ label: 'Open Channels', href: '/channels' }} />
      {!rows ? <Unread read={read} rows={4} narrow={narrow} /> : rows.length === 0 ? <p className={s.note}>No shop is connected yet. <Button size="xs" asChild><Link href="/channels?connect=1">Connect one</Link></Button></p> : (
        <ul className={s.lines}>
          {rows.map((row) => (
            <li key={row.id} className={`${s.line} ${s.channel}`}>
              <span className={s.rowTitle} title={row.account ?? undefined}>{row.name}</span>
              <span className={`${s.rowTitle} ${s.num}`} title={twice(row) ? row.account ?? undefined : undefined}>{row.today ? `${euros(row.today.sales)}\u00a0· ${plural(row.today.orders, 'order').replace(' ', '\u00a0')}` : row.account ?? 'Sales not read'}</span>
              <span className={s.muted}>{row.state === 'OK' ? row.words : ''}</span>
              {row.button ? <Button asChild size={narrow ? 'md' : 'xs'} touch={narrow} variant={row.state === 'SIGN_IN' ? 'danger-outline' : 'secondary'}><Link href={row.button.href}>{words(row)}</Link></Button> : <Tag tone={row.tone}>Works</Tag>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export function NextDays({ read, narrow }: { read: Reading<CalendarAnswer>; narrow: boolean }) {
  const days = read.data && nextDays(read.data)
  const mayOpen = useMayOpen()
  return (
    <Card>
      <Head title="Next 7 days" link={{ label: 'Open Calendar', href: '/marketing/calendar' }} />
      {!days ? <Unread read={read} rows={5} narrow={narrow} /> : (
        <>
          {days.lines.length === 0 && <p className={s.note}>Nothing is planned.</p>}
          <ul className={s.lines}>
            {days.lines.map((line) => (
              <li key={line.id} className={`${s.line} ${s.day}`} data-tone={line.late ? 'danger' : undefined}>
                <span>{line.when}</span>
                <span className={s.words}>{line.href && mayOpen(line.href) ? <Button variant="link" inline className={s.open} asChild><Link href={line.href}><span className={s.rowTitle} title={line.words}>{line.words}</span></Link></Button> : <span className={s.rowTitle}>{line.words}</span>}<span className={s.rowSub} title={line.sub}>{line.sub}</span></span>
              </li>
            ))}
          </ul>
          {(days.more > 0 || !!read.data?.failed.length) && <p className={s.note}>{[days.more > 0 ? `${days.more} more in the Calendar.` : null, read.data?.failed.length ? `Not read: ${read.data.failed.join(', ')}.` : null].filter(Boolean).join(' ')}</p>}
        </>
      )}
    </Card>
  )
}
