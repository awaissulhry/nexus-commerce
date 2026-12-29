'use client'

import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, Input } from '@nexus/ui/primitives'
import { NOT_GOOD_FAULTS, type NotGoodFault } from '@nexus/factory-domain/inventory/deliveries/came'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { useStockWords } from '../../words'
import { useDoubt } from '../../../../../lib/use-doubt'

export interface NotGoodAsk {
  readonly thing: string
  /** What came of it, in words; a hide is whole. */
  readonly came: string
  /** Null: one hide, there is nothing to count. */
  readonly quantity: string | null
  readonly uom: string
  readonly fault: NotGoodFault | null
  readonly word: string
}

/** "Not good…": what is wrong and how many. It changes only the open window; the press there puts them on hold and tells the supplier. */
export function NotGoodWindow({ ask, onDone, onGood, onClose }: { readonly ask: NotGoodAsk; readonly onDone: (fault: NotGoodFault, quantity: string, word: string) => void; readonly onGood: (() => void) | null; readonly onClose: () => void }) {
  const { selectableCard } = useDsWords()
  const t = useStockWords()
  const doubt = useDoubt()
  const [fault, setFault] = useState<NotGoodFault | null>(ask.fault)
  const [quantity, setQuantity] = useState(ask.quantity ?? '')
  const [word, setWord] = useState(ask.word)
  const held = fault === null ? t('bad.held.fault') : ask.quantity !== null && !/^\d+([.,]\d{1,4})?$/.test(quantity.trim()) ? t('bad.held.quantity') : fault === 'OTHER' && word.trim() === '' ? t('bad.held.word') : null
  return (
    <WindowShell
      open
      onClose={onClose}
      width={520}
      icon={AlertTriangle}
      tone="orange"
      title={t('bad.title', { thing: ask.thing })}
      subtitle={ask.came}
      act={{ words: t('bad.press'), onAct: () => onDone(fault!, quantity.trim(), word.trim()), held }}
      more={
        onGood ? (
          <Button variant="quiet" onClick={onGood}>
            {t('bad.good')}
          </Button>
        ) : null
      }
    >
      <div className="fw-bn-stack">
        <div className="fw-bn-two" role="radiogroup" aria-label={t('bad.what')}>
          {NOT_GOOD_FAULTS.map((entry) => (
            <SelectableCard labels={selectableCard} key={entry} role="radio" title={t(`bad.${entry}`)} selected={fault === entry} onSelect={() => setFault(entry)} />
          ))}
        </div>
        {ask.quantity !== null ? (
          <Field label={t('bad.howMany')} error={doubt(quantity)}>
            <Input inputMode="decimal" suffix={ask.uom} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          </Field>
        ) : null}
        <Field label={t(fault === 'OTHER' ? 'bad.wordNeeded' : 'bad.word')} hint={t('bad.wordHint')}>
          <Input value={word} maxLength={300} onChange={(event) => setWord(event.target.value)} />
        </Field>
      </div>
    </WindowShell>
  )
}
