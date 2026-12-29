/** Messages — the ways out, by route. Etsy and WhatsApp have none: nobody sends there from Nexus. */
import type { MessageRoute } from '@nexus/shared/messages'
import { amazonKindAdapter } from './amazon-kind.js'
import { ebayAdapter } from './ebay.js'
import { amazonMailAdapter, mailAdapter } from './mail.js'
import { metaAdapters } from './meta.js'
import type { ChannelAdapter } from './types.js'

export const ADAPTERS: Partial<Record<MessageRoute, ChannelAdapter>> = { EBAY: ebayAdapter, AMAZON: amazonKindAdapter, AMAZON_MAIL: amazonMailAdapter, EMAIL: mailAdapter, ...metaAdapters }
