'use client'

import type { CSSProperties, ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowRightLeft, Clock, Eye, HelpCircle, Lock, Pause, Pencil, Plus, ShieldCheck, Users } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, InfoTip, Skeleton, Tag } from '@nexus/ui/primitives'
import { TEAMS_BOARD_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { departmentToneClass, departmentToneOf, fixedDepartments } from '../../../../lib/department/model'
import { useScopedT, useT } from '../../../../lib/i18n/provider'
import { useRoomWidth } from '../../../../lib/order-cells/use-room-width'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { lateKeyOf } from '../../../../lib/production/late'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { roomOf } from '../../../../lib/window-shell/model'
import { ListFilterBar, useNoRows } from '../../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../../list-frame/filters/model'
import { chipClassOf, flagClassOf } from '../../../_shared/record-frame/band-chip'
import { PageBand } from '../../../people/structure/parts/PageBand'
import { ProductionTabs } from '../../_shared/view/ProductionTabs'
import type { BoardDept } from '../api'
import { BOARD_NS, markToneOf, markWordsOf, orderHref, type BoardModel, type CardModel, type ColumnModel, type Mark, type MarkCode, type MemberModel, type TeamsRights, type Words } from '../model'
import '../../../../lib/department/department.css'
import '../../../people/structure/structure.css'
import '../teams.css'

/**
 * owb-ss7 (7.1; design § 5za "a new page Production › Teams: one column a team, one for No team yet"; prototype teams.js teamsPage) — the
 * Teams page. Each column: the team's picture, name and leader (the profile; the pencil edits it), its facts "3 orders · 9 of 12
 * baskets in work · 4 people", its marks (over its limit · takes no new order · n missing today · n late), its people (tap a person:
 * what they have now — S5 N25, picture office-person —, else lend), and its orders as cards (picture, number, customer CODE, not started / baskets, Late, "2 teams · in charge", "split · 3
 * baskets", Give to a team… / Change the team…); "No team yet" first. A card opens the order's Production tab. Never a figure for a
 * small team: "—" with the ⓘ words "Small teams show no numbers". Narrow room: the columns stack; wide: they fill the width. Sales
 * reads the page. Draws one model; fetches nothing.
 * owb-ss-lm3c (look match): the head line in the band row, the answer line (yellow while an order has no team, else green) with New
 * team… or "You read this page", the readers' note, the prototype's column head and card; no phone filter, no ⓘ in the head.
 * owr-s3-17 (prototype teams.js:62, :65, :71; ui.js:49 lateFlag; v2.css:77-79 `.flag`): every mark of the board is the design's flag —
 * the base's band chip (areas/_shared/record-frame/band-chip: a DS Tag + `chipClassOf(tone)` / `flagClassOf(tone)`), as the teams
 * window's since owr-s3-16. A column's marks stand where the design puts them, in small letters: over its limit · takes no new order
 * after the baskets, n missing today · n late after the people. A card: Late (red), "2 teams · in charge" (violet), "split · 3
 * baskets" (blue, the design's swap). The answer line's "You read this page" (slate).
 * owr-s3-fin3 (finish audit row 19; prototype teams.js:71 + :154 teamNew, :64 the pencil → org.js:285 unitEditOpen): "New team…" and a
 * column's pencil are buttons that ask the page (`onNewTeam`, `onEditTeam`): the page opens the unit window over the board, no link away.
 */

export interface TeamsBoardViewModel {
  readonly prefix: string
  readonly rights: TeamsRights
  readonly state: 'reading' | 'failed' | 'ready' | 'site'
  /** The read's failure (a key of `teams-board`). */
  readonly problem: string | null
  readonly board: BoardModel | null
  /** "All sites" with several: the sites to choose from (a team works on one site). */
  readonly sites: readonly { readonly id: string; readonly name: string }[]
  /** A done loan or save, in words (owr-s3-fin3: a key may name its namespace, `factory-structure:notice.saved`). */
  readonly notice: Words | null
  /** The page's batch read of the orders' pictures (none: the placeholder). */
  readonly readPictures?: ReadPictures | null
  /** S5 N25: the reader may see who has what (production.dispatch.view): a person opens their window; else a person is lent, as before. */
  readonly hands?: boolean
  /** N33: the filter bar's term. */
  readonly f?: string
}

export interface TeamsBoardViewActions {
  readonly onRetry: () => void
  readonly onSite: (siteId: string) => void
  readonly onGive: (card: CardModel) => void
  readonly onLend: (member: MemberModel, teamId: string) => void
  /** S5 N25: the person window (what they have now, and the hand acts). */
  readonly onPerson?: (member: MemberModel, team: { readonly id: string; readonly name: string }) => void
  /** owr-s3-fin3 (teams.js:154 teamNew): "New team…" — the page opens "A new unit" as a team over the board. */
  readonly onNewTeam: () => void
  /** owr-s3-fin3 (teams.js:64 → org.js:285 unitEditOpen): a column's pencil — the page opens "Edit the profile" of the team over the board. */
  readonly onEditTeam: (teamId: string) => void
  readonly onDismissNotice: () => void
  readonly onFilter?: (term: string) => void
}

const MARK_ICONS: Readonly<Record<MarkCode, typeof Clock>> = { OVER_LIMIT: AlertTriangle, NO_NEW_ORDERS: Pause, MISSING_TODAY: AlertTriangle, LATE: Clock }
/** teams.js:65: the marks that speak of the team's load stand after its baskets; the ones that speak of its people and orders after its people. */
const LOAD_MARKS: readonly MarkCode[] = ['OVER_LIMIT', 'NO_NEW_ORDERS']

export function TeamsBoardView({ model, actions, asks }: { model: TeamsBoardViewModel; actions?: TeamsBoardViewActions; /** owb-ss-lm3g: the page's "Asked by a team leader" part (S5's TeamAsksPart), after the answer line and the readers' note. */ asks?: ReactNode }): ReactElement {
  const t = useT(BOARD_NS)
  // owr-s3-fin3: the notice in the board's words, or in the namespace its key names (the unit window's "The profile is saved.")
  const tNotice = useScopedT(BOARD_NS)
  const room = useRoomWidth(roomOf, 'wide')
  const board = model.board
  const narrow = room.value === 'narrow'
  // N33 (the Owner, 2026-12-17: "a collapsible filter bar"): over the columns; the head line keeps the numbers of the whole board.
  const say = useT('department')
  const bar = listFilter(TEAMS_BOARD_FILTERS, {
    drawn: true,
    term: model.f ?? '',
    onTerm: (term) => actions?.onFilter?.(term),
    words: { state: (state) => t(`bar.state.${state}`) },
    says: { department: (no) => fixedDepartments(say).find((department) => String(department.no) === no)?.name },
  })
  const { instead } = useNoRows(bar, board ? board.columns.length : undefined)
  return (
    <div className="fw-tm" ref={room.ref}>
      <PageBand title={t('head.title')} meta={<span>{t('head.subtitle')}</span>} />
      <ProductionTabs active="teams" />

      <div className={`fw-fs-ans ${board && board.noTeam > 0 ? 't-yellow' : 't-emerald'}`}>
        <span className="fw-fs-ans-i" aria-hidden>
          <Users size={17} />
        </span>
        {/* owr-gh-s2-s4v-products (visual review V11-P23#1): "All sites" with several sites — the band asks for the site (the words and
            the site buttons stand in it, no more an empty band with only its icon); while the board is read, a line of skeleton. */}
        {model.state === 'site' ? (
          <div className="fw-fs-ans-p fw-tm-sites">
            <span>{t('site.choose')}</span>
            {model.sites.map((site) => (
              <Button key={site.id} size="sm" onClick={() => actions?.onSite(site.id)}>
                {site.name}
              </Button>
            ))}
          </div>
        ) : (
          <p className="fw-fs-ans-p" role="status">
            {board ? (
              <>
                <b>{t('head.teams', { count: board.teams })}</b>
                {' · '}
                {t('head.withTeam', { count: board.withTeam })}
                {board.noTeam > 0 ? (
                  <>
                    {' · '}
                    <b>{t('head.noTeam', { count: board.noTeam })}</b>
                  </>
                ) : null}
                {'.'}
              </>
            ) : model.state === 'reading' ? (
              <Skeleton width={240} height={14} />
            ) : null}
          </p>
        )}
        <span className="fw-fs-ans-c">
          {model.rights.newTeam ? (
            <Button size="sm" onClick={() => actions?.onNewTeam()}>
              <Plus size={14} aria-hidden />
              {t('head.newTeam')}
            </Button>
          ) : model.rights.give ? null : (
            <Tag tone="neutral" className={chipClassOf('neutral')}>
              <Eye size={12} aria-hidden />
              {t('head.readOnly')}
            </Tag>
          )}
        </span>
      </div>

      {model.rights.give ? null : (
        <Banner tone="info" icon={<Lock size={16} aria-hidden />} title={t('head.readNoteTitle')}>
          {t('head.readNoteMore')}
        </Banner>
      )}
      {asks}
      {model.notice ? (
        <Banner
          tone="success"
          title={tNotice(model.notice.key, model.notice.params)}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice()}>
              {t('notice.dismiss')}
            </Button>
          }
        />
      ) : null}

      {model.state === 'site' ? null : <ListFilterBar filter={bar} />}
      {model.state === 'site' ? null : instead ? (
        instead
      ) : model.state === 'reading' ? (
        <div className="fw-tm-board" aria-busy="true">
          {[0, 1, 2].map((index) => (
            <div key={index} className="fw-tm-col">
              <Skeleton height={40} />
              <Skeleton height={72} />
              <Skeleton height={72} />
            </div>
          ))}
        </div>
      ) : model.state === 'failed' || !board ? (
        <Banner
          tone="danger"
          title={t('failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.problem ?? 'error.read')}
        </Banner>
      ) : (
        <div className={`fw-tm-board${narrow ? ' is-list' : ''}`}>
          {board.columns.map((column) => (
            <TeamColumn key={column.key} column={column} model={model} actions={actions} />
          ))}
        </div>
      )}
      <p className="fw-tm-privacy">
        <ShieldCheck size={14} aria-hidden />
        {t('privacy')}
      </p>
    </div>
  )
}

/** "3 orders  9 of 12 baskets in work  4 people": the number in bold, the word after it (prototype .tfacts). */
function Fact({ n, children }: { n: ReactNode; children: ReactNode }): ReactElement {
  return (
    <span className="fw-tm-fact">
      <b>{n}</b> {children}
    </span>
  )
}

function TeamColumn({ column, model, actions }: { column: ColumnModel; model: TeamsBoardViewModel; actions?: TeamsBoardViewActions }): ReactElement {
  const t = useT(BOARD_NS)
  const team = column.team
  const name = team?.name ?? t('column.none')
  const load = column.load
  const profile = team ? `${model.prefix}/people/structure?unit=${encodeURIComponent(team.id)}` : null
  const flag = (mark: Mark): ReactElement => {
    const said = markWordsOf(mark)
    const tone = markToneOf(mark.code)
    const Icon = MARK_ICONS[mark.code]
    return (
      <Tag key={mark.code} tone={tone} className={chipClassOf(tone)}>
        <Icon size={12} aria-hidden />
        {t(said.key, said.params)}
      </Tag>
    )
  }
  return (
    <section className={`fw-tm-col${team ? '' : ' is-none'}`} aria-label={name}>
      <header className="fw-tm-col-h">
        {team && profile ? (
          <>
            <Link className="fw-tm-col-l" href={profile} aria-label={t('column.open', { team: team.name })}>
              <PeoplePicture source={sourceOfPicture(team.name, team.picture, 'team')} nameBeside />
              <span className="fw-tm-col-t">
                <span className="fw-tm-col-name">{name}</span>
                <span className="fw-tm-col-sub">{team.leader ? t('column.leader', { name: team.leader.name }) : t('column.noLeader')}</span>
              </span>
            </Link>
            {model.rights.newTeam ? (
              <Button size="sm" variant="quiet" className="icon" onClick={() => actions?.onEditTeam(team.id)} aria-label={t('column.edit', { team: team.name })} title={t('column.edit', { team: team.name })}>
                <Pencil size={16} aria-hidden />
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <span className="fw-tm-none-pic" aria-hidden>
              <HelpCircle size={18} />
            </span>
            <span className="fw-tm-col-t">
              <span className="fw-tm-col-name">{name}</span>
              <span className="fw-tm-col-sub">{t('column.noneHint')}</span>
            </span>
          </>
        )}
      </header>
      {team ? (
        <div className="fw-tm-col-facts">
          <Fact n={column.cards.length}>{t('fact.orders', { count: column.cards.length })}</Fact>
          {load.kind === 'small' ? (
            <span className="fw-tm-fact">
              <b>{t('load.small')}</b> {t('fact.inWork', { count: 0 })}
              <InfoTip tip={t('load.smallInfo')} />
            </span>
          ) : (
            <Fact n={load.inWork}>
              {load.kind === 'of' ? `${t('fact.ofMax', { max: load.max })} ` : null}
              {t('fact.inWork', { count: load.kind === 'of' ? load.max : load.inWork })}
            </Fact>
          )}
          {column.marks.filter((mark) => LOAD_MARKS.includes(mark.code)).map(flag)}
          {team.people !== null ? <Fact n={team.people}>{t('fact.people', { count: team.people })}</Fact> : null}
          {column.marks.filter((mark) => !LOAD_MARKS.includes(mark.code)).map(flag)}
        </div>
      ) : null}
      {team && column.people && column.people.length > 0 ? (
        <ul className="fw-tm-ppl" aria-label={t('people.label', { team: team.name })}>
          {column.people.map((member) => {
            const first = member.name.split(' ')[0] ?? member.name
            const inner = (
              <>
                <PeoplePicture source={{ name: member.name, who: 'person' }} size="sm" nameBeside />
                <span className="fw-tm-ppl-name">{first}</span>
                {member.isLead ? <span className="fw-tm-ppl-tag">{t('people.leader')}</span> : null}
                {member.onLoan ? <span className="fw-tm-ppl-tag">{t('people.onLoan')}</span> : null}
              </>
            )
            return (
              <li key={member.employeeId}>
                {model.hands ? (
                  <button type="button" className="fw-tm-ppl-b" title={member.name} aria-label={t('people.open', { name: member.name })} aria-haspopup="dialog" onClick={() => actions?.onPerson?.(member, { id: team.id, name: team.name })}>
                    {inner}
                  </button>
                ) : model.rights.lend && !member.isLead ? (
                  <button type="button" className="fw-tm-ppl-b" title={member.name} aria-label={t('people.lend', { name: member.name })} onClick={() => actions?.onLend(member, team.id)}>
                    {inner}
                  </button>
                ) : (
                  <span className="fw-tm-ppl-b is-plain" title={member.name}>
                    {inner}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
      {column.cards.length === 0 ? (
        <p className="fw-tm-quiet">{team ? t('column.empty') : t('column.noneEmpty')}</p>
      ) : (
        <ul className="fw-tm-cards" aria-label={t('column.orders', { team: name })}>
          {column.cards.map((card) => (
            <li key={card.orderId}>
              <OrderCard card={card} hasTeam={team !== null} model={model} onGive={() => actions?.onGive(card)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * owb-ss-lm3f (prototype ui.js deptBar, v2.css .deptbar): the order's route as thin segments, one a department in its tone — a
 * department left behind filled, the one it is in now filled and ringed, the ones to come quiet. The words (an ordered list, each
 * segment's department and "done / here now / to come") say it for a screen reader; never colour alone. Nothing about a person.
 */
function DeptSegments({ steps }: { steps: readonly BoardDept[] }): ReactElement {
  const t = useT(BOARD_NS)
  return (
    <ol className="fw-tm-dbar" aria-label={t('card.route', { count: steps.length })} style={{ ['--fw-tm-dn' as string]: steps.length } as CSSProperties}>
      {steps.map((step, index) => (
        <li key={`${index}:${step.no}`} className={`fw-tm-dseg ${departmentToneClass(departmentToneOf(step.tone))}`} data-state={step.state} title={`${step.name} · ${t(`card.step.${step.state}`)}`}>
          <span className="nds-vh">{`${step.name}: ${t(`card.step.${step.state}`)}`}</span>
        </li>
      ))}
    </ol>
  )
}

function OrderCard({ card, hasTeam, model, onGive }: { card: CardModel; hasTeam: boolean; model: TeamsBoardViewModel; onGive: () => void }): ReactElement {
  const t = useT(BOARD_NS)
  // owb-ss-lm3f (S3 lead: an office page): "SEED-SO-0107 · Race suits 2027" / "Seed Racing · not started" for a reader with orders.view;
  // a reader without it reads the customer CODE and no subject.
  const title = [card.number, card.subject].filter(Boolean).join(' · ')
  // owr-s3-fin2 (audit row 15; teams.js:61): not started · on a chain · its baskets
  const sub = [card.customerName ?? card.customerCode, card.started ? (card.onChain ? t('card.onChain') : card.baskets !== null ? t('card.baskets', { count: card.baskets }) : null) : t('card.notStarted')].filter(Boolean).join(' · ')
  return (
    <div className="fw-tm-card">
      <Link className="fw-tm-card-main" href={orderHref(model.prefix, card.orderId)}>
        <RecordPicture source="order" recordId={card.orderId} number={card.number} size="line" read={model.readPictures ?? null} />
        <span className="fw-tm-card-t">
          <span className="fw-tm-card-no">{title}</span>
          <span className="fw-tm-card-code">{sub}</span>
        </span>
      </Link>
      <span className="fw-tm-card-foot">
        {card.departments.length > 0 ? <DeptSegments steps={card.departments} /> : null}
        {card.late ? (
          <Tag tone="danger" className={chipClassOf('danger')}>
            <Clock size={12} aria-hidden />
            {card.lateBy ? t(lateKeyOf('card', card.lateBy), { count: card.lateBy.days }) : t('card.late')}
          </Tag>
        ) : null}
        {card.share !== null ? (
          <Tag tone="info" className={chipClassOf('info')}>
            <ArrowRightLeft size={12} aria-hidden />
            {t('card.splitShare', { count: card.share })}
          </Tag>
        ) : card.teams > 1 ? (
          <Tag tone="info" className={flagClassOf('violet')}>
            <Users size={12} aria-hidden />
            {t(card.inCharge ? 'card.teamsInCharge' : 'card.teams', { count: card.teams })}
          </Tag>
        ) : null}
        <span className="fw-tm-grow" />
        {model.rights.give ? (
          <Button size="sm" onClick={onGive}>
            <Users size={14} aria-hidden />
            {t(hasTeam ? 'card.change' : 'card.give')}
          </Button>
        ) : null}
      </span>
    </div>
  )
}
