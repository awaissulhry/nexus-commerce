'use client'

import type { ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { AlertTriangle, CircleAlert, Files, Printer } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { materialSaidOf, onlyItsCheck } from '@nexus/factory-domain/production/print-start/material'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { withUnit } from '../../../../../_shared/stock/model'
import type { Uom } from '@nexus/factory-domain/product/units/units'
import { Textarea } from '../../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { StopAnswer } from '../../../../../../lib/window-shell/view/StopAnswer'
import { checkHrefOf, NO_DOORS, solverHrefOf, solverOfProblem, type CheckDoors } from '../../before-print/model'
import { useFlowWords } from '../../flow-words'
import type { MaterialsRead, PrintPreview, PrintProblem } from '../api'
import { askAnswered, asksWords, goodToKnowOf, notStartingOf, openAsks, startAsksOf, type AskKey, type MaterialRow, type StartAnswers } from '../asks'
import { labelStyleOf, problemGroupsOf, problemPhraseOf, protectionStyleOf, saidOf } from '../model'
import './start-asks.css'

/**
 * Everything that is open before "Print and start the work", at once and each with who solves it: in red what stops it and which pieces do not
 * start with this press; then one tick for each open point ("Start anyway"), with the material by name; the words only where somebody kept a
 * thing back. Draws its model; reads and sends nothing.
 */
export interface StartAsksModel {
  readonly preview: PrintPreview
  readonly answers: StartAnswers
  /** The missing materials by name; null: being read, or not to be read. */
  readonly materials: { readonly planned: boolean; readonly missing: readonly MaterialRow[]; /** On its list and counted by no order (sewing thread): nobody knows whether it is short. */ readonly notCounted?: readonly { readonly name: string }[]; /** Ordered in a leather its list does not follow. */ readonly leathers?: MaterialsRead['leathers'] } | null
  /** The company's path, for the places where a point is solved; null: no link. */
  readonly prefix: string | null
  /** The pages of a check this person may open; absent: none. */
  readonly doors?: CheckDoors
  /** The drawing is on its way to the printer. */
  readonly drawingBusy?: boolean
}
/** Who may not open the order's files cannot print them either: the tick stays. */
export const opensDrawing = (drawing: PrintPreview['drawing']): boolean => drawing !== null && drawing.files.every((file) => file.name !== null)

/** The products that no page of the approved drawing prints for, by name. */
const withoutOf = (preview: PrintPreview): readonly { readonly line: number; readonly name: string }[] => preview.pages.filter((page) => page.at === null).map((page) => ({ line: page.seq ?? 0, name: page.name ?? page.label }))

/** One of the open questions has the door "Choose the pages…" itself: it stands once in the window. */
export const asksWithPagesDoor = (preview: PrintPreview): boolean => startAsksOf(preview).some((ask) => (ask.key === 'PAGE' && preview.drawingPages) || (ask.key === 'DRAWING' && opensDrawing(preview.drawing)))

export interface StartAsksActions {
  readonly onTick?: (key: AskKey, on: boolean) => void
  readonly onWords?: (words: string) => void
  /** "Print the drawing" beside the approved drawing that no page of the order shows. */
  readonly onDrawing?: () => void
  /** "Which page is which product?": each product gets its page of the approved drawing. */
  readonly onPages?: () => void
  /** "Make the standard label" beside a product without one, its press and its problem in one; absent: not drawn. */
  readonly labelAct?: (styleId: string) => ReactNode
  /** "Does it protect the rider?" beside a product nobody spoke about yet: its two answers; absent: not drawn. */
  readonly protectionAct?: (styleId: string) => ReactNode
}

export function StartAsks({ model, actions }: { readonly model: StartAsksModel; readonly actions?: StartAsksActions }): ReactElement {
  const t = useT('print-start')
  const f = useFlowWords()
  const locale = useLocale()
  const { preview, answers, materials, prefix } = model
  const { mustFix } = problemGroupsOf(preview.problems)
  const left = notStartingOf(preview)
  const asks = startAsksOf(preview)
  const good = goodToKnowOf(preview)
  const open = openAsks(asks, answers)
  // One sentence about the material, the same as the order's page: which are short, that something is, or that there is no list.
  const material = materialSaidOf({ codes: preview.problems.map((problem) => problem.code), missing: materials?.missing.length ?? null, planned: materials?.planned ?? null })
  const named = materials !== null && material?.kind === 'SHORT'
  const onlyNamed = named && !preview.problems.some((problem) => problem.code === 'MATERIAL')
  const noList = material?.kind === 'NO_LIST'
  /** Each problem in this app's words by its code; the API's (English) words only for a code this app does not know. */
  const said = (problem: PrintProblem): string => {
    // Words the server has in both languages win.
    const words = saidOf(problem, locale)
    if (words !== null) return words
    const phrase = problemPhraseOf(problem)
    return phrase ? t(phrase.key, phrase.params) : problem.words
  }
  const solver = (problem: PrintProblem): ReactNode => {
    const who = solverOfProblem(problem)
    const href = prefix ? solverHrefOf(problem) : null
    // The customer's wish: the way to its answer is a button, for it is the thing to do now.
    if (problem.code === 'CUSTOMER_ASKS')
      return href ? (
        <Link className="nds-btn sm" href={`${prefix}${href}`}>
          {t('start.answerIt')}
        </Link>
      ) : null
    return (
      <small className="fw-start-who">
        {f('bp.solves')} {href ? <Link href={`${prefix}${href}`} target="_blank" rel="noopener noreferrer">{f(`bp.solver.${who}`)}</Link> : f(`bp.solver.${who}`)}
      </small>
    )
  }
  // A product with no garment label: its label in one press, here, and the print goes on.
  const labelAct = (problem: PrintProblem): ReactNode => {
    const styleId = labelStyleOf(problem)
    return styleId && actions?.labelAct ? actions.labelAct(styleId) : null
  }
  // Nobody said yet if the product protects: answered here, and the print goes on.
  const protectionAct = (problem: PrintProblem): ReactNode => {
    const styleId = protectionStyleOf(problem)
    return styleId && actions?.protectionAct ? actions.protectionAct(styleId) : null
  }
  const rows = (problems: readonly PrintProblem[], who = true) => (
    <ul className="fw-print-problems">
      {sameThingOnce(problems).map(({ problem, about }, index) => (
        <li key={`${problem.code}-${index}`}>
          {about.length > 0 ? <b>{about.join(', ')}: </b> : null}
          {said(problem)} {who && !(actions?.protectionAct && protectionStyleOf(problem)) ? solver(problem) : null}
          {labelAct(problem)}
          {protectionAct(problem)}
        </li>
      ))}
    </ul>
  )
  return (
    <>
      {mustFix.length > 0 ? (
        <Banner tone="danger" icon={<CircleAlert size={18} aria-hidden />} title={t('start.mustFix', { count: sameThingOnce(mustFix).length })}>
          {rows(mustFix)}
        </Banner>
      ) : null}
      {left.length > 0 ? (
        <Banner tone="danger" icon={<CircleAlert size={18} aria-hidden />} title={t('start.left.title')}>
          <ul className="fw-print-problems">
            {left.map((entry) => (
              <li key={`${entry.why}-${entry.line ?? entry.label}`}>
                {t(entry.why === 'SIZE' ? 'start.left.size' : entry.why === 'YES' ? 'start.left.yes' : 'start.left.nothing', { piece: [entry.line === null ? null : t('start.left.line', { line: entry.line }), entry.label || null].filter(Boolean).join(' · '), count: entry.count ?? 1 })}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {asks.length > 0 ? <p className="fw-stop-lead" role="status">{open === 0 ? t('start.ask.none') : t('start.ask.open', { count: open })}</p> : null}
      {asks.map((ask) => {
        const done = askAnswered(ask, answers)
        return (
          <StopAnswer
            key={ask.key}
            done={done}
            title={t(`start.ask.${ask.key}`)}
            words={named && ask.key === 'MATERIAL' ? <Materials rows={materials.missing} prefix={prefix} doors={model.doors} /> : ask.key === 'DRAWING' ? <p>{[(preview.drawing?.files ?? []).flatMap((file) => file.name ?? []).join(', '), t('start.drawing.why')].filter(Boolean).join(': ')}{withoutOf(preview).length > 0 ? ` ${t('start.drawing.without', { names: withoutOf(preview).map((one) => t('pages.line', one)).join(', ') })}` : ''}</p> : <>{rows(ask.problems, ask.key !== 'MATERIAL' && ask.key !== 'PAGE')}</>}
            {...(ask.key === 'PAGE' && preview.drawingPages && actions?.onPages ? { aside: <Button size="sm" onClick={actions.onPages}><Files size={14} aria-hidden /> {t('pages.open')}</Button> } : {})}
            {...(ask.key === 'DRAWING' && actions?.onDrawing && opensDrawing(preview.drawing) ? { aside: <><Button size="sm" onClick={actions.onPages}><Files size={14} aria-hidden /> {t('pages.open')}</Button> <Button size="sm" heldReason={model.drawingBusy ? t('start.drawing.busy') : null} onClick={actions.onDrawing}><Printer size={14} aria-hidden /> {t('start.drawing.print')}</Button></> } : {})}
            {...(asksWords(ask.key) ? {} : { tick: { words: t(ask.key === 'MATERIAL' || ask.key === 'DRAWING' || ask.key === 'PAGE' || ask.key === 'DESIGN' ? 'start.ask.startAnyway' : 'start.ask.goOn'), checked: answers.ticks[ask.key] === true, onTick: (on: boolean) => actions?.onTick?.(ask.key, on) } })}
          />
        )
      })}
      {asks.some((ask) => asksWords(ask.key)) ? (
        <Field label={t('start.reasonAnyway')} hint={t('start.reasonHint')} required>
          <Textarea rows={2} limit={OVERRIDE_REASON.max} value={answers.words} onChange={(event) => actions?.onWords?.(event.target.value)} />
        </Field>
      ) : null}
      {(materials?.leathers ?? []).map((leather) => {
        const name = leather.nameI18n?.[locale] ?? leather.name
        return (
          <Banner key={`${leather.styleId}:${leather.name}`} tone="warning" icon={<AlertTriangle size={18} aria-hidden />} title={leather.cut.length > 0 ? t('start.leather.title', { leather: name, cut: leather.cut.join(', ') }) : t('start.leather.none', { leather: name })}>
            <p>
              {t('start.leather.line', { lines: t('start.material.lines', { count: leather.lines.length, lines: leather.lines.join(', ') }) })}{' '}
              {prefix ? <Link href={`${prefix}/products/styles/${encodeURIComponent(leather.styleId)}?tab=made`}>{t('start.leather.open')}</Link> : null}
            </p>
          </Banner>
        )
      })}
      {good.length > 0 || noList || onlyNamed ? (
        <Banner tone="warning" icon={<AlertTriangle size={18} aria-hidden />} title={t(preview.refused ? 'start.alsoOpen' : 'start.goodToKnow')}>
          {rows(good.filter((problem) => !(named && problem.code === 'MATERIAL')))}
          {named && (onlyNamed || good.some((problem) => problem.code === 'MATERIAL')) ? <Materials rows={materials.missing} prefix={prefix} doors={model.doors} /> : null}
          {noList ? <p>{f('bp.noList')}</p> : null}
        </Banner>
      ) : null}
      {materials?.notCounted?.length ? <p className="fw-print-mu">{t('start.material.nobodyCounts', { things: materials.notCounted.map((thing) => thing.name).join(', ') })}</p> : null}
    </>
  )
}

/** The same thing of several products (or work orders) is one row that names them all; what has its own line or size stays its own row. */
function sameThingOnce(problems: readonly PrintProblem[]): { readonly problem: PrintProblem; readonly about: readonly string[] }[] {
  const rows = new Map<string, { problem: PrintProblem; about: string[] }>()
  for (const problem of problems) {
    const key = JSON.stringify([problem.code, problem.params ?? (problemPhraseOf(problem) ? null : problem.words)])
    const row = rows.get(key) ?? { problem, about: [] }
    const name = problem.product?.name ?? problem.product?.code ?? problem.workOrderNumber
    if (name && !row.about.includes(name)) row.about.push(name)
    rows.set(key, row)
  }
  return [...rows.values()]
}

/** Each missing material: its name, how much the order needs, what lies here for it, when the rest comes, the lines it is for. */
export function Materials({ rows, prefix = null, doors = NO_DOORS }: { readonly rows: readonly MaterialRow[]; /** The company's path, for the way to the check; null: no link. */ readonly prefix?: string | null; readonly doors?: CheckDoors }): ReactElement {
  const t = useT('print-start')
  const locale = useLocale()
  const amount = (value: string, uom: string) => withUnit(value, uom as Uom, (unit) => t(`uom.${unit}`), locale)
  const list = (some: readonly MaterialRow[]) => (
    <ul className="fw-print-problems">
      {some.map((row) => (
        <li key={`${row.itemId}|${row.itemColourId ?? ''}`}>
          <b>{[row.name, row.colour].filter(Boolean).join(' · ')}</b>
          {row.lines.length > 0 ? ` (${t('start.material.lines', { lines: row.lines.join(', '), count: row.lines.length })})` : ''}:{' '}
          {Number(row.waits) > 0 ? (
            <>
              {t('start.material.waits', { needed: amount(row.needed, row.uom), there: amount(row.there, row.uom), waits: amount(row.waits, row.uom) })}{' '}
              {prefix && checkHrefOf([row], doors) ? <Link href={`${prefix}${checkHrefOf([row], doors)}`} target="_blank" rel="noopener noreferrer">{t('start.material.check')}</Link> : null}{' '}
              {onlyItsCheck(row) ? null : t('start.material.rest', { rest: amount(new Dec(row.missing).minus(row.waits).toFixed(4), row.uom) })}{' '}
            </>
          ) : row.counted ? (
            t('start.material.short', { needed: amount(row.needed, row.uom), there: amount(row.there, row.uom), missing: amount(row.missing, row.uom) })
          ) : (
            t('start.material.notCounted', { needed: amount(row.needed, row.uom) })
          )}{' '}
          {onlyItsCheck(row) ? null : row.comesOn ? t('start.material.comes', { day: formatDate(`${row.comesOn}T12:00:00Z`, { locale }) }) : t('start.material.notOrdered')}
        </li>
      ))}
    </ul>
  )
  // A long list folds: the first ones say what kind of thing is short, the others are one press away.
  const folded = rows.length > MATERIALS_SHOWN + 1 ? rows.slice(MATERIALS_SHOWN) : []
  return (
    <>
      {list(folded.length > 0 ? rows.slice(0, MATERIALS_SHOWN) : rows)}
      {folded.length > 0 ? (
        <details className="fw-start-more">
          <summary>{t('start.material.more', { count: folded.length })}</summary>
          {list(folded)}
        </details>
      ) : null}
    </>
  )
}
const MATERIALS_SHOWN = 4
