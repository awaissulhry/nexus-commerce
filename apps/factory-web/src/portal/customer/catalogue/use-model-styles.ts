'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import type { Locale } from '../../../lib/i18n/locales'
import type { NewProductDoor } from '../../../lib/lines-grid/view/cell-windows'
import type { ModelStyle } from '../../../lib/order-lines/model'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { readsLists } from '../../../lib/i18n/program-lists'
import { useReader } from '../../../lib/i18n/provider'
import { askNewDesign, fetchDesignKinds } from './api'
import { NEW_DESIGN_KINDS } from './model'
import { readModelStyles } from './model-styles'

/** The usual kinds' words are the catalogue page's: read by name, because this window opens from the pages of the orders too. */
const KIND_WORDS = 'portal-product'
readsLists(KIND_WORDS)

const NONE: readonly ModelStyle[] = []
/** Before a usual kind's word, so that it is never taken for the id of one of the factory's own. */
const USUAL = 'usual:'

/**
 * Session 2 — the customer's own catalogue for a lines grid, read once (the pictures after it), and New… of its product list: the
 * customer's own design (only they and the factory see it), then on the row. `upload`: the host puts the design's picture up as a file
 * first and answers its id (the factory copies it onto the design); absent: New… asks for no picture. Without the catalogue the lines
 * still stand: a product can be typed in words.
 */
export function useModelStyles(input: {
  readonly api: ApiClient
  readonly locale: Locale
  readonly enabled?: boolean
  readonly upload?: (picture: File) => Promise<string>
  /** No file can be sent from outside now: New… does not speak of a picture. */
  readonly filesClosed?: boolean
  /** Why the picture did not come along, in the reader's language. */
  readonly onSaid?: (words: string) => void
}): { readonly styles: readonly ModelStyle[]; /** null: not read yet. */ readonly currency: string | null; /** Still being read (a failed read is over: a product can be typed in words). */ readonly reading: boolean; readonly newProduct: NewProductDoor } {
  const { api, locale, enabled = true } = input
  const reader = useReader()
  const [styles, setStyles] = useState<readonly ModelStyle[]>(NONE)
  const [currency, setCurrency] = useState<string | null>(null)
  const [reading, setReading] = useState(enabled)
  useEffect(() => {
    if (!enabled) return
    let here = true
    readModelStyles(api, locale) // FR-7: the names in the reader's language
      .then(async (read) => {
        if (!here) return
        setCurrency(read.currency)
        setStyles(read.styles)
        setReading(false)
        const withPictures = await read.pictures()
        if (here) setStyles((before) => withPictures(before)) // without pictures the list shows each kind's sign
      })
      .catch(() => (here ? setReading(false) : undefined))
    return () => {
      here = false
    }
  }, [api, enabled, locale])

  const host = useRef(input)
  host.current = input
  const picture = input.upload !== undefined
  const filesClosed = input.filesClosed === true
  const newProduct = useMemo(
    (): NewProductDoor => ({
      // A factory with no kinds of its own yet: the usual six, which the server takes by their word.
      kinds: async () => {
        const kinds = await fetchDesignKinds(api)
        if (kinds.length > 0) return kinds.map((kind) => ({ id: kind.id, words: kind.nameI18n?.[locale] ?? kind.name }))
        const t = createTranslator(locale, catalogueFor(locale, KIND_WORDS, reader))
        return NEW_DESIGN_KINDS.map((kind) => ({ id: `${USUAL}${kind}`, words: t(`newDesign.kind.${kind}`) }))
      },
      make: async ({ name, kindId, picture: file }) => {
        const pictureFileId = file ? await host.current.upload?.(file) : undefined
        const kind = kindId.startsWith(USUAL) ? { kind: kindId.slice(USUAL.length) } : { productTypeId: kindId }
        const made = await askNewDesign(api, { name, ...kind, ...(pictureFileId ? { pictureFileId } : {}) }, newIdempotencyKey())
        setStyles((before) => [...before, { id: made.styleId, code: made.code, name, ownLabel: true, colours: [] }])
        if (made.pictureWords) host.current.onSaid?.(made.pictureWords[locale])
        return made.styleId
      },
      ...(picture ? {} : { picture: filesClosed ? ('closed' as const) : false }),
    }),
    [api, filesClosed, locale, picture, reader],
  )
  return { styles, currency, reading, newProduct }
}
