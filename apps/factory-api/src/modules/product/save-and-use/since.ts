import { DomainError } from '@nexus/factory-domain/core/errors'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'
import type { CommandTools } from '../../../core/command'

/** "Omar changed it at 10:20; look first": an Undo that would wipe out what somebody saved after it. */
export async function changedSince({ tx, now }: CommandTools, inUse: { readonly id: string; readonly revision: number } | null): Promise<DomainError> {
  const row = inUse ? await tx.styleRevision.findUnique({ where: { id: inUse.id }, select: { releasedAt: true, releasedById: true } }) : null
  const who = row?.releasedById ? await tx.user.findUnique({ where: { id: row.releasedById }, select: { displayName: true } }) : null
  const site = await tx.site.findFirst({ orderBy: { code: 'asc' }, select: { timezone: true } })
  const at = (locale: string): string => (row?.releasedAt ? clockWords(row.releasedAt, now, locale, site?.timezone ?? BUSINESS_TIME_ZONE) : '')
  const version = inUse ? inUse.revision : ''
  const words = {
    en: `${who?.displayName ?? 'Somebody'} changed this product ${at('en-GB')}: version ${version} is in use. Look at it first.`,
    it: `${who?.displayName ?? 'Qualcuno'} ha cambiato questo prodotto ${at('it-IT')}: è in uso la versione ${version}. Prima guardala.`,
  }
  return new DomainError('conflict', words.en, [{ path: 'refusal/CHANGED_SINCE', message: words.en, words }], { en: words.en, it: words.it })
}

/** "at 10:20" on the same day, else with its date; on the clock of the factory. */
function clockWords(at: Date, now: Date, locale: string, timeZone: string): string {
  const day = (instant: Date) => new Intl.DateTimeFormat(locale, { timeZone, day: '2-digit', month: '2-digit' }).format(instant)
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: '2-digit', minute: '2-digit' }).format(at)
  const it = locale.startsWith('it')
  return day(at) === day(now) ? `${it ? 'alle' : 'at'} ${time}` : `${it ? 'il' : 'on'} ${day(at)} ${it ? 'alle' : 'at'} ${time}`
}
