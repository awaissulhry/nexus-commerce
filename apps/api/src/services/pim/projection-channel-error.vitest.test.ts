import { expect, it } from 'vitest'
import { ChannelUnreadableError, channelReadError } from './projection-channel-error.js'

it('a store that does not answer is said as such, with its reason', () => {
  const error = channelReadError('SHOPIFY', new Error('The Shopify account has no verified myshopify.com domain.'))
  expect(error).toBeInstanceOf(ChannelUnreadableError)
  expect(error).toMatchObject({ statusCode: 424, code: 'channel_unreadable', message: 'Shopify did not answer, so its variants cannot be shown. The Shopify account has no verified myshopify.com domain.' })
})
it('a fault of Nexus itself is never blamed on the store', () => {
  const bug = new Error('Invalid `prisma.channelListing.findMany()` invocation:\n\n  the column does not exist')
  expect(channelReadError('SHOPIFY', bug)).toBe(bug)
  const refused = Object.assign(new Error('Unknown product'), { statusCode: 404 })
  expect(channelReadError('SHOPIFY', refused)).toBe(refused)
  const other = new Error('x')
  expect(channelReadError('AMAZON', other)).toBe(other)
})
