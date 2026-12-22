/**
 * A photo of the packed box: the proof when somebody says "it was not in". It shows the label with the receiver's name and address, so it does
 * not stay for ever, and who took a bad one takes it back at once.
 */

/** Its maker takes it back for this long; after that it is a paper of the shipment, and the office removes it. */
export const BOX_PHOTO_OWN_MS = 60 * 60_000
/** Kept this many months after it was made, then deleted: long enough for a complaint about what was in the box. */
export const BOX_PHOTO_KEEP_MONTHS = 12

/** An argument that ended (a complaint, a return, a carrier's problem) may begin again: the photos of its shipment stay this long after it. */
export const BOX_PHOTO_AFTER_ARGUMENT_MS = 30 * 24 * 60 * 60_000

export const BOX_PHOTO_REFUSALS = ['NOT_YOURS', 'TOO_LATE', 'OFFICE_USES'] as const
export type BoxPhotoRefusal = (typeof BOX_PHOTO_REFUSALS)[number]
export const BOX_PHOTO_WORDS: Readonly<Record<BoxPhotoRefusal, string>> = Object.freeze({
  NOT_YOURS: 'Somebody else took this photo: they take it back, or the office does.',
  TOO_LATE: 'This photo is older than an hour: the office removes it.',
  OFFICE_USES: 'The office gave this photo to the customer or keeps it as a proof: the office removes it.',
})

/** Why this person does not take the photo back; null: they do. */
export function photoBackRefusal(photo: { readonly makerId: string | null; readonly at: Date | null; /** Shared with the customer, a proof of delivery, on legal hold or kept until a day. */ readonly officeUses: boolean }, personId: string, now: Date): BoxPhotoRefusal | null {
  if (photo.makerId !== personId) return 'NOT_YOURS'
  if (photo.officeUses) return 'OFFICE_USES'
  return photo.at !== null && now.getTime() - photo.at.getTime() <= BOX_PHOTO_OWN_MS ? null : 'TOO_LATE'
}

/** Photos made before this moment are deleted. */
export function boxPhotosBefore(now: Date): Date {
  const day = new Date(now)
  day.setUTCMonth(day.getUTCMonth() - BOX_PHOTO_KEEP_MONTHS)
  return day
}
