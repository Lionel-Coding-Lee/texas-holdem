import assert from 'node:assert/strict'
import test from 'node:test'
import { act, legalActions } from '../src/engine.js'
import { newSession, step, startNext, load, save, rebuy, cashOut } from '../src/session.js'
import {
  saveSlot, readSlot, listSlots, deleteSlot, exportSave, importSave, MAX_SAVE_CHARS,
} from '../src/saves.js'
import { pack, unpack, MAX_BYTES } from '../src/save-codec.js'

const auto = 'holdem.single.v1'
const plain = value => JSON.parse(JSON.stringify(value))
const training = {
  attempts: 3, scored: 2, correct: 1, scoreSum: 160,
  byId: { custom: { attempts: 3, scored: 2, correct: 1, scoreSum: 160 } },
  byStreet: { flop: { attempts: 3, scored: 2, correct: 1, scoreSum: 160 } },
}

function storage(t) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const files = new Map()
  const mock = {
    files, blocked: false, quota: Infinity,
    getItem(key) {
      if (mock.blocked) throw new Error('denied')
      return files.get(key) ?? null
    },
    setItem(key, text) {
      if (mock.blocked || text.length > mock.quota) throw new Error('quota')
      files.set(key, text)
    },
    removeItem(key) {
      if (mock.blocked) throw new Error('denied')
      files.delete(key)
    },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: mock, configurable: true })
  const random = Math.random
  let seed = 21
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  t.after(() => {
    Math.random = random
    if (old) Object.defineProperty(globalThis, 'localStorage', old)
    else delete globalThis.localStorage
  })
  return mock
}

function finish(s, folds = false) {
  const g = s.game
  while (!g.result) {
    const l = legalActions(g)
    if (!l) step(s)
    else if (folds && l.canFold) act(g, { type: 'fold' })
    else act(g, { type: l.canCheck ? 'check' : 'call' })
  }
}
function envelope(session, extra = {}) {
  return pack(JSON.stringify({ name: '测试', savedAt: 12, session, training: null, ...extra }), 'TH1')
}

test('三个命名槽与自动存档相互独立，读取与导入不覆盖当前游戏', t => {
  const db = storage(t)
  const original = newSession()
  assert.equal(save(original), true)
  assert.equal(db.files.get(auto), JSON.stringify(original))
  assert.deepEqual(listSlots().map(m => [m.slot, m.empty]), [[1, true], [2, true], [3, true]])
  for (const slot of [1, 2, 3]) {
    const s = newSession({ seats: slot + 1, mode: slot === 1 ? 'squid' : 'classic' })
    const name = '牌桌 ' + slot
    const meta = saveSlot(slot, name, s, training)
    assert.equal(meta.name, name)
    assert.equal(meta.slot, slot)
    assert.equal(meta.seats, slot + 1)
    const preview = readSlot(slot)
    assert.deepEqual(preview.meta, meta)
    assert.deepEqual(preview.training, training)
    assert.deepEqual(preview.session, plain(s))
    preview.session.game.players[0].stack = 1
    assert.deepEqual(readSlot(slot).session, plain(s))
  }
  assert.deepEqual(listSlots().map(m => m.name), ['牌桌 1', '牌桌 2', '牌桌 3'])
  assert.deepEqual(load(), plain(original))
  const next = newSession({ mode: 'bomb' })
  const text = exportSave(next)
  assert.ok(text.startsWith('TH1.'))
  const preview = importSave(text)
  assert.deepEqual(load(), plain(original))
  assert.equal(save(preview.session), true)
  assert.deepEqual(load(), plain(next))
  assert.equal(deleteSlot(2), true)
  assert.equal(deleteSlot(2), false)
  assert.throws(() => readSlot(2))
  assert.equal(readSlot(3).meta.name, '牌桌 3')
  assert.deepEqual(load(), plain(next))
})

test('名称和槽位校验，损坏槽可单独删除，访问受限时不丢失已有数据', t => {
  const db = storage(t)
  const s = newSession()
  for (const slot of [0, 4, 1.5, '1', '__proto__', null]) {
    assert.throws(() => saveSlot(slot, '测试', s))
    assert.throws(() => readSlot(slot))
    assert.throws(() => deleteSlot(slot))
  }
  for (const name of ['', '  ', 'a'.repeat(25), '<b>名字</b>', '" bad=', 'a\nb']) {
    assert.throws(() => saveSlot(1, name, s))
  }
  saveSlot(1, ' 原档 A-1 ', s)
  assert.equal(readSlot(1).meta.name, '原档 A-1')
  const before = new Map(db.files)
  db.quota = 30
  assert.throws(() => saveSlot(1, '新局', newSession()), /空间/)
  assert.deepEqual(db.files, before)
  db.blocked = true
  assert.ok(listSlots().every(item => item.unavailable))
  assert.throws(() => readSlot(1))
  assert.throws(() => deleteSlot(1))
  assert.equal(save(s), false)
  assert.equal(load(), null)
  db.blocked = false
  assert.deepEqual(db.files, before)
  db.files.set([...before.keys()][0], 'TH1.invalid')
  assert.equal(listSlots()[0].invalid, true)
  assert.throws(() => readSlot(1))
  assert.equal(deleteSlot(1), true)
})

test('所有玩法的发牌、下注、摊牌及历史可迁移，保留头像、牌背、桌布及可选训练', t => {
  storage(t)
  for (const mode of ['classic', 'squid', 'knockout', 'short', 'bomb', 'double', 'hunter', 'cash']) {
    const s = newSession({ mode, seats: 4, runTwice: true, straddle: true, ante: 4 },
      { heroAvatar: 7, back: 'black', felt: 'wine' })
    for (let i = 0; i < 3; i++) {
      if (i) assert.equal(startNext(s), true)
      const text = exportSave(s, JSON.stringify(training), '测试')
      const preview = importSave(text.match(/.{1,54}/g).join('\n'))
      assert.deepEqual(preview.session, plain(s))
      assert.deepEqual(preview.training, training)
      assert.equal(preview.meta.mode, mode)
      const l = legalActions(s.game)
      if (l) act(s.game, { type: l.canCheck ? 'check' : 'call' })
      assert.deepEqual(importSave(exportSave(s)).session, plain(s))
      finish(s)
      if (mode === 'cash') rebuy(s)
      assert.deepEqual(importSave(exportSave(s)).session, plain(s))
    }
    if (mode === 'cash') {
      assert.ok(cashOut(s))
      assert.equal(importSave(exportSave(s)).meta.finished, true)
    }
  }
})

test('自动存档保留 JSON，额度紧张时回退到压缩，全部写入失败不清空旧档', t => {
  const db = storage(t)
  const s = newSession()
  db.quota = 2000
  assert.ok(JSON.stringify(s).length > db.quota)
  assert.equal(save(s), true)
  const stored = db.files.get(auto)
  assert.ok(stored.startsWith('THA1.'))
  assert.deepEqual(load(), plain(s))
  assert.deepEqual(importSave(stored).session, plain(s))
  db.quota = 0
  assert.equal(save(newSession()), false)
  assert.equal(db.files.get(auto), stored)
  db.files.set(auto, stored.slice(0, -3))
  assert.equal(load(), null)
})

test('400 手长局自动压缩，文本和手动槽完整保留第一手及终局', t => {
  const db = storage(t)
  const s = newSession({ mode: 'double', startingStack: 99999, smallBlind: 100, ante: 5, orbitLimit: 50 })
  do {
    finish(s, true)
  } while (startNext(s))
  assert.equal(s.game.handNo, 400)
  assert.ok(save(s))
  assert.ok(db.files.get(auto).startsWith('THA1.'))
  const text = exportSave(s)
  assert.ok(text.length < JSON.stringify(s).length / 2)
  assert.equal(importSave(text).session.past.at(-1).handNo, 1)
  assert.equal(load().past.length, 399)
  assert.equal(saveSlot(3, '五十圈', s).finished, true)
  assert.deepEqual(readSlot(3).session, plain(s))
})

test('旧版本原始 JSON 通过离线迁移还原，并且导入过程从不写入本机', t => {
  const db = storage(t)
  const s = newSession({ mode: 'knockout', seats: 3 })
  finish(s, true)
  startNext(s)
  delete s.book
  delete s.reports
  delete s.drills
  delete s.prefs.hud
  for (const k of ['mode', 'bounty', 'smallBlind', 'ante', 'orbitLimit', 'runTwice', 'straddle', 'bombBB']) {
    delete s.options[k]
  }
  for (const h of [s.game, ...s.past]) {
    for (const k of ['mode', 'ante', 'orbit', 'orbitLimit', 'reads', 'startingPendingDealers', 'pendingDealers',
      'straddle', 'straddler', 'bombBB', 'board2', 'sharedCount', 'runTwice', 'eliminations']) delete h[k]
  }
  for (const h of s.past) {
    delete h.sb
    delete h.bb
    for (const p of h.players) delete p.startingStack
  }
  const loaded = importSave(JSON.stringify(s))
  assert.equal(loaded.session.legacy, true)
  assert.equal(loaded.session.game.mode, 'knockout')
  assert.equal(loaded.session.game.ante, 0)
  assert.equal(loaded.session.past[0].players[0].startingStack, 2000)
  assert.equal(loaded.session.book.career.totals[0].hands, 1)
  assert.equal(db.files.size, 0)
})

test('拒绝无效校验、未知版本、超过输入或解压上限的文本、伪造长度和过深嵌套', () => {
  const text = exportSave(newSession())
  const parts = text.split('.')
  parts[2] = parts[2] === 'ffffffff' ? '00000000' : 'ffffffff'
  for (const bad of ['', null, {}, 'X'.repeat(MAX_SAVE_CHARS + 1), text.slice(0, -5), parts.join('.'),
    text.replace(/^TH1/, 'TH3'), text.replace(/^TH1\.\d+/, 'TH1.' + (MAX_BYTES + 1)),
    '{"x":' + '['.repeat(50) + '0' + ']'.repeat(50) + '}']) assert.throws(() => importSave(bad))
  const expanded = pack('A'.repeat(2 * 1024 * 1024), 'TH1').replace(/^TH1\.\d+/, 'TH1.64')
  assert.throws(() => unpack(expanded, 'TH1'), /超限/)
  assert.throws(() => pack('A'.repeat(MAX_BYTES + 1), 'TH1'))
})

test('有正确校验和也必须拒绝注入、原型键、无效训练和伪造的牌局与成绩', t => {
  const db = storage(t)
  const s = newSession({ seats: 3 })
  finish(s, true)
  startNext(s)
  assert.ok(save(s))
  const original = db.files.get(auto)
  for (const change of [
    x => { x.game.players[1].name = '<img>' },
    x => { x.past[0].players[0].name = '未知玩家' },
    x => { x.game.history[0].amount = '10' },
    x => { x.past[0].history[0].type = 'unknown' },
    x => { x.past[0].result.winners = [7] },
    x => { x.game.reads[0].vpip = 'text' },
    x => { x.prefs.felt = 'red' },
    x => { x.prefs.back = 'emerald' },
    x => { x.prefs.heroAvatar = 8 },
    x => { x.options.difficulty = 'custom' },
    x => { x.game.deck[0] = x.game.players[0].cards[0] },
    x => { x.game.players[0].stack++ },
    x => { x.game.currentBet++ },
    x => { x.book.career.matches.push({ mode:'unknown' }) },
    x => { x.book.career.trend.push('text') },
    x => { x.stats[0].biggest = '1000' },
    x => { x.reports[1][0].grade = 'unknown' },
    x => { x.book.career.positions = JSON.parse('{"__proto__":{"poisoned":true}}') },
    x => { x.book.career.starting = { constructor: { prototype: {} } } },
    x => { x.options.unknown = {} },
  ]) {
    const bad = plain(s)
    change(bad)
    assert.throws(() => importSave(envelope(bad)), /无效/)
  }
  assert.throws(() => importSave(envelope(s, { name: '"<x>' })))
  assert.throws(() => importSave(envelope(s, { training: { ...training, attempts: 40 } })))
  assert.throws(() => importSave(envelope(s, { training: { ...training, byId: { ghost: training.byId.custom } } })))
  assert.equal(Object.hasOwn(Object.prototype, 'poisoned'), false)
  assert.equal(db.files.get(auto), original)
})
