'use client'

import { Fragment, type ReactElement, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeftRight, ArrowRight, Check, ChevronDown, ChevronRight, ChevronUp, CircleHelp, History, Info, Layers, List, Lock, MessageSquare, MoreHorizontal, Pencil, Plus, Route, Search, SlidersVertical, Tag as TagIcon, TriangleAlert, Undo2, Users, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Select, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatTime } from '../../../../lib/i18n/format'
import { INTL_LOCALE, type Locale } from '../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { PageRefused } from '../../../../list-frame/ListRefused' // gh-b-34 (VS9)
// owr-s3-fin3 (finish audit row 21; prototype rules.js:130 `.note.info`): the design's note, as this area's windows draw it.
import { Note } from '../../../../lib/note/Note'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { TeamChip } from '../../../../lib/people-picture/view/TeamChip'
import { AnswerLine, Quiet, Section } from '../../../../lib/record-sections/Kit'
import { PageBand } from '../../../people/structure/parts/PageBand'
import { departmentIconOf } from '../../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../../lib/department/model'
import '../../../products/styles/routing/route/route.css'
import type { ChangesRead, RuleRow, RulesRead, StructureChange, StructureRow } from '../api'
import { CATEGORIES, categoryKeyOf, headOf, ORDER_STRUCTURES_NS, routeWordsOf, ruleMarkOf, rulePartsOf, rulesOf, summaryOf, tryOf, type RulePart, type TryReason, type Words } from '../model'
import { pageTimeZone } from '../../../../lib/i18n/clock'
import '../order-structures.css'

/**
 * owb-ss8 + owb-ss-lm4a (design § 5zj C; prototype rules.js rulesPage, LOOK MATCH) — Production › Order structures, as the prototype draws
 * it: the answer line on top ("3 structures and 3 rules. 1 open order follows a rule …" + "New rule…"), the RULES (one row each: its
 * number, the customer and category chips, → the structure with its summary, the open orders it gives, On/Off, up, down, change; a
 * never-used rule in a yellow box with "Move it above rule n"; the parts a rule above takes first; the fixed last line "Everything else →
 * the normal way"), "Try an order" (the rule that wins and why EVERY rule wins or not, read from the rules shown) beside "How it works",
 * the STRUCTURES (cards: name, route, team, people, rules and open orders; closed and kept), and — once anything changed — "Changes"
 * (owb-ss-lm4c: who changed a rule, a structure or one order by hand, and when; the newest six). Sales writes rules, the production
 * manager structures (by `may`). Draws one model; fetches nothing.
 */

export interface OrderStructuresViewModel {
  readonly state: 'reading' | 'failed' | 'ready'
  readonly problem: string | null
  readonly structures: readonly StructureRow[] | null
  readonly rules: RulesRead | null
  readonly may: { readonly manage: boolean; readonly write: boolean }
  /** The customers Try and a rule offer (null: not read). */
  readonly customers: readonly { readonly id: string; readonly name: string }[] | null
  /** Try's customer and category (null: the first of each list). */
  readonly tryTerms: { readonly partyId: string | null; readonly category: string | null }
  /** A rule being moved or switched (the arrows wait). */
  readonly moving: string | null
  readonly notice: Words | null
  /** "Changes" (owb-ss-lm4c): the newest changes and how many; null: not read yet (or not asked). */
  readonly changes?: ChangesRead | null
  /** The changes could not be read (a key of the catalogue). */
  readonly changesProblem?: string | null
  /** owr-s3-5: the factory's departments (a structure's own route as chips); absent: the route says its words only. */
  readonly departments?: readonly Department[]
  /**
   * owr-s3-fin3 (finish audit row 21; prototype rules.js:130): the routes made on ONE product for ONE customer, read before these rules —
   * each its words ("{product} · {customer}") and the address of the product's routing; none, or not read: no note (as the prototype).
   */
  readonly customerRoutes?: readonly { readonly id: string; readonly words: string; readonly href: string }[] | null
}

export interface OrderStructuresViewActions {
  readonly onRetry: () => void
  readonly onNewRule: () => void
  readonly onEditRule: (rule: RuleRow) => void
  readonly onToggle: (rule: RuleRow) => void
  readonly onUp: (rule: RuleRow) => void
  readonly onDown: (rule: RuleRow) => void
  readonly onAbove: (rule: RuleRow) => void
  readonly onReopenRule: (rule: RuleRow) => void
  readonly onNewStructure: () => void
  readonly onOpenStructure: (row: StructureRow) => void
  readonly onReopenStructure: (row: StructureRow) => void
  readonly onTryParty: (partyId: string | null) => void
  readonly onTryCategory: (category: string | null) => void
  readonly onDismissNotice: () => void
  readonly onRetryChanges?: () => void
}

type T = (key: string, params?: Words['params']) => string

/** A sentence whose first words are bold (the prototype's "<b>A structure</b> is a named way …"): the lead is bold when the text starts with it. */
export function Lead({ text, lead }: { text: string; lead: string }): ReactElement {
  return text.startsWith(lead) ? (
    <>
      <b>{lead}</b>
      {text.slice(lead.length)}
    </>
  ) : (
    <>{text}</>
  )
}

/** A category's word as a chip or a select option ("Jacket", "Gloves"); a code the catalogue does not know as it is. */
export const categoryWordOf = (t: T, category: string): string => (categoryKeyOf(category) ? t(categoryKeyOf(category)) : category)

/** A rule's "when" in words: "Seed Racing · Gloves", "Any customer · any category". */
export const whenWordsOf = (t: T, rule: Pick<RuleRow, 'party' | 'category'>): string =>
  `${rule.party?.name ?? t('rule.anyCustomer')} · ${rule.category ? categoryWordOf(t, rule.category) : t('rule.anyCategory')}`

/** A structure's one-line summary: "route as the product says · Team Tilde + Team Lena · Sam, Dina". */
export function summaryWordsOf(t: T, row: (Pick<StructureRow, 'teams' | 'people'> & { readonly route?: StructureRow['route'] }) | null | undefined, nameOf?: (departmentId: string) => string | null): string {
  const sum = summaryOf(row)
  // owr-s3-5 (R6 B6): the route as the structure has it (its steps, a ready-made route, its own), not always "as the product says".
  const route = routeWordsOf(row?.route, nameOf)
  return [t(route.key, route.params), sum.teams.join(' + ') || t('sum.teamByHand'), sum.people.join(', ')].filter(Boolean).join(' · ')
}

/** owr-s3-5: a department's short name by its id, from the page's departments (none read: null). */
export const deptNamesOf = (departments: readonly Department[] | undefined) => (departmentId: string): string | null => departments?.find((dept) => dept.id === departmentId)?.shortName ?? null

/**
 * owr-s3-10 (R-120, W2-6a; prototype rules.js:93 planStepsHTML, :160 `plsteps big`, v2.css:1326): a route as the design draws it — each
 * step a small flag in its department's tone with its icon and the step's number (its name as the flag's title and for a reader); `big`
 * (the structure window) adds the department's name in the flag and a chevron between the steps.
 */
export function RouteFlags({ steps, departments, empty, big = false }: { steps: readonly { readonly departmentId: string }[]; departments: readonly Department[] | undefined; empty: ReactNode; big?: boolean }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  if (steps.length === 0) return <>{empty}</>
  return (
    <span className={big ? 'fw-ostr-plsteps is-big' : 'fw-ostr-plsteps'}>
      {steps.map((step, index) => {
        const dept = departments?.find((each) => each.id === step.departmentId) ?? null
        const name = dept ? dept.shortName || dept.name : t('route.unknownDept', { n: index + 1 })
        const Icon = dept ? departmentIconOf(dept.icon) : null
        return (
          <span key={`${step.departmentId}-${index}`} className="fw-ostr-plstep">
            {big && index > 0 ? <ChevronRight size={12} aria-hidden className="fw-ostr-step-arr" /> : null}
            <span className={`fw-rt-flag ${dept ? departmentToneClass(dept.tone) : 'fw-dept-tone-slate'}`} title={big ? undefined : name}>
              {Icon ? <Icon size={12} aria-hidden /> : <Route size={12} aria-hidden />}
              {index + 1}
              {big ? ` ${name}` : <span className="nds-vh"> {name}</span>}
            </span>
          </span>
        )
      })}
    </span>
  )
}

/** The customer and category chips of a rule (blue for a named customer; dashed for "any"). */
export function RuleChips({ rule }: { rule: Pick<RuleRow, 'party' | 'category'> }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  return (
    <span className="fw-ostr-when">
      <Tag tone={rule.party ? 'info' : 'neutral'} className={rule.party ? 'fw-ostr-chip' : 'fw-ostr-chip is-any'}>
        <Users size={13} aria-hidden />
        {rule.party?.name ?? t('rule.anyCustomer')}
      </Tag>
      <Tag tone="neutral" className={rule.category ? 'fw-ostr-chip' : 'fw-ostr-chip is-any'}>
        <TagIcon size={13} aria-hidden />
        {rule.category ? categoryWordOf(t, rule.category) : t('rule.anyCategoryChip')}
      </Tag>
    </span>
  )
}

/** "Rule 1 takes the gloves of Seed Racing first, rule 2 the molded parts of Seed Racing." (at most three named, then "and n more"). */
function partsLineOf(t: T, parts: readonly RulePart[], ruleNo: (id: string) => number, nameOf: (partyId: string) => string): string {
  if (!parts.length) return ''
  const part = (x: RulePart) => {
    const who = x.partyId ? nameOf(x.partyId) : t('parts.everyCustomer')
    return x.category ? t('parts.kindOf', { kinds: categoryKeyOf(x.category) ? t(`categoryMany.${x.category}`) : x.category, who }) : t('parts.ordersOf', { who })
  }
  const [first, ...rest] = parts
  return [
    t('parts.first', { n: ruleNo(first!.ruleId), part: part(first!) }),
    ...rest.slice(0, 2).map((x) => t('parts.next', { n: ruleNo(x.ruleId), part: part(x) })),
    rest.length > 2 ? t('parts.more', { count: rest.length - 2 }) : '',
    t('parts.end'),
  ].join('')
}

export function OrderStructuresView({ model, actions }: { model: OrderStructuresViewModel; actions?: OrderStructuresViewActions }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const ready = model.state === 'ready' && model.structures && model.rules
  // gh-b-34 (glitch hunt V11-P17#1, VS9): a role with neither structures right (the page asks nothing; or a read answered 403) gets the
  // refusal ONCE, naming who keeps them — not the red "could not be read · You may not do this." of a failed read.
  if (model.state === 'failed' && model.problem === 'error.forbidden') {
    return (
      <div className="fw-ostr fw-ostr-page">
        <PageBand title={t('head.pageTitle')} meta={t('head.subtitle')} />
        <PageRefused body={t('refusedBody')} />
      </div>
    )
  }
  return (
    <div className="fw-ostr fw-ostr-page">
      <PageBand title={t('head.pageTitle')} meta={t('head.subtitle')} />
      {ready ? <HeadLine model={model} actions={actions} /> : null}
      {model.notice ? (
        <Banner
          tone={model.notice.key.startsWith('error.') ? 'danger' : 'success'}
          title={t(model.notice.key, model.notice.params)}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice()}>
              {t('notice.dismiss')}
            </Button>
          }
        />
      ) : null}
      {model.state === 'reading' ? (
        <div className="fw-ostr-skel" aria-busy="true">
          <Skeleton height={64} />
          <Skeleton height={96} />
          <Skeleton height={96} />
        </div>
      ) : !ready ? (
        <Banner
          tone="danger"
          title={t('failed')}
          action={
            // gh-b-34: "forbidden" never comes here (the refusal above; gh-s4: no read to try again) — a failed read may be tried again.
            <Button size="sm" onClick={() => actions?.onRetry()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.problem ?? 'error.read')}
        </Banner>
      ) : (
        <>
          <RulesSection model={model} actions={actions} />
          <div className="fw-ostr-two">
            <TrySection model={model} actions={actions} />
            <HowSection />
          </div>
          <StructuresSection model={model} actions={actions} />
          <ChangesSection model={model} actions={actions} />
          <CustomerRoutesNote routes={model.customerRoutes} />
        </>
      )}
    </div>
  )
}

/** The answer line on top: "3 structures and 3 rules. 1 open order follows a rule; 1 goes the normal way." + the never-used flag + "New rule…". */
function HeadLine({ model, actions }: { model: OrderStructuresViewModel; actions?: OrderStructuresViewActions }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const head = headOf(model.structures!, model.rules!.rules, model.rules!.neverUsed, { byHand: model.rules!.byHand, normalNow: model.rules!.normalNow })
  const rest = [
    t('head.byRule', { count: head.byRule }),
    head.byHand ? t('head.byHand', { count: head.byHand }) : '',
    head.normalNow !== null ? t('head.normal', { count: head.normalNow }) : t('head.end'),
  ].join('')
  return (
    <AnswerLine
      icon={<SlidersVertical size={18} />}
      tone="blue"
      doors={
        model.may.write ? (
          <Button size="sm" variant="primary" onClick={() => actions?.onNewRule()}>
            <Plus size={14} aria-hidden />
            {t('head.newRule')}
          </Button>
        ) : undefined
      }
    >
      <span className="fw-ostr-headline" role="status">
        <b>{t('head.title', { structures: t('head.structures', { count: head.structures }), rules: t('head.rules', { count: head.rules }) })}</b> {rest}
        {head.neverUsed > 0 ? (
          <>
            {' '}
            <Tag tone="warning" className="fw-ostr-flag">
              <TriangleAlert size={12} aria-hidden />
              {t('head.neverUsed', { count: head.neverUsed })}
            </Tag>
          </>
        ) : null}
      </span>
    </AnswerLine>
  )
}

function RulesSection({ model, actions }: { model: OrderStructuresViewModel; actions?: OrderStructuresViewActions }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const { open } = rulesOf(model.rules!.rules)
  const byId = new Map((model.structures ?? []).map((row) => [row.id, row]))
  const customers = model.customers ?? []
  const nameOf = (partyId: string) => customers.find((party) => party.id === partyId)?.name ?? open.find((rule) => rule.party?.id === partyId)?.party?.name ?? t('rule.thisCustomer')
  const ruleNo = (id: string) => open.findIndex((rule) => rule.id === id) + 1
  const held = model.moving !== null ? t('rules.moving') : null
  return (
    <Section id="rules" title={t('rules.title')} icon={<List size={16} />} tone="blue" count={open.length} answer={<Lead text={t('rules.answer')} lead={t('rules.answerLead')} />} info={t('rules.info')}>
      <ol className="fw-ostr-rules">
        {open.map((rule, index) => {
          const mark = ruleMarkOf(open, rule)
          const row = byId.get(rule.structure.id) ?? null
          const above = mark.kind === 'dead' && rule.deadBecause ? (open.find((each) => each.id === rule.deadBecause!.ruleId) ?? null) : null
          const parts = mark.kind === 'fits' ? partsLineOf(t, rulePartsOf(open, rule, customers.map((party) => party.id)), ruleNo, nameOf) : ''
          return (
            <li key={rule.id} className={`fw-ostr-rule${mark.kind !== 'fits' ? ' is-dead' : ''}${rule.active ? '' : ' is-off'}`}>
              <span className="fw-ostr-no">{index + 1}</span>
              <RuleChips rule={rule} />
              <span className="fw-ostr-arr" aria-hidden>
                <ArrowRight size={16} />
              </span>
              {row ? (
                <button type="button" className="fw-ostr-use" title={t('rules.openStructure')} onClick={() => actions?.onOpenStructure(row)}>
                  <b>{rule.structure.name}</b>
                  <small>{summaryWordsOf(t, row, deptNamesOf(model.departments))}</small>
                </button>
              ) : (
                <span className="fw-ostr-use is-plain">
                  <b>{rule.structure.name}</b>
                </span>
              )}
              <span className="fw-ostr-meta">
                {mark.kind === 'closedStructure' ? (
                  <Tag tone="warning" className="fw-ostr-flag">
                    <TriangleAlert size={12} aria-hidden />
                    {t('rules.closedStructure')}
                  </Tag>
                ) : mark.kind === 'dead' ? (
                  <Tag tone="warning" className="fw-ostr-flag">
                    <TriangleAlert size={12} aria-hidden />
                    {t('rules.neverUsed')}
                  </Tag>
                ) : (
                  <Tag tone={mark.count ? 'success' : 'neutral'}>{t('rules.fits', { count: mark.count })}</Tag>
                )}
              </span>
              {model.may.write ? (
                <span className="fw-ostr-acts">
                  <Button size="xs" variant={rule.active ? 'tonal' : 'secondary'} className="fw-ostr-onoff" aria-pressed={rule.active} title={t(rule.active ? 'rules.onHint' : 'rules.offHint')} heldReason={held} onClick={() => actions?.onToggle(rule)}>
                    {rule.active ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
                    {t(rule.active ? 'rules.on' : 'rules.off')}
                  </Button>
                  <Button size="xs" variant="quiet" className="icon" aria-label={t('rules.up', { n: index + 1 })} title={t('rules.upHint')} heldReason={index === 0 ? t('rules.first') : held} onClick={() => actions?.onUp(rule)}>
                    <ChevronUp size={16} aria-hidden />
                  </Button>
                  <Button size="xs" variant="quiet" className="icon" aria-label={t('rules.down', { n: index + 1 })} title={t('rules.downHint')} heldReason={index === open.length - 1 ? t('rules.last') : held} onClick={() => actions?.onDown(rule)}>
                    <ChevronDown size={16} aria-hidden />
                  </Button>
                  <Button size="xs" variant="quiet" className="icon" aria-label={t('rules.edit', { n: index + 1 })} title={t('rules.edit', { n: index + 1 })} onClick={() => actions?.onEditRule(rule)}>
                    <Pencil size={14} aria-hidden />
                  </Button>
                </span>
              ) : null}
              {mark.kind === 'dead' ? (
                <div className="fw-ostr-note is-warn">
                  <Info size={14} aria-hidden />
                  <span>{above ? t('rules.deadBecause', { n: mark.above, when: whenWordsOf(t, above) }) : t('rules.dead')}</span>
                  {model.may.write && rule.deadBecause ? (
                    <Button size="xs" onClick={() => actions?.onAbove(rule)} heldReason={held}>
                      <ArrowLeftRight size={14} aria-hidden />
                      {t('rules.moveUp', { n: mark.above })}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {parts ? (
                <div className="fw-ostr-note">
                  <Info size={14} aria-hidden />
                  <span>{parts}</span>
                </div>
              ) : null}
              {rule.note ? (
                <div className="fw-ostr-note">
                  <MessageSquare size={14} aria-hidden />
                  <span>{rule.note}</span>
                </div>
              ) : null}
            </li>
          )
        })}
        <li className="fw-ostr-rule is-last">
          <span className="fw-ostr-no" aria-hidden>
            <MoreHorizontal size={14} />
          </span>
          <span className="fw-ostr-when">
            <Tag tone="neutral" className="fw-ostr-chip is-any">
              {t('rules.everythingElse')}
            </Tag>
          </span>
          <span className="fw-ostr-arr" aria-hidden>
            <ArrowRight size={16} />
          </span>
          <span className="fw-ostr-use is-plain">
            <b>{t('rules.normalWay')}</b>
            <small>{t('rules.normalWayHint')}</small>
          </span>
          <span className="fw-ostr-meta">{model.rules!.normalNow != null ? <Tag tone="neutral">{t('rules.fits', { count: model.rules!.normalNow })}</Tag> : null}</span>
          <span className="fw-ostr-acts">
            <span className="fw-ostr-sub">{t('rules.alwaysLast')}</span>
          </span>
        </li>
      </ol>
      {model.may.write ? null : <LockLine>{t('rules.readOnly')}</LockLine>}
    </Section>
  )
}

function LockLine({ children }: { children: ReactNode }): ReactElement {
  return (
    <Quiet>
      <span className="fw-ostr-lock">
        <Lock size={13} aria-hidden />
        {children}
      </span>
    </Quiet>
  )
}

const REASON_KEY: Readonly<Record<TryReason, string>> = { wins: 'try.why.wins', off: 'try.why.off', closed: 'try.why.closed', customer: 'try.why.customer', category: 'try.why.category', above: 'try.why.above' }

function TrySection({ model, actions }: { model: OrderStructuresViewModel; actions?: OrderStructuresViewActions }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const { open } = rulesOf(model.rules!.rules)
  const customers = model.customers ?? []
  const partyId = model.tryTerms.partyId ?? customers[0]?.id ?? null
  const category = model.tryTerms.category ?? CATEGORIES[0]
  const answer = tryOf(open, { partyId, category })
  const winnerRow = answer.winner ? ((model.structures ?? []).find((row) => row.id === answer.winner!.structure.id) ?? null) : null
  return (
    <Section id="try" title={t('try.title')} icon={<Search size={16} />} tone="emerald" info={t('try.info')}>
      <div className="fw-ostr-try">
        <label className="fw-ostr-field">
          <span>{t('try.customer')}</span>
          <Select size="sm" value={partyId ?? ''} aria-label={t('try.customerLabel')} onChange={(event) => actions?.onTryParty(event.target.value || null)}>
            {customers.map((party) => (
              <option key={party.id} value={party.id}>
                {party.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="fw-ostr-field">
          <span>{t('try.category')}</span>
          <Select size="sm" value={category} aria-label={t('try.categoryLabel')} onChange={(event) => actions?.onTryCategory(event.target.value || null)}>
            {CATEGORIES.map((each) => (
              <option key={each} value={each}>
                {categoryWordOf(t, each)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <div className={`fw-ostr-res${answer.winner ? ' is-hit' : ''}`} role="status">
        {answer.winner ? <Check size={18} aria-hidden /> : <Info size={18} aria-hidden />}
        <span>
          <b>{answer.winner ? t('try.winsTo', { n: open.indexOf(answer.winner) + 1, name: answer.winner.structure.name }) : t('try.noRuleTo')}</b>
          <small>{answer.winner ? summaryWordsOf(t, winnerRow, deptNamesOf(model.departments)) : t('rules.normalWayShort')}</small>
        </span>
      </div>
      {answer.rows.length ? (
        <ul className="fw-ostr-trace">
          {answer.rows.map(({ rule, reason }, index) => (
            <li key={rule.id} className={reason === 'wins' ? 'is-hit' : undefined}>
              {reason === 'wins' ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
              <span className="fw-ostr-no">{index + 1}</span>
              <span className="fw-ostr-grow">{whenWordsOf(t, rule)}</span>
              <small>{t(REASON_KEY[reason])}</small>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}

function HowSection(): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  return (
    <Section id="how" title={t('how.title')} icon={<CircleHelp size={16} />} tone="slate" info={t('how.info')}>
      <div className="fw-ostr-how">
        {(['structure', 'rule', 'order'] as const).map((key, index) => (
          <div key={key} className="fw-ostr-how-r">
            <span className="fw-ostr-no">{index + 1}</span>
            <span>
              <Lead text={t(`how.${key}`)} lead={t(`how.lead.${key}`)} />
            </span>
          </div>
        ))}
        <div className="fw-ostr-how-r is-plain">
          <Users size={15} aria-hidden />
          <span>{t('how.customer')}</span>
        </div>
        <div className="fw-ostr-how-r is-plain">
          <Lock size={15} aria-hidden />
          <span>{t('how.kept')}</span>
        </div>
      </div>
    </Section>
  )
}

function StructuresSection({ model, actions }: { model: OrderStructuresViewModel; actions?: OrderStructuresViewActions }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const rows = model.structures!
  const open = rows.filter((row) => !row.closed)
  const closed = rows.filter((row) => row.closed)
  const closedRules = rulesOf(model.rules!.rules).closed
  return (
    <Section
      id="structures"
      title={t('structures.title')}
      icon={<Layers size={16} />}
      tone="violet"
      count={open.length}
      info={t('structures.info')}
      buttons={
        model.may.manage
          ? [
              <Button key="new" size="sm" onClick={() => actions?.onNewStructure()}>
                <Plus size={14} aria-hidden />
                {t('structures.new')}
              </Button>,
            ]
          : []
      }
    >
      {open.length === 0 ? (
        <Quiet>{t('structures.none')}</Quiet>
      ) : (
        <ul className="fw-ostr-cards">
          {open.map((row) => (
            <li key={row.id}>
              <button type="button" className="fw-ostr-card" onClick={() => actions?.onOpenStructure(row)}>
                <span className="fw-ostr-card-h">
                  <b>{row.name}</b>
                  <ChevronRight size={16} aria-hidden />
                </span>
                <RouteFlags steps={row.route?.kind === 'PRODUCT' ? [] : (row.route?.steps ?? [])} departments={model.departments} empty={<span className="fw-ostr-sub">{t('structures.steps')}</span>} />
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
                <span className="fw-ostr-card-f">
                  {row.usedByRules ? t('structures.rules', { count: row.usedByRules }) : t('structures.unused')}
                  {row.openOrders ? ` · ${t('rules.fits', { count: row.openOrders.count })}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {model.may.manage ? null : <LockLine>{t('structures.readOnly')}</LockLine>}
      {closed.length || closedRules.length ? (
        <div className="fw-ostr-closed">
          <h3 className="fw-ostr-h3">{t('structures.closed')}</h3>
          <ul className="fw-ostr-list">
            {closed.map((row) => (
              <li key={row.id}>
                <Layers size={14} aria-hidden />
                <span className="fw-ostr-grow">{row.name}</span>
                {model.may.manage ? (
                  <Button size="xs" onClick={() => actions?.onReopenStructure(row)}>
                    <Undo2 size={14} aria-hidden />
                    {t('structures.reopen')}
                  </Button>
                ) : null}
              </li>
            ))}
            {closedRules.map((rule) => (
              <li key={rule.id}>
                <List size={14} aria-hidden />
                <span className="fw-ostr-grow">
                  {whenWordsOf(t, rule)} → {rule.structure.name}
                </span>
                {model.may.write ? (
                  <Button size="xs" onClick={() => actions?.onReopenRule(rule)}>
                    <Undo2 size={14} aria-hidden />
                    {t('structures.reopen')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Section>
  )
}

/** A change's time as the prototype writes it ("26/11 08:00"), in the site's zone. */
export const changeTimeOf = (at: string, locale: Locale): string =>
  `${new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeZone: pageTimeZone(), day: '2-digit', month: '2-digit' }).format(new Date(at))} ${formatTime(at, { locale })}`

/** Who changed it: an office person by name; the system; else "Someone" (a face without a name). */
const whoOf = (t: T, change: StructureChange): string => (change.who.face === 'SYSTEM' ? t('changes.system') : (change.who.name ?? t('changes.someone')))

/**
 * One change in words (prototype rlog): "Rule added at place 1: Seed Racing · Gloves → Gloves · short way", "Rule 2 changed: … ⇒ …",
 * "Rule 2 (Any customer · Vest) switched off", "Rule “…” moved to place 1", "Structure added: Race team", "SO-2026-0107: chosen by
 * hand → Race team"; a rule with no number now says none.
 */
export function changeWordsOf(t: T, change: StructureChange): string {
  const when = change.when ? whenWordsOf(t, change.when) : ''
  const name = change.structure?.name ?? t('rules.normalWay')
  const now = `${when} → ${name}`
  const n = change.place
  const numbered = (key: string, params: Words['params'] = {}) => (n === null ? t(`changes.${key}NoN`, params) : t(`changes.${key}`, { n, ...params }))
  switch (change.kind) {
    case 'RULE_ADDED':
      return t('changes.ruleAdded', { place: n ?? '–', when, name })
    case 'RULE_CHANGED':
      return change.wasWhen || change.wasStructure ? numbered('ruleChanged', { was: `${change.wasWhen ? whenWordsOf(t, change.wasWhen) : when} → ${change.wasStructure?.name ?? name}`, now }) : numbered('ruleEdited', { now })
    case 'RULE_ON':
      return numbered('ruleOn', { when })
    case 'RULE_OFF':
      return numbered('ruleOff', { when })
    case 'RULE_MOVED':
      return t('changes.ruleMoved', { when, place: n ?? '–' })
    case 'RULE_CLOSED':
      return numbered('ruleClosed', { when })
    case 'RULE_REOPENED':
      return t('changes.ruleReopened', { place: n ?? '–', when })
    case 'STRUCTURE_ADDED':
      return t('changes.structureAdded', { name })
    case 'STRUCTURE_CHANGED':
      return t('changes.structureChanged', { name })
    case 'STRUCTURE_CLOSED':
      return t('changes.structureClosed', { name })
    case 'STRUCTURE_REOPENED':
      return t('changes.structureReopened', { name })
    case 'ORDER_BY_HAND':
      return t('changes.orderByHand', { order: change.order?.number ?? '', name })
    case 'ORDER_BACK':
      return t('changes.orderBack', { order: change.order?.number ?? '' })
  }
}

/** "Changes" (prototype rulesPage): shown once anything changed — the newest six, newest first: "26/11 08:00 · Otto · Rule … moved to place 1". */
function ChangesSection({ model, actions }: { model: OrderStructuresViewModel; actions?: OrderStructuresViewActions }): ReactElement | null {
  const t = useT(ORDER_STRUCTURES_NS)
  const locale = useLocale()
  if (model.changesProblem)
    return (
      <Section id="changes" title={t('changes.title')} icon={<History size={16} />} tone="slate" info={t('changes.info')}>
        <Banner
          tone="danger"
          title={t('changes.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetryChanges?.()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t(model.changesProblem)}
        </Banner>
      </Section>
    )
  const read = model.changes
  if (!read || read.count === 0) return null
  return (
    <Section id="changes" title={t('changes.title')} icon={<History size={16} />} tone="slate" count={read.count} info={t('changes.info')}>
      <ul className="fw-ostr-changes">
        {read.changes.map((change) => (
          <li key={change.id}>
            <History size={14} aria-hidden />
            <span>
              <b>
                <time dateTime={change.at}>{changeTimeOf(change.at, locale)}</time>
              </b>
              {` · ${whoOf(t, change)} · ${changeWordsOf(t, change)}`}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

/**
 * owr-s3-fin3 (finish audit row 21; prototype rules.js:130 — the page's LAST block, after "Changes"): `<div class="note info">{route
 * icon}<div class="body"><span class="b">2 routes made on ONE product for ONE customer are read before these rules:</span> {links joined
 * by ", "}.</div></div>`, each link "{product} · {customer}" opening the product's routing (the design's `.linkbtn`, base.css:143: the
 * link colour, 600 — the note's own 600 class). Drawn only when at least one such route is read.
 */
function CustomerRoutesNote({ routes }: { routes: OrderStructuresViewModel['customerRoutes'] }): ReactElement | null {
  const t = useT(ORDER_STRUCTURES_NS)
  if (!routes || routes.length === 0) return null
  return (
    <Note tone="info" icon={<Route aria-hidden />} lead={t('customerRoutes.lead', { count: routes.length })}>
      {routes.map((route, index) => (
        <Fragment key={route.id}>
          {index > 0 ? ', ' : null}
          <Button variant="link" inline wrap asChild>
            <Link href={route.href}>
              <span className="fw-note-lead">{route.words}</span>
            </Link>
          </Button>
        </Fragment>
      ))}
      .
    </Note>
  )
}
