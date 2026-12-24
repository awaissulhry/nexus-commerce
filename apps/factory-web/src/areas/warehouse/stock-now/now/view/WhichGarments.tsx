import { Checkbox, Input } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../../lib/i18n/format'
import type { Say } from '../say'
import { countOf, pick, pickedPieces, type WaitingGarment, type Waits, type WhichPicks } from '../which'
import '../../../../purchasing/buying/buying-now.css'
import '../../stock-now.css'

/** "Which one?": those that wait there, each by its number, or by when and with what it came. Nothing is chosen for the person. View only. */
export function WhichGarments({ waits, picks, say, onPicks }: { readonly waits: Waits; readonly picks: WhichPicks; readonly say: Say; readonly onPicks: (picks: WhichPicks) => void }) {
  const { t } = say
  const words = (garment: WaitingGarment): string =>
    [
      garment.number ?? t('which.noNumber'),
      ...(garment.atMost > 1 ? [t('which.upTo', { count: garment.atMost })] : []),
      garment.paper ? t(`which.cameWith.${garment.came}`, { paper: garment.paper }) : t(`which.came.${garment.came}`),
      formatDateTime(garment.since, { locale: say.locale }),
    ].join(' · ')
  return (
    <div role="group" aria-label={t('which.title')} className="fw-bn-ways">
      <span className="fw-bn-label">{t('which.title')}</span>
      <Checkbox checked={picks === 'ALL'} onChange={(event) => onPicks(event.target.checked ? 'ALL' : {})} label={t('which.all', { count: waits.pieces })} />
      <ul className="fw-sn-hides">
        {waits.garments.map((garment) => {
          const count = countOf(picks, garment)
          return (
            <li key={garment.moveId}>
              <Checkbox checked={count !== undefined} onChange={(event) => onPicks(pick(picks, garment, event.target.checked ? 1 : null, waits))} label={words(garment)} />
              {garment.atMost > 1 && count !== undefined && picks !== 'ALL' ? (
                <Input
                  inputMode="numeric"
                  aria-label={t('which.howMany', { garment: words(garment) })}
                  suffix={t('which.of', { count: garment.atMost })}
                  value={count === 0 ? '' : String(count)}
                  onChange={(event) => onPicks(pick(picks, garment, Number(event.target.value.replace(/\D/g, '').slice(0, 6)), waits))}
                />
              ) : null}
            </li>
          )
        })}
      </ul>
      <span className="fw-bn-hint">{t('move.chosen', { count: pickedPieces(picks, waits), all: waits.pieces })}</span>
    </div>
  )
}
