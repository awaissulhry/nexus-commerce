import { Checkbox, Input } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../../lib/i18n/format'
import type { Say } from '../say'
import { pick, pickedPieces, type WaitingGarment, type Waits, type WhichPicks } from '../which'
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
      <ul className="fw-sn-hides">
        {waits.garments.map((garment) => (
          <li key={garment.moveId}>
            <Checkbox checked={(picks[garment.moveId] ?? 0) > 0} onChange={(event) => onPicks(pick(picks, garment, event.target.checked ? 1 : 0))} label={words(garment)} />
            {garment.atMost > 1 && (picks[garment.moveId] ?? 0) > 0 ? (
              <Input
                inputMode="numeric"
                aria-label={t('which.howMany', { garment: words(garment) })}
                suffix={t('which.of', { count: garment.atMost })}
                value={String(picks[garment.moveId])}
                onChange={(event) => onPicks(pick(picks, garment, Math.max(1, Number(event.target.value.replace(/\D/g, '')))))}
              />
            ) : null}
          </li>
        ))}
      </ul>
      <span className="fw-bn-hint">{t('move.chosen', { count: pickedPieces(picks), all: waits.pieces })}</span>
    </div>
  )
}
