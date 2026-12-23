import { UNDO_NOTICE_WAIT_MS } from '../../portal/notifications/undo-wait'

/** A draft deleted in the portal: how long it can be brought back (the page shows Undo a little shorter), and the words of a no. Pure. */

export const discardAtOf = (now: Date): Date => new Date(now.getTime() + UNDO_NOTICE_WAIT_MS)

export const DISCARD_WORDS = Object.freeze({
  NOT_A_DRAFT: Object.freeze({ it: 'Non è più una bozza.', en: 'This is no longer a draft.' }),
  /** The factory works on a draft its customer deleted a moment ago (Undo still stands). */
  BY_CUSTOMER: Object.freeze({ it: 'Il cliente ha appena eliminato questa bozza. Guardate di nuovo tra qualche secondo.', en: 'The customer deleted this draft just now. Look again in some seconds.' }),
  /** Undo came too late. */
  GONE: Object.freeze({ it: 'La bozza è già eliminata.', en: 'The draft is deleted already.' }),
})
