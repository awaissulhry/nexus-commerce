'use client'

import { useState } from 'react'
import { ArrowRight, History } from 'lucide-react'
import { Button, FilterChip, Tag } from '@nexus/ui/primitives'
import { departmentByNo, unknownDepartment, type Department } from '../../department/model'
import { DeptChip } from '../../department/view/DeptChip'
import { useDepartmentWords } from '../../department/words'
import { lifeChipOf } from '../../order-cells/model' // owr-b-35 (35.b6): a state in plain words
import { StateChip } from '../../order-cells/view/StateChip'
import { useCellWords } from '../../order-cells/words' // owr-b-35 (35.b6)
import type { ReadPictures } from '../../record-picture/cache'
import type { PictureSource } from '../../record-picture/model'
import { RecordPicture } from '../../record-picture/view/RecordPicture'
import { TabLink } from '../../tab-link/TabLink'
import { Avatar } from '../../record-thread/parts/Avatar' // owr-b-35 (35.b7): Who as the design's face (prototype rec.js:575 `avatar(f2, 22)`)
import { logIconOf } from '../icons'
import { actionKeyOf, CHANGE_KINDS, partLabelOf, rowKindOf, subjectKeyOf, whatKeyOfRow, whoViewOf, type ChangeKind, type ChangeLogState, type LogRow, type LogValue } from '../model'
import { useChangeLogWords, type ChangeLogWords } from '../words'
import '../change-log.css'

/** The log's view model: its state (use-change-log.ts), the departments (useDepartments), the record a picture value belongs to. */
export interface ChangeLogModel {
  readonly rows: ChangeLogState['rows']
  readonly status: ChangeLogState['status']
  readonly more: ChangeLogState['more']
  /** For a DEPT value and a DEPARTMENT face: the host's `useDepartments(api).departments` (the fixed table until it answers). */
  readonly departments: readonly Department[]
  /** The record whose picture a PICTURE value is (its batch read); absent: a picture value says its words. */
  readonly picture?: { readonly source: PictureSource; readonly recordId: string; readonly number: string; readonly read?: ReadPictures | null } | null
  /** owr-s2-17 (look M-7; P/rec.js storiesTable): the design's chips All · Asks · Lines · Dates · Design · Status over the rows read; absent: none. */
  readonly kinds?: boolean
  /** Where the thing that a row is about stands on the host's page; absent or null: its words are no link. */
  readonly doorOf?: ((row: LogRow) => string | null) | undefined
}

export interface ChangeLogActions {
  /** "Load more" (the next page by the answer's cursor); absent: no button. */
  readonly onMore?: () => void
  /** "Try again" after a failed read. */
  readonly onRetry?: () => void
}

/**
 * owb-b4 w4.4 (design § 8, § 5zk C, § 5zl) — the ONE change log of an order, in every door: on a PC a table, on a phone a list — the
 * part's OWN room decides (a container query: a narrow page beside an open chat is a phone's room too), never the window. Who is drawn
 * from the face only (a name on PERSON; "The factory", "You", "Office", "Nexus"; a department's chip). One icon per action (the answer's
 * lucide id; unknown: a plain dot). A reason shows only when the answer has one (a portal row never has: the server's wall). "Load more"
 * through the host's port. It draws its model only.
 * owr-b-35 (35.b4–35.b7; S2 look round 7 M-48, shared-asks 2026-12-01 08:55): the table is the design's Changes table (prototype
 * js/rec.js:575 storiesTable — the office's Changes tab and the customer's "Asks & changes" window alike): When ("26/11 07:30", plain) ·
 * What (its icon and the noun, model.ts whatKeyOfRow) · Before → after (the before quiet, the after bold, plain words) · Why · the answer
 * (the ask's answer chip, the reason) · Who (a face and the name). The list (a phone) says the same words. The design's row act
 * "Restore as before" is KEPT where it is: the page's ONE door in the section's head (S2's HistorySection, the latest revision), never a
 * row act of the log (a log row carries no revision to put back).
 */
export function ChangeLog({ model: given, actions }: { model: ChangeLogModel; actions?: ChangeLogActions }) {
  const words = useChangeLogWords()
  const { t } = words
  // owr-s2-17 (look M-7): the kind chips filter the rows read (each chip its count; a kind with none is held, "All" never).
  const [kind, setKind] = useState<ChangeKind>('all')
  // owr-s2-28 step 7: a story (the customer's ask) counts as an ask (rowKindOf).
  const counted = (which: ChangeKind) => (which === 'all' ? given.rows.length : given.rows.filter((row) => rowKindOf(row) === which).length)
  const shown = given.kinds && kind !== 'all' ? given.rows.filter((row) => rowKindOf(row) === kind) : given.rows
  const model = { ...given, rows: shown }
  const chips =
    given.kinds && given.rows.length > 0 ? (
      <div className="fw-clog-kinds" role="group" aria-label={t('kind.label')}>
        {CHANGE_KINDS.map((which) => {
          const n = counted(which)
          return (
            <FilterChip key={which} size="md" pressed={kind === which} disabled={which !== 'all' && n === 0} onClick={() => setKind(which)}>
              {t(`kind.${which}`)} <span className="fw-clog-kind-n">{n}</span>
            </FilterChip>
          )
        })}
      </div>
    ) : null
  if (given.kinds && given.rows.length > 0 && shown.length === 0) {
    return (
      <div className="fw-clog">
        {chips}
        <p className="fw-clog-quiet">{t('kind.none')}</p>
      </div>
    )
  }
  if (model.rows.length === 0) {
    if (model.status === 'reading')
      return (
        <div className="fw-clog" aria-busy>
          <p className="fw-clog-quiet" role="status">
            <History className="fw-clog-icon" aria-hidden />
            {t('reading')}
          </p>
        </div>
      )
    if (model.status === 'failed')
      return (
        <div className="fw-clog">
          <p className="fw-clog-quiet" role="alert">
            {t('failed')}
          </p>
          {actions?.onRetry ? (
            <div className="fw-clog-more">
              <Button onClick={actions.onRetry}>{t('retry')}</Button>
            </div>
          ) : null}
        </div>
      )
    return (
      <div className="fw-clog">
        <p className="fw-clog-quiet">
          <History className="fw-clog-icon" aria-hidden />
          {t('empty')}
        </p>
      </div>
    )
  }
  return (
    <div className="fw-clog">
      {chips}
      <div className="fw-clog-scroll">
        <table className="fw-clog-table">
          <caption className="nds-vh">{t('caption')}</caption>
          {/* owr-b-35 (35.b4; prototype rec.js:575): When · What · Before → after · Why · the answer · Who */}
          <thead>
            <tr>
              <th scope="col">{t('head.when')}</th>
              <th scope="col">{t('head.what')}</th>
              <th scope="col">{t('head.beforeAfter')}</th>
              <th scope="col">{t('head.why')}</th>
              <th scope="col">{t('head.who')}</th>
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => (
              <tr key={row.id} data-row={row.id}>
                <td className="fw-clog-when">
                  <time dateTime={row.at} title={words.when(row.at)}>
                    {words.short(row.at)}
                  </time>
                </td>
                <td>
                  <What row={row} words={words} door={model.doorOf?.(row) ?? null} mark />
                </td>
                <td>
                  <BeforeAfter row={row} model={model} words={words} />
                </td>
                <td>
                  <Why row={row} words={words} />
                </td>
                <td>
                  <Who row={row} model={model} words={words} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="fw-clog-list" aria-label={t('caption')}>
        {model.rows.map((row) => (
          <li key={row.id} className="fw-clog-item" data-row={row.id}>
            <span className="fw-clog-mark">
              <ActionMark icon={row.icon} />
            </span>
            <div className="fw-clog-item-body">
              <What row={row} words={words} door={model.doorOf?.(row) ?? null} why />
              {/* No column to fill here: a row with nothing before and nothing after says no "—". */}
              {row.from || row.to ? <BeforeAfter row={row} model={model} words={words} /> : null}
              <div className="fw-clog-meta">
                <Who row={row} model={model} words={words} />
                <span aria-hidden>·</span>
                <time dateTime={row.at} title={words.when(row.at)}>
                  {words.short(row.at)}
                </time>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <More model={model} actions={actions} words={words} />
    </div>
  )
}

function ActionMark({ icon }: { icon: string }) {
  const Icon = logIconOf(icon)
  return Icon ? <Icon className="fw-clog-icon" aria-hidden /> : <span className="fw-clog-dot" aria-hidden />
}

/**
 * Who: from the face only. owr-b-35 (35.b7; prototype js/rec.js:575 `avatar(f2, 22)` + `<span class="small">name</span>`): a face of
 * letters (never a picture) and the name or the face's word; a department keeps its chip (the floor's face names no person).
 */
function Who({ row, model, words }: { row: LogRow; model: ChangeLogModel; words: ChangeLogWords }) {
  const dept = useDepartmentWords()
  const who = whoViewOf(row.who)
  if (who.kind === 'department') return <DeptChip dept={departmentByNo(model.departments, who.no) ?? unknownDepartment(who.no, dept('unknown', { no: who.no }))} />
  const name = who.kind === 'name' ? who.name : words.t(who.key)
  return (
    <span className="fw-clog-face">
      <Avatar name={name} size="sm" />
      <span className="fw-clog-who">{name}</span>
    </span>
  )
}

/**
 * What: the action's icon (table) and the words of WHAT changed (owr-b-35 35.b5: the design's noun, model.ts whatKeyOfRow), the part it
 * is about (never the order's own number: partLabelOf). `why` (the list, a phone): the ask's answer and the reason under it too — the
 * table gives them their own column (Why).
 */
function What({ row, words, door, mark = false, why = false }: { row: LogRow; words: ChangeLogWords; door: string | null; mark?: boolean; why?: boolean }) {
  const subject = subjectKeyOf(row.subject)
  const part = partLabelOf(row.subject)
  return (
    <span className="fw-clog-what">
      <span className="fw-clog-action">
        {mark ? <ActionMark icon={row.icon} /> : null}
        {/* owr-s2-28 step 7: a story says its own words, its answer as a chip (P/rec.js storiesTable "Why · the answer"). */}
        <b>{row.story ? row.story.what : words.t(whatKeyOfRow(row))}</b>
        {why && row.story?.answer ? <Tag tone={row.story.answer.tone}>{row.story.answer.words}</Tag> : null}
      </span>
      {row.question ? (
        <span className="fw-clog-subject">
          {door ? <TabLink className="fw-clog-door" href={door}>{askedOf(row.question, words)}</TabLink> : askedOf(row.question, words)}
          {/* Its words where it was asked; what became of it says what it is about, not the whole question once more. */}
          {row.question.words && actionKeyOf(row.action) === 'CUSTOMER_ASKED' ? <span className="fw-clog-asked">{row.question.words}</span> : null}
        </span>
      ) : null}
      {part ? (
        <span className="fw-clog-subject">
          {subject ? `${words.t(subject)} ` : ''}
          <span className="fw-clog-label">{part}</span>
        </span>
      ) : null}
      {why && whyOf(row, words) ? <span className="fw-clog-reason">{whyOf(row, words)}</span> : null}
    </span>
  )
}

/** What a question to the customer is about: "Design · line 2". */
const askedOf = (question: NonNullable<LogRow['question']>, { t }: ChangeLogWords): string => {
  const what = t(`asked.${question.kind}`)
  return question.line === null ? what : t('asked.ofLine', { what, line: question.line })
}

/** Why, in the reader's words: the reason somebody wrote, then what they went past with a press. */
const whyOf = (row: LogRow, words: ChangeLogWords): string | null => [row.reason, row.said?.[words.locale ?? 'en']].filter(Boolean).join(' ') || null

/** owr-b-35 (35.b4; prototype rec.js:575 the "Why · the answer" cell): the ask's answer as its chip, then the reason in quiet words. */
function Why({ row, words }: { row: LogRow; words: ChangeLogWords }) {
  const answer = row.story?.answer ?? null
  const why = whyOf(row, words)
  if (!answer && !why) return null
  return (
    <span className="fw-clog-why">
      {answer ? <Tag tone={answer.tone}>{answer.words}</Tag> : null}
      {why ? <span className="fw-clog-reason">{why}</span> : null}
    </span>
  )
}

/**
 * owr-b-35 (35.b6; prototype js/rec.js:575 `<span class="muted">${from}</span> ${ic('arrow')} <b>${to}</b>`, "—" for a side with none):
 * Before → after in plain words — the before quiet, the after bold; a state, a department, a day, a text, a count in words. A picture
 * keeps its small picture (the read names no picture: the design's words are its name). Nothing before and nothing after: "—" once.
 * The words a screen reader hears say "from" and "to". (FromTo, the chips, stays for Today's "Last changes", prototype ui.js fromTo.)
 */
function BeforeAfter({ row, model, words }: { row: LogRow; model: ChangeLogModel; words: ChangeLogWords }) {
  if (!row.from && !row.to) return <span className="fw-clog-none">—</span>
  return (
    <span className="fw-clog-ba">
      <span className="nds-vh">{words.t('fromTo.from')}</span>
      <span className="fw-clog-before">{row.from ? <Plain value={row.from} model={model} words={words} /> : '—'}</span>
      <ArrowRight className="fw-clog-arrow" aria-hidden />
      <span className="nds-vh">{words.t('fromTo.to')}</span>
      <b className="fw-clog-after">{row.to ? <Plain value={row.to} model={model} words={words} /> : '—'}</b>
    </span>
  )
}

function Plain({ value, model, words }: { value: LogValue; model: ChangeLogModel; words: ChangeLogWords }) {
  const cell = useCellWords()
  const dept = useDepartmentWords()
  switch (value.kind) {
    case 'LIFE': {
      const chip = lifeChipOf({ life: value.life })
      return <>{cell.life(chip.word.key, chip.word.params)}</>
    }
    case 'DEPT': {
      const found = departmentByNo(model.departments, value.no) ?? unknownDepartment(value.no, dept('unknown', { no: value.no }))
      return <>{found.shortName || found.name}</>
    }
    case 'DATE':
      return <>{words.day(value.date)}</>
    case 'TEXT':
      return <>{value.text}</>
    case 'COUNT':
      return <>{words.count(value.n)}</>
    case 'PRIVATE':
      return <>{words.t(`value.${value.what}`)}</>
    case 'FLOOR':
      return <>{words.t(`value.floor.${value.who}`)}</>
    case 'PICTURE':
      return value.fileId === null || !model.picture ? <>{words.t(value.fileId === null ? 'value.design' : 'value.picture')}</> : <Value value={value} model={model} words={words} />
  }
}

/** From → to as chips; the words a screen reader hears say "from" and "to". owr-s2-5: also Today's "Last changes" list (exported). */
export function FromTo({ row, model, words }: { row: LogRow; model: ChangeLogModel; words: ChangeLogWords }) {
  if (!row.from && !row.to) return <span className="fw-clog-none">—</span>
  return (
    <span className="fw-clog-fromto">
      {row.from ? (
        <>
          <span className="nds-vh">{words.t('fromTo.from')}</span>
          <span className="fw-clog-from">
            <Value value={row.from} model={model} words={words} />
          </span>
          <ArrowRight className="fw-clog-arrow" aria-hidden />
        </>
      ) : null}
      <span className="nds-vh">{words.t('fromTo.to')}</span>
      <span className="fw-clog-to">{row.to ? <Value value={row.to} model={model} words={words} /> : <Tag tone="neutral">{words.t('value.none')}</Tag>}</span>
    </span>
  )
}

function Value({ value, model, words }: { value: LogValue; model: ChangeLogModel; words: ChangeLogWords }) {
  const dept = useDepartmentWords()
  switch (value.kind) {
    case 'LIFE':
      return <StateChip life={value.life} />
    case 'DEPT':
      return <DeptChip dept={departmentByNo(model.departments, value.no) ?? unknownDepartment(value.no, dept('unknown', { no: value.no }))} />
    case 'DATE':
      return <Tag tone="neutral">{words.day(value.date)}</Tag>
    case 'TEXT':
      return (
        <Tag tone="neutral" truncate title={value.text}>
          {value.text}
        </Tag>
      )
    case 'COUNT':
      return <Tag tone="neutral">{words.count(value.n)}</Tag>
    case 'PRIVATE':
      return <Tag tone="neutral">{words.t(`value.${value.what}`)}</Tag>
    case 'FLOOR':
      return <Tag tone="neutral">{words.t(`value.floor.${value.who}`)}</Tag>
    case 'PICTURE': {
      if (value.fileId === null) return <Tag tone="neutral">{words.t('value.design')}</Tag>
      const host = model.picture
      if (!host) return <Tag tone="neutral">{words.t('value.picture')}</Tag>
      return <RecordPicture source={host.source} recordId={host.recordId} number={host.number} picture={{ styleId: value.fileId, styleCode: '', styleName: words.t('value.picture'), fileId: value.fileId, small: true }} size="log" read={host.read} />
    }
  }
}

/** "Load more" by the cursor; a failed page says so and offers "Try again". */
function More({ model, actions, words }: { model: ChangeLogModel; actions?: ChangeLogActions; words: ChangeLogWords }) {
  if (model.more === 'none' || !actions?.onMore) return null
  const failed = model.more === 'failed'
  return (
    <div className="fw-clog-more" aria-busy={model.more === 'reading' || undefined}>
      {failed ? (
        <p className="fw-clog-quiet" role="alert">
          {words.t('moreFailed')}
        </p>
      ) : null}
      <Button onClick={failed ? (actions.onRetry ?? actions.onMore) : actions.onMore} heldReason={model.more === 'reading' ? words.t('moreReading') : null}>
        {failed ? words.t('retry') : words.t('more')}
      </Button>
    </div>
  )
}
