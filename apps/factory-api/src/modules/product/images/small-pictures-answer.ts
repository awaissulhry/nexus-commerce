import { z } from 'zod'
import { id, instant, output } from '@nexus/factory-domain/core/contracts'

/**
 * What a read of small pictures takes and answers (./small-pictures reads them). It imports nothing of the server: the contracts of seven
 * modules read it while they load, and small-pictures.ts reads those modules (a ring of imports stopped the program once).
 */

/** The most ids one read takes (a page of a list; the POST /threads/unread precedent). */
export const PICTURES_MAX = 200
/** The ids of one batch route's body (1–200; each id once — said in words by the handler). */
export const pictureIds = () => z.array(id()).min(1).max(PICTURES_MAX)

/** The ONE answer shape of the three routes. */
export const smallPicturesView = output({
  pictures: z.array(
    output({
      /** The record's id (an order, a quote, a request; B-SA-074: a work order). */
      id: id(),
      styleId: id(),
      styleCode: z.string(),
      styleName: z.string(),
      /** The record's distinct styles ("+2" beside the picture). */
      styleCount: z.number().int(),
      /** The main picture's file, only with files.read over its company; null: the placeholder. */
      fileId: id().nullable(),
      contentType: z.string().nullable(),
      /** A presigned GET of the ~320 px preview (60 seconds); null until it exists, or without a file. */
      small: output({ url: z.string(), expiresAt: instant() }).nullable(),
    }),
  ),
  asOf: instant(),
})
