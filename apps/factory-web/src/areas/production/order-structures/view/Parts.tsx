'use client'

import type { ReactElement } from 'react'
import Link from 'next/link'
import { ChevronRight, Pencil, Plus, Search, SlidersVertical, Undo2, Users } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import type { Department } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import { sourceOfPicture, type ApiPicture } from '../../../../lib/people-picture/schema'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { TeamChip } from '../../../../lib/people-picture/view/TeamChip'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { PartReading, Section } from '../../../../lib/record-sections/Kit'
import type { RuleRow, StructureRow } from '../api'
import { FROM_TONE, fromTagOf, fromWordsOf, ORDER_STRUCTURES_NS, type OrderPartModel, type Words } from '../model'
import { RouteFlags, RuleChips, summaryWordsOf, whenWordsOf } from './OrderStructuresView'
import { WithBold } from './Windows'
import '../order-structures.css'

/**
 * owb-ss8 + owb-ss-lm4b (design § 5zj C; prototype rules.js structSec, custStructSec, LOOK MATCH) — the order's part "Order structure"
 * ("**Seed Racing · race team** — by rule 3 (Seed Racing · any category)." and, for one structure, its route, team and people — after
 * the first print what the order KEPT, owb-ss-lm4c; for several, one row a line with its source; "Another structure for this order…"
 * before the first print with the right, else "How the rules read it"; "Back to the rules"; "Order structures ›") and the customer's
 * part "How its orders are handled" (the rules that name this customer AND the rules for every customer, in reading order: chips →
 * structure · summary). Office only. They draw; they fetch nothing.
 */

type T = (key: string, params?: Words['params']) => string

/** One line's source in a sentence, with its rule's "when" ("by rule 3 (Seed Racing · any category)"); a kept line says the when it kept. */
const fromOf = (t: T, line: OrderPartModel['lines'][number], open: readonly RuleRow[]): string => {
  const rule = line.rule ? (open.find((each) => each.id === line.rule!.id) ?? null) : null
  const when = line.keptAs?.when ? whenWordsOf(t, line.keptAs.when) : rule ? whenWordsOf(t, rule) : null
  const words = fromWordsOf(line, rule ? open.indexOf(rule) + 1 : 0, when)
  return t(words.key, words.params)
}

/** What StructureFacts draws: a structure's route steps (owr-s3-fin1), its teams (a picture, or letters) and its office people. */
interface FactsRow {
  /** The route's steps, each its department, in order; none: as the product says. */
  readonly steps: readonly { readonly departmentId: string }[]
  readonly teams: readonly { readonly id: string; readonly name: string; readonly picture: ApiPicture | null }[]
  readonly people: readonly { readonly userId: string; readonly name: string }[]
}

/**
 * A structure's route, team and people in one row (the part's body for one structure; the card's rows) — today's structure before the
 * first print, what the order KEPT after it (owb-ss-lm4c; prototype planKeptHTML: a team since gone keeps its name, in letters).
 * owr-s3-fin1 (finish audit row 7, HIGH; prototype rules.js:181 + :93 planStepsHTML, :85 planKeptHTML): the route is the structure's own —
 * its steps as numbered flags in their departments' tones (a ready-made route's or its own; the kept steps once in work) — and "Route: as
 * the product says" only when it has none (before: always, also for a structure with a route of its own: a wrong fact on the order).
 */
export function StructureFacts({ row, departments }: { row: FactsRow; departments: readonly Department[] | undefined }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  return (
    <div className="fw-ostr-facts">
      <RouteFlags steps={row.steps} departments={departments} empty={<span className="fw-ostr-sub">{t('structures.steps')}</span>} />
      <span className="fw-ostr-chips">
        {row.teams.length ? row.teams.map((team) => <TeamChip key={team.id} team={sourceOfPicture(team.name, team.picture, 'team')} />) : <span className="fw-ostr-sub">{t('structures.noTeam')}</span>}
      </span>
      {row.people.length ? (
        <span className="fw-ostr-people">
          <span className="fw-ostr-stack">
            {row.people.map((person) => (
              <PeoplePicture key={person.userId} source={sourceOfPicture(person.name, null, 'person')} size="sm" nameBeside />
            ))}
          </span>
          <span className="fw-ostr-sub">{row.people.map((person) => person.name).join(', ')}</span>
        </span>
      ) : null}
    </div>
  )
}

const PageLink = ({ href, words }: { href: string; words: string }): ReactElement => (
  <Button size="sm" asChild>
    <Link href={href}>
      {words}
      <ChevronRight size={14} aria-hidden />
    </Link>
  </Button>
)

export interface OrderStructurePartViewModel {
  readonly state: 'reading' | 'failed' | 'ready'
  readonly problem: string | null
  readonly part: OrderPartModel | null
  /** The open rules in their order (each line's rule number and its "when"); [] when not read. */
  readonly rules: readonly RuleRow[]
  /** The structures (one structure's route, team and people); null: not read (no right) — the name alone. */
  readonly structures: readonly StructureRow[] | null
  /** owr-s3-fin1: the factory's departments (the route's flags: tone, icon, name); undefined: not read yet. */
  readonly departments?: readonly Department[] | undefined
  /** Order structures' address. */
  readonly pageHref: string
  /**
   * owr-a-f8a (W16; prototype rules.js:181 structSec `noTeam`): a confirmed order with no team whose structure names teams — their names
   * (model noTeamNoteOf) and whether this reader gives a team (the order's teams read `may.give`); absent or null: no note. owr-a-f8b (the
   * lead's (d)): `before` — the order never had a team ("…confirmed before the rule…"); else "It has no team yet."
   */
  readonly teamNote?: { readonly teams: readonly string[]; readonly before: boolean; readonly manager: boolean } | null
}

export function OrderStructurePartView({ model, actions }: { model: OrderStructurePartViewModel; actions?: { onChange: () => void; onBack: () => void; onRetry: () => void } }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const part = model.part
  const first = part?.lines[0] ?? null
  const kept = part?.started ? t('order.kept') : ''
  const noTeamWords = model.teamNote ? t(model.teamNote.before ? 'order.teamNote.before' : 'order.teamNote.noTeam') : '' // owr-a-f8b (the lead's (d))
  const answer = !part ? undefined : !first ? (
    t('order.noLines')
  ) : part.one ? (
    <>
      <WithBold text={(marker) => t('order.oneLine', { name: marker, why: fromOf(t, first, model.rules) })} bold={first.structure?.name ?? t('rules.normalWay')} />
      {kept}
    </>
  ) : (
    <>
      <WithBold text={(marker) => t('order.manyLine', { what: marker })} bold={t('order.structures', { count: part.count })} />
      {kept}
    </>
  )
  const today = part?.one && first?.structure && !part.started ? (model.structures?.find((row) => row.id === first.structure!.id) ?? null) : null
  // owr-s3-fin1 (rules.js:93 planStepsHTML `p.steps`): today's structure's route — a ready-made route's or its own steps; the product's: none.
  const oneRow: FactsRow | null = today ? { steps: today.route?.kind === 'PRODUCT' ? [] : (today.route?.steps ?? []), teams: today.teams, people: today.people } : null
  // After the first print: what the order kept (its snapshot), never today's structure (owb-ss-lm4c; owr-s3-fin1: its kept steps too).
  const keptAs = part?.one && first?.kept && first.keptAs ? first.keptAs : null
  const oneKept: FactsRow | null = keptAs ? { steps: keptAs.steps ?? [], teams: keptAs.teams, people: keptAs.people.map((person) => ({ userId: person.id, name: person.name })) } : null
  const buttons = [
    ...(part?.button === 'CHANGE'
      ? [
          <Button key="change" size="sm" onClick={() => actions?.onChange()}>
            <SlidersVertical size={14} aria-hidden />
            {t('order.another')}
          </Button>,
        ]
      : part?.button === 'READ'
        ? [
            <Button key="read" size="sm" onClick={() => actions?.onChange()}>
              <Search size={14} aria-hidden />
              {t('order.read')}
            </Button>,
          ]
        : []),
    ...(part?.back
      ? [
          <Button key="back" size="sm" onClick={() => actions?.onBack()}>
            <Undo2 size={14} aria-hidden />
            {t('order.back')}
          </Button>,
        ]
      : []),
    <PageLink key="page" href={model.pageHref} words={t('order.page')} />,
  ]
  return (
    <Section id="order-structure" title={t('order.title')} icon={<SlidersVertical size={16} />} tone={first?.from === 'ORDER' ? 'orange' : first?.from === 'RULE' ? 'violet' : 'slate'} answer={answer} buttons={buttons} info={t('order.info')}>
      {model.state === 'reading' ? (
        <PartReading rows={1} />
      ) : model.state === 'failed' || !part ? (
        <Banner
          tone="danger"
          title={t('order.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.problem ?? 'error.read')}
        </Banner>
      ) : part.one ? (
        oneKept ? (
          <StructureFacts row={oneKept} departments={model.departments} />
        ) : oneRow ? (
          <StructureFacts row={oneRow} departments={model.departments} />
        ) : (
          // owr-s3-23 (look S2 round 7, S2R7-1; prototype rules.js:177-182 structSec → rec.js:12): in the design this section ALWAYS has a
          // body, also when the body draws nothing (the normal way with nothing kept), so its answer stays in the first text colour. The
          // section kit dims the answer of a section it is handed no body node for; an empty fragment is a body that draws nothing (no
          // box, no gap).
          <></>
        )
      ) : (
        <ul className="fw-ostr-lines">
          {part.lines.map((line) => (
            <li key={line.salesOrderLineId}>
              {/* owr-s3-fin2 (audit row 20; rules.js:180 `itemPic(x.it, 28)`): each line row with its garment picture — a held address needs
                  its picture row, or the part stays in its "reading" face (as the order window's group head, Windows.tsx) */}
              <RecordPicture source="order" recordId={line.salesOrderLineId} number={line.label} size="log" picture={line.picture ? { styleId: '', styleCode: '', styleName: line.label, fileId: null, small: true } : null} held={line.picture ?? null} read={null} />
              <span className="fw-ostr-grow">
                <b className="fw-ostr-line-l">{line.label}</b>
                <small className="fw-ostr-sub">
                  {line.structure?.name ?? t('rules.normalWay')} — {fromOf(t, line, model.rules)}
                </small>
              </span>
              <Tag tone={FROM_TONE[line.from]}>{t(fromTagOf(line))}</Tag>
            </li>
          ))}
        </ul>
      )}
      {/* owr-a-f8a (W16; prototype rules.js:181): "Its structure names Team Noor. This order was confirmed before the rule, so it has no team
          yet." — who does not give a team reads who does (P's fixed name "Ask Otto." is left out: the Team part's own "Ask for another team"
          below is the ask). P's "Give it to that team" is not drawn here: the Team part's "Give to a team…" gives it. */}
      {model.state === 'ready' && model.teamNote ? (
        <Banner tone="info" icon={<Users size={18} aria-hidden />} title={t('order.teamNote.names', { teams: model.teamNote.teams.join(' + ') })}>
          {/* owr-a-f8b (the lead's (d); DIFFERS FROM P, named): "confirmed before the rule" only while it holds (the order never had a team). */}
          {model.teamNote.manager ? noTeamWords : `${noTeamWords} ${t('order.teamNote.manager')}`}
        </Banner>
      ) : null}
    </Section>
  )
}

export interface CustomerStructurePartViewModel {
  readonly state: 'reading' | 'failed' | 'ready'
  readonly problem: string | null
  /** The customer's read: the rules that name this customer and the open rules for every customer. */
  readonly rules: readonly RuleRow[]
  /** The whole list, open rules in their order (each rule's number; the rules for every customer); [] when not read. */
  readonly all: readonly RuleRow[]
  /** The structures (each rule's summary); null: not read — the structure's name alone. */
  readonly structures: readonly StructureRow[] | null
  readonly write: boolean
  readonly pageHref: string
}

export function CustomerStructurePartView({ model, actions }: { model: CustomerStructurePartViewModel; actions?: { onNewRule: () => void; onEditRule: (rule: RuleRow) => void; onRetry: () => void } }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const ruleNo = (rule: RuleRow) => model.all.findIndex((each) => each.id === rule.id) + 1
  // The customer's read holds its own rules and the open rules for every customer; the whole list may hold more of the latter.
  const named = model.rules.filter((rule) => rule.party !== null)
  const wide = [...model.rules, ...model.all].filter((rule, index, list) => rule.party === null && rule.active && !rule.structure.closed && list.findIndex((each) => each.id === rule.id) === index)
  const rows = [...named, ...wide].sort((a, b) => (ruleNo(a) || 999) - (ruleNo(b) || 999))
  const byId = new Map((model.structures ?? []).map((row) => [row.id, row]))
  const answer =
    model.state !== 'ready' ? undefined : named.length ? (
      <WithBold text={(marker) => t(wide.length ? 'customer.rulesAndWide' : 'customer.rulesLine', { what: marker, count: wide.length })} bold={t('customer.rules', { count: named.length })} />
    ) : (
      <WithBold text={(marker) => t(wide.length ? 'customer.noneWide' : 'customer.noneLine', { what: marker, count: wide.length })} bold={t('customer.none')} />
    )
  const buttons = [
    ...(model.write
      ? [
          <Button key="new" size="sm" onClick={() => actions?.onNewRule()}>
            <Plus size={14} aria-hidden />
            {t('customer.newRule')}
          </Button>,
        ]
      : []),
    <PageLink key="page" href={model.pageHref} words={t('order.page')} />,
  ]
  return (
    <Section id="order-structures" title={t('customer.title')} icon={<SlidersVertical size={16} />} tone="violet" count={model.state === 'ready' ? rows.length : null} answer={answer} buttons={buttons} info={t('customer.info')}>
      {model.state === 'reading' ? (
        <PartReading rows={1} />
      ) : model.state === 'failed' ? (
        <Banner
          tone="danger"
          title={t('customer.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.problem ?? 'error.read')}
        </Banner>
      ) : rows.length === 0 ? null : (
        <ol className="fw-ostr-crows">
          {rows.map((rule) => {
            const row = byId.get(rule.structure.id)
            return (
              <li key={rule.id} className="fw-ostr-crow">
                <span className="fw-ostr-no">{ruleNo(rule) || '–'}</span>
                <span className="fw-ostr-grow">
                  <RuleChips rule={rule} />
                  <small className="fw-ostr-sub">
                    → <b>{rule.structure.name}</b>
                    {row ? ` · ${summaryWordsOf(t, row)}` : ''}
                  </small>
                </span>
                {rule.active ? null : <Tag tone="neutral">{t('rules.off')}</Tag>}
                {model.write ? (
                  <Button size="xs" variant="quiet" className="icon" aria-label={t('customer.edit')} title={t('customer.edit')} onClick={() => actions?.onEditRule(rule)}>
                    <Pencil size={14} aria-hidden />
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ol>
      )}
    </Section>
  )
}
