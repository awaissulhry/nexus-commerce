'use client'

/**
 * An upload's tries (board O23 Status cell, visual pass 12-14): the DS CountMeter as dots ("3 of 8 tries"; stopped =
 * red dots and "Gave up") and the next try under it — a Countdown within the hour, else its time in words. The last try
 * rides in the meter's tooltip. Grid cell and phone card draw the same two parts.
 */
import { Countdown } from '@/design-system/components'
import { CountMeter } from '@/design-system/charts/count-meter'
import type { TriesView } from './trackingModel'
import s from './tracking.module.css'

export function TriesDots({ tries }: { tries: TriesView }) {
  return (
    <span title={tries.tip}>
      <CountMeter
        shape="dots"
        label="Tries"
        value={tries.used}
        max={tries.max}
        tone={tries.tone}
        wordsText={tries.text}
        words={tries.gaveUp ? <span className="nds-countmeter-wrong">Gave up</span> : <><b>{tries.used}</b> of {tries.max} tries</>}
      />
    </span>
  )
}

/** "next try in 4 min" / "next try Tue 15 Dec 09:00" / "8 of 8 tries, no more"; null when there is nothing to say. */
export function TriesNext({ tries }: { tries: TriesView }) {
  if (tries.countdownTo) return <span><Countdown to={tries.countdownTo} label={(left) => `next try in ${left}`} doneLabel="next try now" announce={false} /></span>
  // R-V5: a long line ends in "…" with its whole words on hover.
  return tries.sub ? <span className={s.clip} title={tries.sub}>{tries.sub}</span> : null
}
