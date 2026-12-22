'use client'

import { Card } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useBuyingWords } from '../words'
import '../buying-now.css'

/** The number of a material that is wanted always, plant by plant. View only. */
export function AlwaysCard({ rows, onSet }: { readonly rows: readonly { readonly siteId: string; readonly site: string; readonly said: string; readonly may: boolean }[]; readonly onSet: (siteId: string) => void }) {
  const t = useBuyingWords()
  return (
    <Card padded header={t('alwaysWindow.title')} description={t('alwaysWindow.says')}>
      <ul className="fw-bn-picks">
        {rows.map((row) => (
          <li key={row.siteId} className="fw-bn-bar">
            <span>
              {row.site}: <b>{row.said || t('alwaysWindow.noneYet')}</b>
            </span>
            {row.may ? (
              <Button size="sm" onClick={() => onSet(row.siteId)}>
                {t(row.said ? 'alwaysWindow.change' : 'alwaysWindow.set')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  )
}
