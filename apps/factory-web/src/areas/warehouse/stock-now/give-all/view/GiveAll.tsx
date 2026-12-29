'use client'

import { PackageCheck, RotateCcw } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import Link from 'next/link'
import { nowQueryOf } from '../../now/model'
import { useSay } from '../../now/say'
import { useStockWords } from '../../words'
import type { GivenLine, LeftOutLine } from '../api'
import type { GiveAllActions, GiveAllModel } from '../use-give-all'

/**
 * "Give all to this work" on the work's page, tab Materials: the press, then in its place what left the stock with its one Undo, and what is
 * left for a person, each with why and the door to the material in the stock. View only.
 */

interface Props {
  model: GiveAllModel
  /** The work still needs something, and is open for it. */
  needs: boolean
  siteId: string
  prefix: string
  actions?: GiveAllActions | undefined
}

export function GiveAllButton({ model, needs, actions }: Pick<Props, 'model' | 'needs' | 'actions'>) {
  const t = useStockWords()
  if (!model.can || !needs) return null
  return (
    <Button size="sm" variant="primary" heldReason={model.busy ? t('giveAll.busy') : null} onClick={() => actions?.onGive?.()}>
      <PackageCheck size={14} aria-hidden /> {t('giveAll.press')}
    </Button>
  )
}

export function GiveAllAnswer({ model, siteId, prefix, actions }: Omit<Props, 'needs'>) {
  const { t, amount } = useSay()
  const nameOf = (line: Pick<GivenLine, 'name' | 'colour'>) => [line.name, line.colour].filter(Boolean).join(', ')
  /** What it is, and where a hand finds it: the hide's number, the lot, the shelf. */
  const given = (line: GivenLine) =>
    [
      t(line.hides > 0 ? 'giveAll.hides' : 'giveAll.line', { name: nameOf(line), quantity: amount(line.quantity, line.uom), count: line.hides }),
      line.hideCodes.join(', '),
      line.lots.length > 0 ? t('giveAll.lots', { count: line.lots.length, codes: line.lots.join(', ') }) : '',
      line.places.length > 0 ? t('giveAll.places', { codes: line.places.join(', ') }) : '',
    ]
      .filter(Boolean)
      .join(' · ')
  const left = (line: LeftOutLine) => t(`giveAll.why.${line.why}`, { name: nameOf(line), needs: amount(line.needs, line.uom), here: amount(line.here, line.uom) })
  const { answer } = model
  if (!answer && !model.problem && !model.undone) return null
  return (
    <div role="status" className="fw-pr-stack">
      {model.problem && <Banner tone="danger" title={t(model.problem.key, model.problem.params)} />}
      {model.undone && <Banner tone="info" title={t('undo.done')} />}
      {answer && answer.given.length > 0 && (
        <Banner
          tone="success"
          title={t('giveAll.given')}
          action={
            <Button size="sm" heldReason={model.busy ? t('giveAll.busy') : null} onClick={() => actions?.onUndo?.()}>
              <RotateCcw size={13} aria-hidden /> {t('undo.undo')}
            </Button>
          }
        >
          <ul className="fw-pr-list">
            {answer.given.map((line) => (
              <li key={`${line.itemId}:${line.itemColourId ?? ''}`}>{given(line)}</li>
            ))}
          </ul>
        </Banner>
      )}
      {answer && answer.leftOut.length > 0 && (
        <Banner tone="warning" title={t('giveAll.leftOut', { count: answer.leftOut.length })}>
          <ul className="fw-pr-list">
            {answer.leftOut.map((line) => (
              <li key={`${line.itemId}:${line.itemColourId ?? ''}`}>
                {left(line)}{' '}
                <Link className="fw-stock-link" href={`${prefix}/warehouse/stock${nowQueryOf({ show: 'all', find: '', open: { itemId: line.itemId, siteId, colourId: line.itemColourId } })}`} aria-label={t('giveAll.openOf', { name: nameOf(line) })}>
                  {t('giveAll.open')}
                </Link>
              </li>
            ))}
          </ul>
        </Banner>
      )}
      {answer && answer.nothing && <Banner tone="info" title={t('giveAll.nothing')} />}
    </div>
  )
}
