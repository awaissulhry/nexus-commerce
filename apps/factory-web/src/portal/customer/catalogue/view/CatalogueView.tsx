'use client'

import { WifiOff } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../../../record-panels/i18n'
import type { CatalogueRead, StyleCard } from '../api'
import { useOrderingWords } from '../../neworder/words'
import { Loading, ReadFailed } from '../../neworder/view/parts'
import { NewDesignWindow, type NewDesignActions, type NewDesignModel } from './NewDesignWindow'
import { ProductGroups } from './ProductGroups'
import { FootWaits } from '../../../shell/FootWaits'
import '../catalogue.css'

/**
 * SCR-226 › the customer's Products (design portal.customer.catalogue; owr-s4-6b P6, prototype `prod.js:146-152` prodCatalogue): TWO
 * cards only — "Your designs" and "The factory's range" — each a head (name · count · one line) and its products, or "Nothing here yet."
 * A search by name, code, kind or colour, and the kinds to pick from; no Cards | List. The notices of a lost connection and of a catalogue that changed
 * stay. owr-s4-19 (A13; prod.js:146-150: no window, no sheet door): no style quick look any more — a card opens the product page.
 * P8: "A new design…" (the band) opens its own window (`NewDesignWindow`).
 * Nothing here writes but that window; "Order it…" opens the draft. It brings its own `portal-product` words (the cards', the window's):
 * the provider merges them with the page's.
 */

export interface CatalogueViewModel {
  state: 'loading' | 'error' | 'ready'
  read: CatalogueRead | null
  prefix: string
  /** Why "Order it…" cannot act (a key), or null. */
  addHeld: string | null
  /** Why a design the factory works on cannot be put on a draft (a key), or null. */
  draftHeld?: string | null
  /** The person may order (ProductGroups `copies`). */
  copies?: boolean
  /** The product whose order is being made now. */
  busy?: string | null
  /** The words the address asks for. */
  startWith?: string
  /** No connection: what was loaded and when. */
  offlineSince: string | null
  /** The catalogue changed since it was read ("Catalogue updated · Show"). */
  updated: boolean
  /** owb-pd-lm18: the cards' picture addresses by file (only this read's own files); absent: none read yet. */
  pictures?: Readonly<Record<string, string>>
  /** owr-s4-6b (P8): the "A new design" window while it is open; absent or null: closed. */
  newDesign?: NewDesignModel | null
}

export interface CatalogueActions {
  onOpen?: (id: string) => void
  onOrder?: (style: StyleCard) => void
  onRetry?: () => void
  onShowUpdate?: () => void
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
          <>
            <FootWaits />
            <Loading rows={2} height={220} cards />
          </>
        ) : model.state === 'error' || !read ? (
          <ReadFailed title={t('catalogue.failed')} onRetry={actions?.onRetry} />
        ) : (
          // owb-pd-lm8 (A8) + owr-s4-6b (P6): the two cards; an empty one says "Nothing here yet." (also when nothing is open yet).
          <ProductGroups styles={read.styles} pictures={model.pictures ?? {}} currency={read.currency} seesPrices={read.seesPrices} addHeld={addHeld} draftHeld={model.draftHeld ? t(model.draftHeld) : null} copies={model.copies ?? true} busy={model.busy ?? null} prefix={model.prefix} startWith={model.startWith ?? ''} onOpen={actions?.onOpen} onOrder={actions?.onOrder} />
        )}
        {model.newDesign ? <NewDesignWindow model={model.newDesign} actions={actions?.newDesign} /> : null}
      </div>
    </WithMessages>
  )
}
