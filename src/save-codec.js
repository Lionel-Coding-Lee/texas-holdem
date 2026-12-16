import { deflateSync, Inflate } from 'fflate'

export const MAX_SAVE_CHARS = 2 * 1024 * 1024
export const MAX_BYTES = 8 * 1024 * 1024
export const AUTO_TAG = 'THA1'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let n = byte
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0)
  return n
})

// Detect accidental clipboard damage before inflating. Integrity checks
// never substitute for validating an imported session as untrusted data.
function crc32(data) {
  let n = 0xffffffff
  for (const b of data) n = crcTable[(n ^ b) & 255] ^ (n >>> 8)
  return ((~n) >>> 0).toString(16).padStart(8, '0')
}

function encode64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function decode64(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) throw new Error('编码错误')
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  if (encode64(bytes) !== text) throw new Error('编码不完整')
  return bytes
}

export function pack(json, tag) {
  if (json.length > MAX_BYTES) throw new Error('存档过大')
  const raw = encoder.encode(json)
  if (raw.length > MAX_BYTES) throw new Error('存档过大')
  const data = deflateSync(raw, { level: 4 })
  const encoded = [tag, raw.length, crc32(data), encode64(data)].join('.')
  if (encoded.length > MAX_SAVE_CHARS) throw new Error('存档过大')
  return encoded
}

export function unpack(text, tag) {
  if (typeof text !== 'string' || text.length > MAX_SAVE_CHARS) throw new Error('存档过大')
  const [version, length, sum, encoded, extra] = text.split('.', 5)
  if (version !== tag || !/^[1-9]\d{0,6}$/.test(length) || Number(length) > MAX_BYTES ||
      !/^[0-9a-f]{8}$/.test(sum) || !encoded || extra !== undefined) throw new Error('存档格式错误')
  const data = decode64(encoded)
  if (crc32(data) !== sum) throw new Error('存档校验失败')

  // Feed bounded chunks and stop as soon as the declared output is exceeded.
  // Never allocate from an unchecked archive header or inflate all input at once.
  const out = new Uint8Array(Number(length))
  let used = 0
  const stream = new Inflate(chunk => {
    if (used + chunk.length > out.length) throw new Error('解压长度超限')
    out.set(chunk, used)
    used += chunk.length
  })
  for (let i = 0; i < data.length; i += 1024) {
    stream.push(data.subarray(i, i + 1024), i + 1024 >= data.length)
  }
  if (used !== out.length) throw new Error('解压长度不符')
  return decoder.decode(out)
}

// Reject pathological nesting and oversized collections before JSON.parse.
// Keys are also checked before any migration, object merge or dynamic lookup.
const badKeys = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])
export function parseData(json) {
  if (typeof json !== 'string' || !json.length || json.length > MAX_BYTES) throw new Error('存档大小无效')
  let depth = 0, quoted = false, count = 0
  for (let i = 0; i < json.length; i++) {
    const c = json[i]
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
    } else if (c === '"') quoted = true
    else if (c === '[' || c === '{') {
      depth++
      count++
    } else if (c === ']' || c === '}') depth--
    else if (c === ',') count++
    if (depth > 24 || count > 800000) throw new Error('存档结构超限')
  }
  const data = JSON.parse(json)
  function check(value) {
    if (Array.isArray(value)) {
      for (const item of value) check(item)
    } else if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        if (badKeys.has(key) || !/^[A-Za-z0-9_+-]{1,48}$/.test(key)) throw new Error('存档字段无效')
        check(value[key])
      }
    } else if (typeof value === 'string') {
      if (value.length > 64 || !/^[\p{L}\p{N} ._·（）()+-]*$/u.test(value)) throw new Error('存档文字无效')
    } else if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
      throw new Error('存档数值无效')
    }
  }
  check(data)
  return data
}
