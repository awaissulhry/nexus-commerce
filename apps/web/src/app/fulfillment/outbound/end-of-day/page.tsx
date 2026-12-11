import EndOfDayScreen from './_eod/EndOfDayScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › End of day (plan U7; boards O34EndOfDay, O34EndOfDayPhone): ship what is printed, today's pickups, the
 * handover list. The screen lives in `./_eod/` with its pure model (`endOfDayModel.ts`, tested).
 */
export default function EndOfDayPage() {
  return <EndOfDayScreen />
}
