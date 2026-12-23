'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import type { Locale } from '../../../lib/i18n/locales'
import type { NewProductDoor } from '../../../lib/lines-grid/view/cell-windows'
import type { ModelStyle } from '../../../lib/order-lines/model'
import { askNewDesign, fetchDesignKinds } from './api'
import { readModelStyles } from './model-styles'

const NONE: readonly ModelStyle[] = []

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
  /** Why the picture did not come along, in the reader's language. */
  readonly onSaid?: (words: string) => void
}): { readonly styles: readonly ModelStyle[]; /** null: not read yet. */ readonly currency: string | null; /** Still being read (a failed read is over: a product can be typed in words). */ readonly reading: boolean; readonly newProduct: NewProductDoor } {
  const { api, locale, enabled = true } = input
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
  const newProduct = useMemo(
    (): NewProductDoor => ({
      kinds: () => fetchDesignKinds(api).then((kinds) => kinds.map((kind) => ({ id: kind.id, words: kind.nameI18n?.[locale] ?? kind.name }))),
      make: async ({ name, kindId, picture: file }) => {
        const pictureFileId = file ? await host.current.upload?.(file) : undefined
        const made = await askNewDesign(api, { name, productTypeId: kindId, ...(pictureFileId ? { pictureFileId } : {}) }, newIdempotencyKey())
        setStyles((before) => [...before, { id: made.styleId, code: made.code, name, ownLabel: true, colours: [] }])
        if (made.pictureWords) host.current.onSaid?.(made.pictureWords[locale])
        return made.styleId
      },
      ...(picture ? {} : { picture: false }),
    }),
    [api, locale, picture],
  )
  return { styles, currency, reading, newProduct }
}
