'use client'

import { unitShort } from '@nexus/factory-domain/product/units/words'
import { useEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, PauseCircle, RotateCcw, Shirt, Trash2, Wrench, type LucideIcon } from 'lucide-react'
import { EmptyState, Field } from '@nexus/ui/components'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, Select, Skeleton, Tag } from '@nexus/ui/primitives'
import type { ProblemAnswer } from '@nexus/factory-domain/quality/problems/rules'
import { needsSecond } from '@nexus/factory-domain/quality/problems/rules'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { useDsLabels } from '../../../../lib/i18n/ds-labels'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { ProblemDetail } from '../api'
import { departmentsOf, NS, piecesOf, stepOf, whenOf, type OnProblems, type ProblemsModel } from '../model'

const ICON: Readonly<Record<ProblemAnswer, LucideIcon>> = { REPAIR: Wrench, MAKE_AGAIN: Shirt, AS_IS: Check, SCRAP: Trash2 }
const namesOf = (people: readonly { readonly name: string }[]): string => people.map((person) => person.name).join(', ')

/** The problem that stands open: what it is, and the one press that is next. */
export function AnswerPane({ model, onAction }: { readonly model: ProblemsModel; readonly onAction: OnProblems }) {
  const t = useT(NS)
  const locale = useLocale()
  const { detail, pickedId, prefix } = model
  // On a phone the problem opens under the list: it is brought into view when it is picked, never at the first drawing.
  const pane = useRef<HTMLElement>(null)
  const before = useRef(pickedId)
  useEffect(() => {
    if (detail && detail.problem.id === pickedId && before.current !== pickedId) {
      before.current = pickedId
      pane.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [detail, pickedId])
  if (!pickedId) return <div className="fw-problem-pane">{model.list && model.list.problems.length > 0 ? <EmptyState title={t(model.tab === 'done' ? 'pane.pickDone' : 'pane.pick')} /> : null}</div>
  if (!detail || detail.problem.id !== pickedId) {
    return (
      <div className="fw-problem-pane" role="status" aria-label={t('loading')}>
        <Skeleton height={40} />
        <Skeleton height={160} />
      </div>
    )
  }
  const { problem } = detail
  const line = [
    problem.basket?.code ?? problem.workOrder?.number,
    problem.what,
    problem.uom === 'PCS' ? t('pane.pieces', { count: Number(piecesOf(problem)) }) : `${piecesOf(problem)} ${unitShort(problem.uom, locale)}`,
    problem.toldBy ? t('pane.toldBy', { who: problem.toldBy, at: whenOf(problem.since, model.now, locale) }) : problem.workerHidden ? t('pane.toldNoName', { at: whenOf(problem.since, model.now, locale) }) : whenOf(problem.since, model.now, locale),
  ]
  return (
    <section ref={pane} className="fw-problem-pane" aria-label={problem.title}>
      <header className="fw-problem-head">
        <div className="fw-problem-stack">
          <h2>{problem.title}</h2>
          <span className="fw-problem-hint">{line.filter(Boolean).join(' · ')}</span>
        </div>
        {problem.stopped ? (
          <Tag tone="danger">
            <PauseCircle size={12} aria-hidden /> {t('stopped')}
          </Tag>
        ) : null}
      </header>
      {problem.description ? <p className="fw-problem-words">{problem.description}</p> : null}
      {model.photos && model.photos.length > 0 ? (
        <div className="fw-problem-photos">
          {model.photos.map((address, index) => (
            <a key={address} href={address} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={address} alt={t('pane.photo', { n: index + 1 })} />
            </a>
          ))}
        </div>
      ) : null}
      <Next detail={detail} model={model} onAction={onAction} />
      <footer className="fw-problem-foot">
        <Link href={`${prefix}/quality/ncr/${problem.id}`}>{t('pane.more')}</Link>
        {problem.customer && problem.answered === null && problem.tab !== 'DONE' ? <Link href={`${prefix}/quality/ncr/${problem.id}?tab=disposition`}>{t('pane.askCustomer')}</Link> : null}
        {problem.tab === 'TO_DECIDE' && problem.answered === null && detail.answers.some((one) => one.may) ? (
          <Button size="sm" variant="ghost" onClick={() => onAction({ type: 'press', press: 'mistake' })}>
            {t('pane.mistake')}
          </Button>
        ) : null}
      </footer>
    </section>
  )
}

type Part = { readonly detail: ProblemDetail; readonly model: ProblemsModel; readonly onAction: OnProblems }

function Next({ detail, model, onAction }: Part) {
  const t = useT(NS)
  const locale = useLocale()
  const { problem } = detail
  const { answered } = problem
  const held = model.busyId === problem.id ? t('held.busy') : undefined
  if (problem.stage === 'CLOSED' || problem.stage === 'CANCELLED') {
    return (
      <Said text={answered ? <Answered answered={answered} /> : t('ended.CANCELLED')}>
        {model.mayRaise ? (
          <Button heldReason={held} onClick={() => onAction({ type: 'press', press: 'again' })}>
            <RotateCcw size={14} aria-hidden /> {t('press.again')}
          </Button>
        ) : null}
      </Said>
    )
  }
  if (!answered) return <Question detail={detail} model={model} onAction={onAction} />
  const who = answered.by ? t('answered.by', { who: answered.by, at: whenOf(answered.at, model.now, locale) }) : null
  if (answered.waitsForYes) {
    return (
      <Said text={<Answered answered={answered} />} hint={who} note={detail.yes?.may ? t('yes.note') : answered.mine ? t('yes.waitsFor', { who: namesOf(detail.yes?.who ?? []) || t('yes.nobody') }) : t('yes.waits', { who: namesOf(detail.yes?.who ?? []) || t('yes.nobody') })}>
        {detail.yes?.may ? (
          <Button variant="primary" heldReason={held} onClick={() => onAction({ type: 'press', press: 'yes' })}>
            <Check size={14} aria-hidden /> {t('press.yes')}
          </Button>
        ) : null}
        {detail.mayTakeBack ? (
          <Button heldReason={held} onClick={() => onAction({ type: 'press', press: 'takeBack' })}>
            <RotateCcw size={14} aria-hidden /> {t(detail.yes?.may ? 'press.no' : 'press.takeBack')}
          </Button>
        ) : null}
      </Said>
    )
  }
  return (
    <Said text={<Answered answered={answered} />} hint={who} note={answered.done ? (detail.mayClose ? null : t('close.waits', { who: namesOf(detail.closers) || t('yes.nobody') })) : detail.mayCarry ? t('carry.note') : t('carry.elsewhere')}>
      {detail.mayCarry ? (
        <Button variant="primary" heldReason={held} onClick={() => onAction({ type: 'press', press: 'carry' })}>
          {t('press.carry')}
        </Button>
      ) : null}
      {detail.mayClose ? (
        <Button variant="primary" heldReason={held} onClick={() => onAction({ type: 'press', press: 'close' })}>
          <Check size={14} aria-hidden /> {t('press.close')}
        </Button>
      ) : null}
    </Said>
  )
}

function Answered({ answered }: { readonly answered: NonNullable<ProblemDetail['problem']['answered']> }) {
  const t = useT(NS)
  const words = answered.words && !/^(Repair it|Make it again; this one is scrap|Take it as it is|Scrap it)\.$/.test(answered.words) ? answered.words : null
  return (
    <>
      <strong>{answered.answer ? t(`answer.${answered.answer}`) : t('answered.elsewhere')}</strong>
      {words ? <span> {words}</span> : null}
    </>
  )
}

function Said({ text, hint, note, children }: { readonly text: ReactNode; readonly hint?: string | null; readonly note?: string | null; readonly children?: ReactNode }) {
  const t = useT(NS)
  return (
    <div className="fw-problem-said">
      <span className="fw-problem-label">{t('answered.title')}</span>
      <p>{text}</p>
      {hint ? <span className="fw-problem-hint">{hint}</span> : null}
      {note ? <p className="fw-problem-hint">{note}</p> : null}
      <div className="fw-problem-acts">{children}</div>
    </div>
  )
}

/** "What do we do?": the answers as big cards; one that needs somebody else says who. */
function Question({ detail, model, onAction }: Part) {
  const t = useT(NS)
  const ds = useDsLabels()
  const { problem } = detail
  const { draft } = model
  const change = (over: Partial<typeof draft>) => onAction({ type: 'draft', draft: { ...draft, ...over } })
  const step = stepOf(detail, draft)
  const departments = departmentsOf(detail)
  const place = step?.department ?? step?.name ?? ''
  const mayAny = detail.answers.some((one) => one.may && one.held === null)
  const material = problem.workOrder === null
  const busy = model.busyId === problem.id ? t('held.busy') : undefined
  if (detail.openAction) {
    return (
      <Said text={t('open.words')}>
        <Button asChild>
          <Link href={`${model.prefix}/quality/ncr/${problem.id}`}>{t('open.go')}</Link>
        </Button>
      </Said>
    )
  }
  return (
    <>
      <h3 className="fw-problem-label">{t('ask.title')}</h3>
      <div className="fw-problem-cards" role="radiogroup" aria-label={t('ask.title')}>
        {detail.answers.map(({ answer, may, held, ask }) => {
          const Icon = ICON[answer]
          const why = held ? t(`held.${held}`) : may ? null : ask.length > 0 ? t('held.ask', { who: namesOf(ask.slice(0, 2)) }) : t('held.nobody')
          return (
            <SelectableCard labels={ds.selectableCard} key={answer} role="radio" selected={draft.answer === answer} heldReason={why} onSelect={() => change({ answer })} title={<span className="fw-problem-tags"><Icon size={16} aria-hidden /> {t(`answer.${answer}`)}</span>}>
              <span className="fw-problem-hint">{why ?? (answer === 'REPAIR' && place ? t('answer.REPAIRsub', { place }) : t(`answer.${answer}sub`))}</span>
            </SelectableCard>
          )
        })}
      </div>
      <p className="fw-problem-hint">
        <Link href={material ? `${model.prefix}/quality/ncr/${problem.id}?tab=disposition` : `${model.prefix}/production/scrap`}>{t(material ? 'ask.material' : 'ask.second')}</Link>
      </p>
      {draft.answer ? (
        <div className="fw-problem-form">
          {draft.answer === 'REPAIR' && departments.length > 1 ? (
            <Field label={t('ask.place')}>
              <Select value={departments.find((one) => one.name === place)?.id ?? ''} onChange={(event) => change({ stepId: event.target.value })}>
                {departments.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label={draft.answer === 'REPAIR' && place ? t('ask.wordFor', { place }) : t('ask.word')}>
            <Textarea honourRows rows={2} maxLength={1000} value={draft.words} onChange={(event) => change({ words: event.target.value })} />
          </Field>
          <div className="fw-problem-acts">
            <Button variant="primary" heldReason={busy} onClick={() => onAction({ type: 'answer', close: false })}>
              <Check size={14} aria-hidden /> {t(`answer.${draft.answer}`)}
            </Button>
            {detail.closes && !needsSecond(draft.answer) ? (
              <Button heldReason={busy} onClick={() => onAction({ type: 'answer', close: true })}>
                {t('press.andClose')}
              </Button>
            ) : null}
            {needsSecond(draft.answer) ? <span className="fw-problem-hint">{t('ask.second2')}</span> : null}
          </div>
        </div>
      ) : mayAny ? null : (
        <p className="fw-problem-hint">{t('ask.notYou')}</p>
      )}
    </>
  )
}
