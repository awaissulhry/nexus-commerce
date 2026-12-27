/**
 * Returns — what the buyer says, in English, under their own words. Made once, in the background, by the translator of Messages with
 * its switch, its budget and its daily limit (messages/message-ai.service.ts), and WITHOUT the person: names, address and phone are
 * taken out before the text leaves. Off, or it fails: the own words stand alone.
 */
import { guessLanguage } from '@nexus/shared/message-language'
import { maskPerson } from '@nexus/shared/message-privacy'
import prisma from '../../../db.js'
import { envEnabled } from '../../../utils/env-flag.js'
import { logger } from '../../../utils/logger.js'
import { aiProblem, MESSAGE_AI_SWITCH } from '../../messages/ai-state.js'
import { ask, LINES_A_DAY, translatePrompt, words } from '../../messages/message-ai.service.js'
import { readSettings } from '../../messages/settings-store.js'
import { personOf } from '../../messages/thread-read.js'
import type { Desk } from './facts.js'

const AT_ONCE = 5
const working = new Set<string>()

/** Never waits, never throws. */
export function englishSoon(desks: readonly Pick<Desk, 'ret'>[]): void {
  if (!envEnabled(MESSAGE_AI_SWITCH)) return
  const mine = desks.filter(({ ret }) => ret.buyerComment && !ret.buyerCommentEn && !working.has(ret.id) && ret.buyerComment.replace(/[^\p{L}]/gu, '').length >= 4 && guessLanguage(ret.buyerComment) !== 'en').slice(0, AT_ONCE)
  if (!mine.length) return
  for (const { ret } of mine) working.add(ret.id)
  void (async () => {
    try {
      if (!(await readSettings()).translateIn || (await aiProblem('message-translate'))) return
      if ((await prisma.aiUsageLog.count({ where: { feature: 'message-translate', createdAt: { gt: new Date(Date.now() - 86_400_000) } } })) >= LINES_A_DAY) return
      for (const { ret } of mine) {
        const text = ret.buyerComment!.slice(0, 2_000)
        const masked = maskPerson(text, personOf({ buyerName: null, replyTo: null }, ret.order as never))
        const { value } = await ask('message-translate', ret.id, translatePrompt(masked.text, 'English'), 2_048, (answer) => words(answer.text, text.length * 4 + 400), 'Return')
        // Only while the buyer's words are still the same.
        await prisma.return.updateMany({ where: { id: ret.id, buyerComment: ret.buyerComment, buyerCommentEn: null }, data: { buyerCommentEn: masked.restore(value) } })
      }
    } catch (error) {
      logger.info('returns: the English words were not made', { returns: mine.length, reason: (error as { code?: string }).code ?? (error instanceof Error ? error.name : 'unknown') })
    } finally {
      setTimeout(() => { for (const { ret } of mine) working.delete(ret.id) }, 60_000).unref?.()
    }
  })()
}
