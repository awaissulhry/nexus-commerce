import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { floorChatFileCompleteContract, floorChatFileContract, floorChatListContract, floorChatMessagesContract, floorChatPostContract, floorChatStateContract } from './contract'

/**
 * owr-s5-1 — the floor chat's wall, on its contracts (written, not run: Owner rule). Every answer the floor reads is checked by its
 * zod output (the API answers only the declared fields): no field may carry money, a customer's name or a person's id. The PG test
 * checks the same on real answers (floor-chat.pg.vitest.test.ts).
 */

const ANSWERS: Record<string, z.ZodType> = {
  state: floorChatStateContract.response[200],
  list: floorChatListContract.response[200],
  messages: floorChatMessagesContract.response[200],
  post: floorChatPostContract.response[201],
  postAgain: floorChatPostContract.response[200],
  file: floorChatFileContract.response[201],
  fileComplete: floorChatFileCompleteContract.response[200],
}

/** Every property name of a JSON schema, at any depth. */
function propertiesOf(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(propertiesOf)
  if (!schema || typeof schema !== 'object') return []
  const node = schema as Record<string, unknown>
  const own = node.properties && typeof node.properties === 'object' ? Object.keys(node.properties as object) : []
  return [...own, ...Object.values(node).flatMap(propertiesOf)]
}

// The floor chat's own answers: the file parts (fileView, presignedView) are the files platform's, the same for every floor upload.
const CHAT_ANSWERS = ['state', 'list', 'messages', 'post', 'postAgain']
const MONEY = /price|amount|cost|margin|total|currency/i
const PERSON = /^(userId|workerId|employeeId|authorId|actorId|personId|createdById|deviceId|partyId|customerName|customer|email|phone)$/i

describe('the floor chat answers — the wall', () => {
  it('no money field anywhere', () => {
    for (const [name, schema] of Object.entries(ANSWERS)) {
      const keys = propertiesOf(z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }))
      expect(keys.filter((key) => MONEY.test(key)), name).toEqual([])
    }
  })

  it('no person id and no customer name in the chat answers: a face is YOU · OFFICE · WORKER · FLOOR, a basket says its customer CODE', () => {
    for (const name of CHAT_ANSWERS) {
      const keys = propertiesOf(z.toJSONSchema(ANSWERS[name]!, { io: 'output', unrepresentable: 'any' }))
      expect(keys.filter((key) => PERSON.test(key)), name).toEqual([])
    }
  })

  it('a message carries its face and at most a name, never who by id', () => {
    const keys = propertiesOf(z.toJSONSchema(ANSWERS.messages!, { io: 'output', unrepresentable: 'any' }))
    expect(keys).toEqual(expect.arrayContaining(['face', 'name', 'kind', 'text', 'files', 'quote', 'mention', 'erased']))
  })
})
