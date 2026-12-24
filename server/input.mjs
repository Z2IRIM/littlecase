import { createHash, randomBytes } from 'node:crypto'

export class Fault extends Error {
  // Only intentional messages may reach the client.
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// Stop before any write on a failed precondition.
export function requireThat(test, message = '输入不符合要求', status = 422) {
  if (!test) throw new Fault(status, message)
}

// Generate opaque values for pairing, context and session grants.
export function secret() {
  return randomBytes(32).toString('base64url')
}

// Persist only high-entropy credential fingerprints.
export function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

// Accept only known JSON fields and reject arrays where a record is required.
export function shape(data, keys) {
  requireThat(data && typeof data === 'object' && !Array.isArray(data) &&
    Object.keys(data).every(k => keys.includes(k)))
  return data
}

// Preserve exact user text, including surrounding whitespace.
export function content(value, limit = 100000) {
  requireThat(typeof value === 'string' && value.length <= limit && !value.includes('\0') && value.isWellFormed())
  return value
}

// Bound short labels and exclude display-control characters.
export function label(value, limit = 100) {
  const clean = content(value,limit).trim()
  requireThat(clean && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(clean))
  return clean
}

// Check the identifier before use in any storage path or lookup.
export function key(value) {
  requireThat(typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(value))
  return value
}

// Validate a user-facing file policy and keep byte and millisecond arithmetic exact.
export function limits(body) {
  const { hours, mb } = shape(body, ['hours','mb'])
  requireThat([hours, mb].every(n => Number.isSafeInteger(n) && n > 0) &&
    Number.isSafeInteger(mb * 1_000_000) && Number.isSafeInteger(Date.now() + hours * 3600000) &&
    Date.now() + hours * 3600000 < 8.64e15, '请输入有效的正整数小时数和 MB 上限')
  return { hours, mb }
}

// Parse a strictly bounded UTF-8 JSON body. Files bypass this reader.
export async function readJson(req) {
  requireThat(/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']), '请发送 JSON', 415)
  const chunks = []
  let total = 0
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    total += chunk.length
    requireThat(total <= 1048576, '请求内容过长', 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
  } catch {
    throw new Fault(400,'无法解析请求')
  }
}
