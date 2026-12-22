'use client'

import Link from 'next/link'
import { Check, Hand, Lightbulb, MessageSquareWarning, MoreHorizontal, PauseCircle, Play, Plus, ThumbsUp } from 'lucide-react'
import { Banner, Card, EmptyState, Menu } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Skeleton, Tag } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { StepUpDialog } from '../../_shared/parts'
import { ProblemTabs } from '../../_tabs/ProblemTabs'
import type { Problem, StoppedHold, ToldRow } from '../api'
import { chipsOf, NEW_PROBLEM, NS, showsIn, whenOf, type OnProblems, type ProblemsModel } from '../model'
import { AnswerPane } from './AnswerPane'
import { RaiseDialog } from './RaiseDialog'
import '../problems.css'

/**
 * Problems: what is wrong at the left, one answer at the right (on a phone one under the other). What stands still is let go from its own
 * row; what the floor tells the office is read and put away. View only.
 */
export function ProblemsView({ model, onAction }: { readonly model: ProblemsModel; readonly onAction: OnProblems }) {
  const t = useT(NS)
  const { prefix, list } = model
  const counts = { decide: list?.counts.toDecide ?? null, hold: model.stopped?.holds.length ?? null, floor: model.told?.told.filter((row) => !row.away).length ?? null }
  return (
    <div className="fw-problem">
      <div className="fw-problem-top">
        <ProblemTabs on={model.tab} prefix={prefix} tabs={model.tabs} counts={counts} />
        <div className="fw-problem-acts">
          {model.mayRaise ? (
            <Button variant="primary" onClick={() => onAction({ type: 'raise', draft: NEW_PROBLEM })}>
              <Plus size={14} aria-hidden /> {t('raise.open')}
            </Button>
          ) : null}
          <Menu
            align="right"
            items={[
              { id: 'all', label: t('more.all'), href: `${prefix}/quality/ncr` },
              { id: 'holds', label: t('more.holds'), href: `${prefix}/quality/holds` },
            ]}
            label={<MoreHorizontal size={16} aria-hidden />}
            triggerProps={{ 'aria-label': t('more.label') }}
          />
        </div>
      </div>
      {model.problem ? <Banner tone="danger" title={t(model.problem)} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('retry')}</Button>} /> : null}
      {model.tab === 'hold' ? <Stopped model={model} onAction={onAction} /> : model.tab === 'floor' ? <Told model={model} onAction={onAction} /> : <Problems model={model} onAction={onAction} />}
      {model.raise ? <RaiseDialog draft={model.raise} model={model} onAction={onAction} /> : null}
      <StepUpDialog state={model.stepUp} onSubmit={(code) => onAction({ type: 'code', code })} onCancel={() => onAction({ type: 'codeClose' })} />
    </div>
  )
}

type Part = { readonly model: ProblemsModel; readonly onAction: OnProblems }

function Waiting() {
  const t = useT(NS)
  return (
    <div className="fw-problem-wait" role="status" aria-label={t('loading')}>
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} height={48} />
      ))}
    </div>
  )
}

function Problems({ model, onAction }: Part) {
  const t = useT(NS)
  const { list, going } = model
  const done = model.tab === 'done'
  const shown = list?.problems.filter((problem) => showsIn(problem, model.show)) ?? []
  const chips = list && !done ? chipsOf(list.problems) : []
  return (
    <Card>
      {!list && !model.problem ? <Waiting /> : null}
      {list ? (
        <div className="fw-problem-two">
          <div className="fw-problem-list">
            {list.more ? <Banner tone="info" title={t('many')} /> : null}
            {chips.length > 0 ? (
              <div className="fw-problem-chips" role="group" aria-label={t('show.label')}>
                {chips.map((show) => (
                  <FilterChip key={show} pressed={model.show === show} onClick={() => onAction({ type: 'show', show })}>
                    {t(`show.${show}`)}
                  </FilterChip>
                ))}
              </div>
            ) : null}
            {shown.length === 0 ? <EmptyState icon={<Check size={20} aria-hidden />} title={t(done ? 'empty.done' : 'empty.decide')} /> : <Rows problems={shown} model={model} onAction={onAction} />}
            {going && going.length > 0 ? (
              <>
                <h2 className="fw-problem-half">{t('going', { count: going.length })}</h2>
                <Rows problems={going} model={model} onAction={onAction} />
              </>
            ) : null}
          </div>
          <AnswerPane model={model} onAction={onAction} />
        </div>
      ) : null}
    </Card>
  )
}

function Rows({ problems, model, onAction }: Part & { readonly problems: readonly Problem[] }) {
  const t = useT(NS)
  const locale = useLocale()
  return (
    <ul className="fw-problem-rows">
      {problems.map((problem) => {
        const line = [problem.basket?.code ?? problem.workOrder?.number, problem.what, problem.customer ?? problem.supplier].filter(Boolean).join(' · ')
        const state = problem.answered?.waitsForYes ? t('state.waits') : problem.answered?.done && problem.tab === 'WORK' ? t('state.answered') : null
        return (
          <li key={problem.id}>
            <button type="button" className="fw-problem-row" aria-current={model.pickedId === problem.id} onClick={() => onAction({ type: 'pick', id: problem.id })}>
              <span className="fw-problem-stack">
                <strong>{problem.title}</strong>
                {line ? <span className="fw-problem-hint">{line}</span> : null}
                {problem.critical || problem.stopped || state ? (
                  <span className="fw-problem-tags">
                    {problem.critical ? <Tag tone="danger">{t('critical')}</Tag> : null}
                    {problem.stopped ? (
                      <Tag tone="danger">
                        <PauseCircle size={12} aria-hidden /> {t('stopped')}
                      </Tag>
                    ) : null}
                    {state ? <Tag tone={problem.answered?.waitsForYes ? 'warning' : 'info'}>{state}</Tag> : null}
                  </span>
                ) : null}
              </span>
              <span className="fw-problem-stack fw-problem-side">
                <span className="fw-problem-hint">{whenOf(problem.closedAt ?? problem.since, model.now, locale)}</span>
                <span className="fw-problem-hint">{problem.owner?.name ?? (model.tab === 'done' ? t(`ended.${problem.stage === 'CANCELLED' ? 'CANCELLED' : 'CLOSED'}`) : t('nobody'))}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function Stopped({ model, onAction }: Part) {
  const t = useT(NS)
  const { stopped } = model
  return (
    <Card>
      {!stopped && !model.problem ? <Waiting /> : null}
      {stopped?.more ? <Banner tone="info" title={t('many')} /> : null}
      {stopped && stopped.holds.length === 0 ? <EmptyState icon={<Check size={20} aria-hidden />} title={t('empty.hold')} /> : null}
      {stopped && stopped.holds.length > 0 ? (
        <ul className="fw-problem-lines">
          {stopped.holds.map((hold) => (
            <HoldLine key={hold.id} hold={hold} model={model} onAction={onAction} />
          ))}
        </ul>
      ) : null}
    </Card>
  )
}

function HoldLine({ hold, model, onAction }: Part & { readonly hold: StoppedHold }) {
  const t = useT(NS)
  const locale = useLocale()
  const { prefix } = model
  const said = [hold.goods && hold.goods !== hold.what ? hold.goods : null, hold.customer, hold.words].filter(Boolean).join(' · ')
  return (
    <li className="fw-problem-line">
      <Hand size={16} aria-hidden />
      <span className="fw-problem-stack">
        <strong>{hold.what}</strong>
        <span>{hold.reason}</span>
        {said ? <span className="fw-problem-hint">{said}</span> : null}
        <span className="fw-problem-hint">{[t('hold.since', { at: whenOf(hold.since, model.now, locale) }), hold.owner].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="fw-problem-acts">
        {hold.problem ? (
          <Button size="sm" variant="primary" asChild>
            <Link href={`${prefix}/quality/ncr/decide?problem=${hold.problem.id}`}>{t('hold.decide')}</Link>
          </Button>
        ) : hold.kind === 'PLAIN' && hold.mayLetGo ? (
          <Button size="sm" variant="primary" heldReason={model.busyId === hold.id ? t('held.busy') : undefined} onClick={() => onAction({ type: 'letGo', hold })}>
            <Play size={14} aria-hidden /> {t('hold.letGo')}
          </Button>
        ) : hold.kind === 'QUALITY' && hold.mayLetGo ? (
          <Button size="sm" asChild>
            <Link href={`${prefix}/quality/holds?open=${hold.id}`}>{t('hold.letGoQuality')}</Link>
          </Button>
        ) : hold.workOrder ? (
          <Button size="sm" asChild>
            <Link href={`${prefix}/production/work-orders/${hold.workOrder.id}`}>{t('hold.open')}</Link>
          </Button>
        ) : (
          <span className="fw-problem-hint">{t('hold.byQuality')}</span>
        )}
      </span>
    </li>
  )
}

const KIND_ICON = { IDEA: Lightbulb, WRONG: MessageSquareWarning, THANKS: ThumbsUp } as const

function Told({ model, onAction }: Part) {
  const t = useT(NS)
  const { told } = model
  const waiting = told?.told.filter((row) => !row.away) ?? []
  const away = told?.told.filter((row) => row.away) ?? []
  return (
    <Card>
      {!told && !model.problem ? <Waiting /> : null}
      {told?.more ? <Banner tone="info" title={t('many')} /> : null}
      {told && waiting.length === 0 ? <EmptyState icon={<Check size={20} aria-hidden />} title={t('empty.floor')} description={t('empty.floorSub')} /> : null}
      {waiting.length > 0 ? (
        <ul className="fw-problem-lines">
          {waiting.map((row) => (
            <ToldLine key={row.id} row={row} model={model} onAction={onAction} />
          ))}
        </ul>
      ) : null}
      {away.length > 0 ? (
        <div className="fw-problem-half">
          <Checkbox checked={model.awayToo} onChange={(event) => onAction({ type: 'awayToo', on: event.target.checked })} label={t('told.awayToo', { count: away.length })} />
        </div>
      ) : null}
      {model.awayToo && away.length > 0 ? (
        <ul className="fw-problem-lines">
          {away.map((row) => (
            <ToldLine key={row.id} row={row} model={model} onAction={onAction} />
          ))}
        </ul>
      ) : null}
    </Card>
  )
}

function ToldLine({ row, model, onAction }: Part & { readonly row: ToldRow }) {
  const t = useT(NS)
  const locale = useLocale()
  const Icon = KIND_ICON[row.kind]
  const held = model.busyId === row.id ? t('held.busy') : undefined
  return (
    <li className="fw-problem-line">
      <Icon size={16} aria-hidden />
      <span className="fw-problem-stack">
        <strong>{row.words ?? t(row.voiceFileId ? 'told.voice' : `told.only.${row.kind}`)}</strong>
        <span className="fw-problem-hint">{[t(`told.kind.${row.kind}`), row.name ?? t('told.noName'), whenOf(row.at, model.now, locale)].join(' · ')}</span>
        {row.away ? <span className="fw-problem-hint">{t('told.away', { who: row.away.by ?? '–', at: whenOf(row.away.at, model.now, locale) })}</span> : null}
      </span>
      <span className="fw-problem-acts">
        {row.voiceFileId ? (
          <Button size="sm" onClick={() => onAction({ type: 'listen', row })}>
            <Play size={14} aria-hidden /> {t('told.listen')}
          </Button>
        ) : null}
        {row.kind === 'WRONG' && !row.away && model.mayRaise ? (
          <Button size="sm" onClick={() => onAction({ type: 'toProblem', row })}>
            {t('told.toProblem')}
          </Button>
        ) : null}
        {row.mayPutAway ? (
          <Button size="sm" variant={row.away ? 'secondary' : 'primary'} heldReason={held} onClick={() => onAction({ type: 'told', row, away: !row.away })}>
            {t(row.away ? 'told.bringBack' : 'told.putAway')}
          </Button>
        ) : null}
      </span>
    </li>
  )
}

