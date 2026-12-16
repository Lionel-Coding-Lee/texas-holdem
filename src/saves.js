import { ended } from './session.js'
import { AUTO_TAG, MAX_SAVE_CHARS, pack, unpack, parseData } from './save-codec.js'
import { validateSession, validateTraining } from './save-validation.js'

export { MAX_SAVE_CHARS }
const tag = 'TH1'
const slots = [1, 2, 3]

function keyFor(slot) {
  if (!slots.includes(slot)) throw new Error('请使用 1 至 3 号存档位')
  return 'holdem.backup.v1.' + slot
}

function label(name) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N} ._·（）()+-]{1,24}$/u.test(name.trim())) {
    throw new Error('名称限 1 至 24 个字，请使用文字、数字、空格或常用连接符')
  }
  return name.trim()
}

function metadata(slot, name, savedAt, { game, options }) {
  return {
    slot, empty: false, invalid: false, unavailable: false,
    name, savedAt, mode: game.mode, seats: options.seats, handNo: game.handNo,
    stack: game.players[0].stack, finished: ended(game),
  }
}

function encode(slot, name, session, training) {
  name = label(name)
  const savedAt = Date.now()
  try {
    if (typeof training === 'string') training = parseData(training)
    const json = JSON.stringify({ name, savedAt, session, training })
    // Validate an isolated copy before replacing any previous backup.
    const copy = parseData(json)
    validateSession(copy.session)
    validateTraining(copy.training)
    return { text: pack(json, tag), meta: metadata(slot, name, savedAt, copy.session) }
  } catch (err) {
    if (err?.message === '存档过大') throw new Error('存档过大，无法导出')
    throw new Error('当前存档数据不完整，未保存备份')
  }
}

export function exportSave(session, training = null, name = '') {
  return encode(null, name || '德州扑克', session, training).text
}

// A preview has no storage side effects. Only the UI may commit the session
// and training after the user explicitly chooses to replace their progress.
export function importSave(text) {
  if (typeof text !== 'string' || text.length > MAX_SAVE_CHARS) throw new Error('存档文本过长或无效')
  try {
    let name = '旧版存档', savedAt = null, training = null, session
    const raw = text.trim()
    if (raw.startsWith('{')) {
      session = parseData(raw)
    } else {
      const token = raw.replace(/[ \r\n\t]/g, '')
      if (token.startsWith(AUTO_TAG + '.')) {
        session = parseData(unpack(token, AUTO_TAG))
      } else {
        const data = parseData(unpack(token, tag))
        if (Object.keys(data).sort().join() !== 'name,savedAt,session,training' ||
            !Number.isSafeInteger(data.savedAt) || data.savedAt < 0 || data.savedAt > 8640000000000000) {
          throw new Error()
        }
        name = label(data.name)
        savedAt = data.savedAt
        training = validateTraining(data.training)
        session = data.session
      }
    }
    validateSession(session)
    return { session, training, meta: metadata(null, name, savedAt, session) }
  } catch {
    throw new Error('存档无效、已损坏或版本不兼容，请复制完整存档')
  }
}

function readRaw(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    throw new Error('无法访问本机存储')
  }
}

export function readSlot(slot) {
  const raw = readRaw(keyFor(slot))
  if (raw === null) throw new Error('此存档位为空')
  const data = importSave(raw)
  data.meta.slot = slot
  return data
}

export function listSlots() {
  return slots.map(slot => {
    const item = { slot, empty: false, invalid: false, unavailable: false,
      name: '', savedAt: null, mode: null, seats: 0, handNo: 0, stack: 0, finished: false }
    let raw
    try {
      raw = readRaw(keyFor(slot))
    } catch {
      return { ...item, unavailable: true }
    }
    if (raw === null) return { ...item, empty: true }
    try {
      return { ...importSave(raw).meta, slot }
    } catch {
      return { ...item, invalid: true }
    }
  })
}

export function saveSlot(slot, name, session, training = null) {
  const key = keyFor(slot)
  const { text, meta } = encode(slot, name, session, training)
  try {
    // One atomic write per slot. Never clear a previous save to make room.
    localStorage.setItem(key, text)
    return meta
  } catch {
    throw new Error('存储空间不足或不可写，原存档已保留')
  }
}

export function deleteSlot(slot) {
  const key = keyFor(slot)
  if (readRaw(key) === null) return false
  try {
    localStorage.removeItem(key)
    return true
  } catch {
    throw new Error('无法删除此存档，请检查本机存储权限')
  }
}
