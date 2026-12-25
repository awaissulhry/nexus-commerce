/**
 * A refusal of the SHAPE of what was sent, as the checker writes it ("Invalid string: must match pattern …", "Too big: expected …"): words for a
 * programmer. A page never shows one: it says in its own words what the field takes.
 */
export const isShapeSentence = (message: string): boolean => /^(?:Invalid (?:string|input|option|type|format|value|number|ISO|UUID|email|URL|element|key|discriminator)\b|Too (?:big|small)\b|Expected |Unrecognized key|(?:String|Number|Array) must )/.test(message)
