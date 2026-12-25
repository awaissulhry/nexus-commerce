'use client'

import Link from 'next/link'
import { Check, CircleDashed, ExternalLink, Factory, FileText, Hourglass, Info, Plus, SlidersHorizontal, Smartphone, TriangleAlert, UserCheck, Users, type LucideIcon } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { formatDayTime, formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { SectionMark, type SectionTone } from '../../../../lib/record-sections/Kit'
import type { CardId, Findable, GroupId } from '../../../../shell/palette/find-list'
import type { CardAct, CardModel, CardRow, CardText, RowState } from '../cards'

/** The cards of Settings and the list of all other settings. They draw their model and fetch nothing. */

const NS = 'settings-page'
const CARD_LOOK: Readonly<Record<CardId, { readonly icon: LucideIcon; readonly tone: SectionTone }>> = {
  companies: { icon: Factory, tone: 'blue' },
  logins: { icon: Users, tone: 'violet' },
  people: { icon: UserCheck, tone: 'emerald' },
  connections: { icon: ExternalLink, tone: 'indigo' },
  papers: { icon: FileText, tone: 'orange' },
  floor: { icon: Smartphone, tone: 'cyan' },
}
const STATE_ICON: Readonly<Record<RowState, LucideIcon>> = { ok: Check, warn: TriangleAlert, bad: TriangleAlert, waits: Hourglass, plain: Info, checking: CircleDashed }

/** A moment in few words: only the time when it is today. */
export function momentOf(at: string, now: string, locale: ReturnType<typeof useLocale>): string {
  const place = { locale }
  const day = (value: string) => formatDayTime(value, place).split(' ')[0]
  return day(at) === day(now) ? formatTime(at, place) : formatDayTime(at, place)
}

export interface CardsActions {
  readonly onAct?: (act: CardAct) => void
  /** Client-side moves (absent in the design index: a link is a link). */
  readonly onAdd?: (card: CardId) => boolean
}

export function SettingsCard({ card, now, actions }: { card: CardModel; now: string; actions?: CardsActions }) {
  const t = useT(NS)
  const locale = useLocale()
  const { icon: Icon, tone } = CARD_LOOK[card.id]
  const words = (text: CardText): string => t(text.key, { ...text.params, ...Object.fromEntries(Object.entries(text.times ?? {}).map(([name, at]) => [name, momentOf(at, now, locale)])) })
  const headId = `fw-set-${card.id}`
  return (
    <section id={card.id} aria-labelledby={headId} className="fw-set-cardbox">
      <Card className="fw-set-card">
        <header className="fw-set-head">
          <SectionMark icon={<Icon size={16} aria-hidden />} tone={tone} />
          <h2 id={headId}>{t(`${card.id}.title`)}</h2>
          {card.count && <span className="fw-set-count">{words(card.count)}</span>}
        </header>
        <ul className="fw-set-rows">
          {card.rows.map((row) => (
            <Row key={row.id} row={row} words={words} onAct={actions?.onAct} />
          ))}
        </ul>
        {(card.foot.all || card.foot.add) && (
          <footer className="fw-set-foot">
            {card.foot.all ? (
              <Link href={card.foot.all.href} className="fw-set-all">
                {t(card.foot.all.key)}
              </Link>
            ) : (
              <span />
            )}
            {card.foot.add && (
              <Button size="sm" asChild>
                <Link href={card.foot.add.href} onClick={(event) => actions?.onAdd?.(card.id) && event.preventDefault()}>
                  {t(card.foot.add.key)}
                </Link>
              </Button>
            )}
          </footer>
        )}
      </Card>
    </section>
  )
}

function Row({ row, words, onAct }: { row: CardRow; words: (text: CardText) => string; onAct?: ((act: CardAct) => void) | undefined }) {
  const t = useT(NS)
  const Icon = STATE_ICON[row.state]
  const title = 'name' in row.title ? row.title.name : t(row.title.key, row.title.params)
  const { action } = row
  // The button's own word, and for a reader of the page what it is about.
  const label = action ? (
    <>
      {t(`act.${action.label}`)}
      <span className="nds-vh"> {title}</span>
    </>
  ) : null
  return (
    <li className={`fw-set-row is-${row.state}`}>
      <Icon size={18} aria-hidden className="fw-set-row-icon" />
      <span className="fw-set-row-body">
        <span className="fw-set-row-name">
          {row.href ? <Link href={row.href}>{title}</Link> : title}
          <span className="nds-vh"> {t(`state.${row.state}`)}</span>
        </span>
        <span className="fw-set-row-detail">{words(row.detail)}</span>
      </span>
      {action &&
        ('href' in action ? (
          <Button size="sm" variant={action.main ? 'primary' : undefined} asChild>
            <Link href={action.href}>{label}</Link>
          </Button>
        ) : (
          <Button size="sm" variant={action.main ? 'primary' : undefined} onClick={() => onAct?.(action.act)}>
            {label}
          </Button>
        ))}
    </li>
  )
}

/** "All other settings": every page the person may open that has no card, by group. */
/** The rules that are not the usual ones: how many, in all and by the settings page they stand on. Null: not this person's, or not read yet. */
export interface ChangedRules {
  readonly count: number
  readonly bySetting: Readonly<Record<string, number>>
}

export function OtherSettings({ groups, prefix, rules = null }: { groups: ReadonlyArray<{ readonly id: GroupId; readonly entries: readonly Findable[] }>; prefix: string; rules?: ChangedRules | null }) {
  const t = useT(NS)
  const f = useT('find')
  if (groups.length === 0) return null
  return (
    <section id="other" aria-labelledby="fw-set-other">
      <Card padded>
        <header className="fw-set-otherhead">
          <SectionMark icon={<SlidersHorizontal size={16} aria-hidden />} tone="slate" />
          <h2 id="fw-set-other">{t('other.title')}</h2>
          <span className="fw-set-otherbody">{t(rules && rules.count > 0 ? 'other.bodyChanged' : 'other.body')}</span>
          {rules && (
            <Link className="fw-set-all" href={`${prefix}/admin/rules${rules.count > 0 ? '?show=changed' : ''}`}>
              {rules.count > 0 ? t('other.changed', { count: rules.count }) : t('other.rules')}
            </Link>
          )}
        </header>
        <div className="fw-set-groups">
          {groups.map((group) => (
            <div key={group.id} className="fw-set-group">
              <h3 id={`fw-set-group-${group.id}`}>{f(`place.${group.id}`)}</h3>
              <ul aria-labelledby={`fw-set-group-${group.id}`}>
                {group.entries.map((entry) => (
                  <li key={entry.id}>
                    <Link href={`${prefix}${entry.href}`}>{f(`setting.${entry.id}`)}</Link>
                    {rules?.bySetting[entry.id] ? <Pill tone="info">{t('other.some', { count: rules.bySetting[entry.id]! })}</Pill> : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>
    </section>
  )
}

/** The button of the page's head: one window for a brand, its person and their login. */
/** `quiet`: another press of the page is the next step. */
export function NewBrandButton({ href, quiet = false, onOpen }: { href: string; quiet?: boolean; onOpen?: () => void }) {
  const t = useT(NS)
  return (
    <Button {...(quiet ? {} : { variant: 'primary' as const })} asChild>
      <Link href={href} onClick={(event) => onOpen && (event.preventDefault(), onOpen())}>
        <Plus size={15} aria-hidden /> {t('newBrand')}
      </Link>
    </Button>
  )
}
