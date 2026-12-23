/**
 * A calendar day and the design system's date pickers: they hold a day as a moment on the reader's own clock. There and back on that one
 * clock is always the same day, so this is the one file that may ask it; everything else keeps the day as it is written (`2026-12-23`).
 */
export const dateOfDay = (day: string): Date => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 12)

export const dayOfDate = (date: Date): string => `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** A day some days later (or earlier, below zero); no clock in it. */
export const dayPlus = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
