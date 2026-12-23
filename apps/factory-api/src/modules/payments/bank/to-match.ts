import type { Prisma } from '@nexus/factory-db'

/** A line somebody put away ("needs no match") and nobody took back. */
export const AWAY: Prisma.BankLineAsideWhereInput = { backAt: null }
/** A match that stands: accepted, and not taken back. */
export const LIVE: Prisma.BankMatchWhereInput = { acceptedAt: { not: null }, reversedAt: null }
/** The lines of the bank that wait for a match. Every count of them reads this one rule: the page, the tabs of Money, the month's lock. */
export const TO_MATCH: Prisma.BankLineWhereInput = { asides: { none: AWAY }, matches: { none: LIVE } }
