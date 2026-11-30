'use client'

import { WifiOff } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../record-panels/i18n'
import type { CatalogueRead } from '../api'
import { useOrderingWords } from '../../neworder/words'
import { Loading, ReadFailed } from '../../neworder/view/parts'
import { NewDesignWindow, type NewDesignActions, type NewDesignModel } from './NewDesignWindow'
import { ProductGroups } from './ProductGroups'
import { StyleDetailDialog, type StyleDetailModel, type StyleDetailActions } from './StyleDetailDialog'
import '../catalogue.css'

/**
 * SCR-226 › the customer's Products (design portal.customer.catalogue; owr-s4-6b P6, prototype `prod.js:146-152` prodCatalogue): TWO
 * cards only — "Your designs" and "The factory's range" — each a head (name · count · one line) and its products, or "Nothing here yet."
 * No search (it stays in the top bar), no filter chips, no Cards | List. The style's quick look (`style=`, J / K) and the notices of a
 * lost connection and of a catalogue that changed stay. P8: "A new design…" (the band) opens its own window (`NewDesignWindow`).
 * Nothing here writes but that window; "Order it…" opens the draft. It brings its own `portal-product` words (the cards', the window's):
 * the provider merges them with the page's.
 */

export interface CatalogueViewModel {
  state: 'loading' | 'error' | 'ready'
  read: CatalogueRead | null
  prefix: string
  /** Why "Order it…" cannot act (a key), or null. */
  addHeld: string | null
  /** No connection: what was loaded and when. */
  offlineSince: string | null
  /** The catalogue changed since it was read ("Catalogue updated · Show"). */
  updated: boolean
  detail: StyleDetailModel | null
  /** owb-pd-lm18: the cards' picture addresses by file (only this read's own files); absent: none read yet. */
  pictures?: Readonly<Record<string, string>>
  /** owr-s4-6b (P8): the "A new design" window while it is open; absent or null: closed. */
  newDesign?: NewDesignModel | null
}

export interface CatalogueActions {
  onOpen?: (id: string) => void
  onAdd?: (ids: readonly string[]) => void
  onRetry?: () => void
  onShowUpdate?: () => void
  detail?: StyleDetailActions
  newDesign?: NewDesignActions
}

export function CatalogueView({ model, actions }: { model: CatalogueViewModel; actions?: CatalogueActions }) {
  const words = useOrderingWords()
  const { t } = words
  const read = model.read
  const addHeld = model.addHeld ? t(model.addHeld) : null

  return (
    <WithMessages namespaces={['portal-product']}>
      <div className="fw-pcat">
        {model.offlineSince ? <Banner tone="warning" icon={<WifiOff size={16} aria-hidden />} title={t('offline.title', { time: words.time(model.offlineSince) })} /> : null}
        {model.updated ? (
          <Banner
            tone="info"
            title={t('catalogue.changed')}
            action={
              <Button size="sm" onClick={() => actions?.onShowUpdate?.()}>
                {t('catalogue.show')}
              </Button>
            }
          />
        ) : null}
        {model.state === 'loading' ? (
          <Loading rows={2} height={220} cards />
        ) : model.state === 'error' || !read ? (
          <ReadFailed title={t('catalogue.failed')} onRetry={actions?.onRetry} />
        ) : (
          // owb-pd-lm8 (A8) + owr-s4-6b (P6): the two cards; an empty one says "Nothing here yet." (also when nothing is open yet).
          <ProductGroups styles={read.styles} pictures={model.pictures ?? {}} currency={read.currency} seesPrices={read.seesPrices} addHeld={addHeld} onOpen={actions?.onOpen} onAdd={actions?.onAdd} />
        )}
        {model.detail ? <StyleDetailDialog model={model.detail} actions={actions?.detail} /> : null}
        {model.newDesign ? <NewDesignWindow model={model.newDesign} actions={actions?.newDesign} /> : null}
      </div>
    </WithMessages>
  )
}
