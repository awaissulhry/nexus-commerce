'use client'

import { Scissors } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { AnswerLine, PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import type { StyleView } from '../../api'
import { PatternFilesSection } from '../files-w2b/view/PatternFilesSection'
import { NO_PIECES, type PiecesPart } from '../pieces/pieces-model'
import { PiecesTab } from '../pieces/view/PiecesTab'
import { patternsAnswerOf, pieceChipsOf, type PatternsAnswer } from '../product-model'
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
import { useProductWords } from '../product-words'
import { boldFirst } from './SizedChips'
import { LockLine } from './LockLine'
import { MoreSection } from './MoreSection'

/** owr-s4-8: the address of the tab's closed "More" (Materials' leather grades link to it). */
export const PATTERNS_MORE = 'pd-pt-more'

/**
 * SCR-271 Patterns — owr-s4-8 step 2 (G4, walk 64; design prototype prod.js, the patterns branch): the design's face first — the answer
 * line ("No pattern. The route of this product does not go through Pattern." / "Made to measure. The pattern master cuts a new pattern
 * for each order, from the rider’s measurements." / "N pattern pieces for each size.") and, when the route goes through Pattern, the
 * section "Pattern pieces" with one chip per piece ("Front ×2"). Today's working parts — the pattern files per revision and size range
 * (B-W2b-236) and the pieces in full with their line, grade, grain and sizes, each cell saving by itself (B-W2b-95) — stand in ONE
 * closed "More" at the bottom (lead 68, plan.md § 2: nothing lost); a released revision says there that it is frozen.
 */
export function PatternsTab({ style, model, actions }: { style: StyleView; model: StyleRecordViewModel; actions?: StyleRecordActions }) {
  const { t } = useProductWords()
  const part = (model.pieces ?? NO_PIECES).part
  const answer = patternsAnswerOf(style, model.routeSummary, part)
  return (
    <div className="fw-pt fw-pd-pat">
      <PatternsAnswerLine answer={answer} />
      {answer.kind !== 'none' ? <PiecesChips part={part} actions={actions} /> : null}
      <MoreSection id={PATTERNS_MORE} answer={t('patterns.more.answer')} info={t('patterns.more.info')}>
        <div className="fw-st-stack-lg">
          <LockLine style={style} model={model} actions={actions} words="patterns.lock" />
          <PatternFilesSection model={model.patternFiles} actions={actions?.patternFiles} />
          <PiecesTab style={style} model={model} actions={actions} />
        </div>
      </MoreSection>
    </div>
  )
}

/** The answer line (prototype answerLine 'scissors'): slate without Pattern in the route, blue otherwise. */
function PatternsAnswerLine({ answer }: { answer: PatternsAnswer }) {
  const { t, tp } = useProductWords()
  const words =
    answer.kind === 'none'
      ? t('patterns.answer.none')
      : answer.kind === 'mtm'
        ? t('patterns.answer.mtm')
        : answer.kind === 'pieces'
          ? t('patterns.answer.pieces', { count: answer.count })
          : answer.kind === 'failed'
            ? tp('pieces.failed')
            : t('patterns.answer.reading')
  return (
    <AnswerLine icon={<Scissors size={16} />} tone={answer.kind === 'none' || answer.kind === 'failed' ? 'slate' : 'blue'}>
      {answer.kind === 'reading' || answer.kind === 'failed' ? words : boldFirst(words)}
    </AnswerLine>
  )
}

/** Pattern pieces (prototype sec 'scissors' slate, wide): the parts cut for one piece, each a chip with how many of it. */
function PiecesChips({ part, actions }: { part: PiecesPart; actions?: StyleRecordActions }) {
  const { t, tp } = useProductWords()
  const chips = part.status === 'ready' ? pieceChipsOf(part.value.pieces) : []
  return (
    <Section id="pd-pt-pieces" icon={<Scissors />} tone="slate" count={chips.length || null} title={t('patterns.pieces.title')} info={<p>{t('patterns.pieces.info')}</p>}>
      {part.status === 'ready' ? (
        chips.length > 0 ? (
          <ul className="fw-pd-sizes fw-pd-pieces" aria-label={t('patterns.pieces.title')}>
            {chips.map((chip) => (
              <li key={chip.id} className="fw-pd-size">
                {chip.count === null ? chip.name : t('patterns.pieces.chip', { name: chip.name, count: chip.count })}
              </li>
            ))}
          </ul>
        ) : (
          <Quiet>{t('patterns.pieces.none')}</Quiet>
        )
      ) : part.status === 'error' ? (
        <Banner
          tone="danger"
          title={tp('pieces.failed')}
          action={
            <Button size="sm" onClick={() => actions?.pieces?.onRetry?.()}>
              {tp('common.retry')}
            </Button>
          }
        >
          {tp(part.problem)}
        </Banner>
      ) : (
        <PartReading rows={1} />
      )}
    </Section>
  )
}
