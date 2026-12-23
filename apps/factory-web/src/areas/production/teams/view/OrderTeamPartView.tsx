'use client'

import type { ReactElement } from 'react'
import { Hand, Hourglass, Users } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { TeamChip } from '../../../../lib/people-picture/view/TeamChip'
import { PartReading, Section } from '../../../../lib/record-sections/Kit'
import { ORDER_TEAMS_NS, type PartModel } from '../model'
import '../teams.css'

/**
 * owb-ss7 (7.3; design § 5za "an order has its team"; prototype teams.js teamSec) — the part "Team" of the order's Production tab, drawn
 * with the tab's own section kit: the team(s) as team chips (in each pill: the leader, "in charge" when several work together, the
 * baskets of each when they split), "Given by its order structure" when a rule gave it, and the ONE button the person may press — Give to a team… /
 * Change… (the production manager) or Ask for another team (sales; then "Asked: the production manager answers"). Empty: "No team
 * yet" and that one button. Draws one model; fetches nothing. The customer never reaches it (office only).
 */

export interface OrderTeamPartViewModel {
  readonly state: 'reading' | 'failed' | 'ready'
  /** The read's failure (a key of `order-teams`). */
  readonly problem: string | null
  readonly part: PartModel | null
}

export interface OrderTeamPartActions {
  readonly onGive: () => void
  readonly onAsk: () => void
  readonly onRetry: () => void
}

export function OrderTeamPartView({ model, actions }: { model: OrderTeamPartViewModel; actions?: OrderTeamPartActions }): ReactElement {
  const t = useT(ORDER_TEAMS_NS)
  const part = model.part
  const button =
    part?.button === 'GIVE' || part?.button === 'CHANGE' ? (
      <Button key="give" size="sm" onClick={() => actions?.onGive()}>
        <Users size={14} aria-hidden />
        {t(part.button === 'GIVE' ? 'part.give' : 'part.change')}
      </Button>
    ) : part?.button === 'ASK' ? (
      <Button key="ask" size="sm" onClick={() => actions?.onAsk()}>
        <Hand size={14} aria-hidden />
        {t('part.ask')}
      </Button>
    ) : part?.button === 'ASKED' ? (
      <Tag key="asked" tone="warning">
        <Hourglass size={12} aria-hidden /> {t('part.askedFlag')}
      </Tag>
    ) : null
  // owb-ss-lm3c (look match; prototype teamSec): the answer in bold ("Team Tilde." / "No team yet." + its line), "Given by its order
  // structure." after it; an ask already sent is a yellow "asked" flag where the button was.
  const answer = part ? (
    part.empty ? (
      <>
        <b>{t('part.noneB')}</b> {t(part.answer.key === 'part.noneNamed' ? 'part.noneNamedRest' : 'part.noneRest')}
      </>
    ) : (
      <>
        <b>{t(part.answer.key, part.answer.params)}</b>
        {part.byRule ? ` ${t('part.byRule')}` : null}
      </>
    )
  ) : undefined
  // owr-s3-23 (look S2 round 7; prototype teams.js:117 teamSec, :48 tChip). S2R7-3: ONE pill a team — its picture, its name and, INSIDE
  // the pill as small words, the leader · "in charge" (teams that work together) · its baskets (a split). S2R7-2: with no team the
  // design's body is '' (rec.js:12 `.sec2.quiet`), so the part hands the kit NO body: "No team yet. …" is one quiet line, nothing under it.
  const teams =
    part && part.chips.length > 0 ? (
      <ul className="fw-otm-chips">
        {part.chips.map((chip) => (
          <li key={chip.face.id}>
            <TeamChip
              team={sourceOfPicture(chip.face.name, chip.face.picture, 'team')}
              sub={[chip.leaderName ?? t('part.noLeader'), chip.inCharge ? t('part.inCharge') : null, chip.share !== null ? t(part.soon ? 'part.shareSoon' : 'part.share', { count: chip.share }) : null].filter(Boolean).join(' · ')}
            />
          </li>
        ))}
      </ul>
    ) : null
  return (
    <Section id="team" title={t('part.title')} icon={<Users size={16} aria-hidden />} tone={part && !part.empty ? 'violet' : 'yellow'} count={part?.chips.length || null} answer={answer} buttons={button ? [button] : []} info={t('part.info')}>
      {model.state === 'reading' ? (
        <PartReading rows={1} />
      ) : model.state === 'failed' || !part ? (
        <Banner
          tone="danger"
          title={t('part.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.problem ?? 'error.read')}
        </Banner>
      ) : (
        teams
      )}
    </Section>
  )
}
