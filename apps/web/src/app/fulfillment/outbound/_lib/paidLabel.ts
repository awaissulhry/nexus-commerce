/**
 * Outbound — a parcel on hold because its label was paid and is not in Nexus (06-14). "Release" would let the next press buy a
 * second one, so the API leaves it on hold (PAID_LABEL) until a person says that the first label is void.
 */
export const isPaidLabelHold = (reason: string | null | undefined): boolean => !!reason?.startsWith('Label bought at the carrier but not recorded')

/** For the design system's confirm (`useActionConfirm`). */
export const paidLabelAsk = (ref: string, reason: string) => ({
  level: 'confirm' as const,
  title: `Is the paid label of ${ref} void?`,
  consequences: [reason, 'After the release the parcel can get a new label, and that one is paid too. Release it only when the first label is void at the carrier.'],
  confirmLabel: 'It is void: release',
})
