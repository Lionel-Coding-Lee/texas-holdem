import test from 'node:test'
import assert from 'node:assert/strict'
import { act, legalActions } from '../src/engine.js'
import {
  newSession, defaults, preferences, step, startNext, ended, revealed, snapshot, save, load,
  standings, ORBIT_LIMIT,
} from '../src/session.js'

function useStorage(t) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = new Map()
  const mock = {
    setItem: (key, value) => storage.set(key, value),
    getItem: key => storage.get(key) ?? null,
  }
  Object.defineProperty(globalThis, 'localStorage', { value: mock, configurable: true })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old)
    else delete globalThis.localStorage
  })
  return mock
}

function seeded(t, seed) {
  const original = Math.random
  t.after(() => { Math.random = original })
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

function foldToLast(session) {
  const { game } = session
  while (game.actor !== null) act(game, { type: 'fold' })
  step(session)
}

test('轮到玩家时等待输入，结算仅记录一次净收益，未摊牌的历史隐藏对手底牌', () => {
  const session = newSession()
  const { game, stats, past } = session
  const initial = structuredClone(session)
  step(session)
  assert.equal(startNext(session), false)
  assert.deepEqual(session, initial)
  step(session, { type: 'raise', to: 500 })
  foldToLast(session)
  assert.equal(revealed(game), false)
  assert.deepEqual(stats[0], { played: 1, won: 1, biggest: 30 })
  assert.deepEqual(stats[1], { played: 1, won: 0, biggest: 0 })
  const settled = structuredClone(session)
  step(session)
  assert.deepEqual(session, settled)
  assert.equal(startNext(session), true)
  assert.equal(past.length, 1)
  assert.deepEqual(past[0].players[0].cards, settled.game.players[0].cards)
  assert.ok(past[0].players.slice(1).every(p => !p.cards.length))
  assert.ok(!('deck' in past[0]) && !('burns' in past[0]))
  assert.deepEqual(past[0].history, settled.game.history)
})

test('多人全下须等行动结束再亮牌，弃牌者底牌不出现在历史中，出局后不再统计手数', t => {
  seeded(t, 1)
  const session = newSession({ ...defaults, seats: 3 })
  const { game, stats } = session
  step(session, { type: 'raise', to: 2000 })
  act(game, { type: 'fold' })
  assert.equal(revealed(game), false)
  const hidden = game.players[1].cards
  act(game, { type: 'call' })
  assert.equal(revealed(game), true)
  assert.equal(ended(game), false)
  for (const cards of [3, 4, 5]) {
    step(session)
    assert.equal(game.board.length, cards)
  }
  step(session)
  assert.deepEqual(game.result.busted, [2])
  assert.deepEqual(stats[0], { played: 1, won: 1, biggest: 2010 })
  assert.equal(startNext(session), true)
  const archive = session.past[0]
  assert.deepEqual(archive.players.map(p => p.cards.length), [2, 0, 2])
  for (const card of hidden) assert.ok(!JSON.stringify(archive).includes(JSON.stringify(card)))
  foldToLast(session)
  assert.deepEqual(stats.map(entry => entry.played), [2, 2, 1])
})

test('淘汰赛升盲从下一组的第一手开始，固定盲注保持不变，仅保留最近 40 手', () => {
  for (const escalating of [true, false]) {
    const session = newSession({ mode: 'knockout', seats: 2, escalating })
    for (let hand = 1; hand <= 42; hand++) {
      const sb = escalating ? [10, 15, 25, 40, 60, 100][Math.floor((hand - 1) / 8)] : 10
      assert.equal(session.game.smallBlind, sb)
      assert.equal(session.game.bigBlind, sb * 2)
      foldToLast(session)
      assert.equal(startNext(session), true)
      assert.equal(session.past[0].smallBlind, sb)
    }
    assert.equal(session.past.length, 40)
    assert.equal(session.past[0].handNo, 42)
    assert.equal(session.past.at(-1).handNo, 3)
  }
})

test('翻牌中途读档保留设置、轮次和牌堆，同样行动可复现余下发牌与结算', t => {
  useStorage(t)
  const session = newSession({ ...defaults, seats: 2 }, { ...preferences, sound: false, fourColor: true })
  step(session, { type: 'call' })
  act(session.game, { type: 'check' })
  step(session)
  act(session.game, { type: 'check' })
  assert.equal(session.game.street, 'flop')
  assert.equal(session.game.actor, 0)
  assert.equal(save(session), true)
  const restored = load()
  assert.deepEqual(restored, session)
  for (const s of [session, restored]) {
    while (!s.game.result) {
      if (s.game.actor === null) step(s)
      else act(s.game, { type: 'check' })
    }
  }
  assert.deepEqual(restored, session)
  assert.equal(save(restored), true)
  assert.deepEqual(load(), session)
  assert.equal(startNext(restored), true)
  assert.equal(save(restored), true)
  assert.deepEqual(load(), restored)
})

test('无存档、无效 JSON、筹码不守恒、重复牌与浏览器存储受限均安全返回', t => {
  const storage = useStorage(t)
  assert.equal(load(), null)
  storage.getItem = () => '{'
  assert.equal(load(), null)
  const s = newSession()
  storage.getItem = () => JSON.stringify(s)
  s.game.pot++
  assert.equal(load(), null)
  s.game.pot--
  const deck = s.game.deck
  delete s.game.deck
  assert.equal(load(), null)
  s.game.deck = deck
  const old = deck[0]
  deck[0] = s.game.players[1].cards[0]
  assert.equal(load(), null)
  deck[0] = old
  s.game.players[0].cards[1] = s.game.players[0].cards[0]
  assert.equal(load(), null)
  storage.getItem = storage.setItem = () => { throw new Error('Storage unavailable') }
  assert.equal(save(newSession()), false)
  assert.equal(load(), null)
})

test('六人淘汰赛通过玩家、电脑和自动发牌依次推进，玩家出局或夺冠后不能再发牌', t => {
  seeded(t, 4)
  const session = newSession({ mode: 'knockout', seats: 6, escalating: true })
  const { game, options, stats } = session
  let steps = 0
  while (!ended(game)) {
    assert.ok(++steps < 5000)
    if (game.result) assert.equal(startNext(session), true)
    else if (game.actor === 0) step(session, { type: legalActions(game).canCheck ? 'check' : 'call' })
    else step(session)
  }
  assert.equal(stats[0].played, game.handNo)
  const total = options.seats * options.startingStack
  assert.equal(game.players.reduce((n, p) => n + p.stack, 0), total)
  assert.ok(game.players[0].stack === 0 || game.players[0].stack === total)
  const final = snapshot(game)
  assert.equal(startNext(session), false)
  assert.deepEqual(snapshot(game), final)
})

test('默认八人固定盲注，从实际庄家起算十圈。二至八人满员桌末手才结束，同筹码并列', () => {
  const { game, options } = newSession()
  assert.equal(options.seats, 8)
  assert.equal(options.mode, 'classic')
  assert.equal(options.escalating, false)
  assert.equal(options.bounty, 1)
  assert.equal(game.actor, 0)
  assert.deepEqual(game.players.slice(-2).map(p => p.name), ['雷欧', '小鹿'])
  assert.equal(ORBIT_LIMIT, 10)
  assert.throws(() => newSession({ seats: 9 }))
  assert.throws(() => newSession({ seats: 1 }))
  assert.throws(() => newSession({ seats: 3.5 }))
  assert.throws(() => newSession({ mode: 'other' }))
  assert.throws(() => newSession({ mode: 'squid', bounty: 3 }))
  for (let seats = 2; seats <= 8; seats++) {
    const s = newSession({ seats })
    const g = s.game
    const first = Math.max(seats - 3, 0)
    for (let hand = 0; hand < seats * 10; hand++) {
      const last = hand === seats * 10 - 1
      assert.equal(g.handNo, hand + 1)
      assert.equal(g.orbit, 1 + Math.floor(hand / seats))
      assert.equal(g.dealer, (first + hand) % seats)
      assert.deepEqual([g.smallBlind, g.bigBlind], [10, 20])
      assert.equal(ended(g), false)
      foldToLast(s)
      assert.equal(ended(g), last)
      assert.equal(startNext(s), !last)
    }
    assert.equal(s.past.length, seats * 10 - 1)
    assert.equal(s.past.at(-1).handNo, 1)
    assert.equal(s.past.at(-1).orbit, 1)
    assert.equal(s.past[0].orbit, 10)
    assert.ok(standings(g).every(row => row.rank === 1 && row.stack === 2000))
  }
})

function blindShowdown(session) {
  const g = session.game
  step(session, { type: 'raise', to: 2000 })
  while (g.actor !== g.bb) act(g, { type: 'fold' })
  act(g, { type: 'call' })
  while (!g.result) step(session)
}

test('大盲出局导致连续坐庄，不重复计数。中途读档仍在该圈，之后按三人一圈', t => {
  useStorage(t)
  seeded(t, 1)
  const s = newSession({ seats: 4 })
  blindShowdown(s)
  assert.deepEqual(s.game.result.busted, [3])
  assert.deepEqual(s.game.pendingDealers, [0, 2])
  assert.equal(startNext(s), true)
  assert.equal(s.game.dealer, 1)
  assert.equal(s.past[0].dealer, 1)
  foldToLast(s)
  assert.deepEqual(s.game.pendingDealers, [0, 2])
  assert.equal(save(s), true)
  const restored = load()
  assert.deepEqual(restored, s)
  const g = restored.game
  while (startNext(restored)) {
    assert.equal(g.orbit, g.handNo <= 4 ? 1 : 2 + Math.floor((g.handNo - 5) / 3))
    foldToLast(restored)
  }
  assert.equal(g.handNo, 31)
  assert.equal(g.orbit, 10)
  assert.equal(standings(g).at(-1).id, 3)
})

test('玩家提前出局后可继续看电脑完成十圈，淘汰赛按原行为停止', t => {
  seeded(t, 4)
  const s = newSession({ seats: 4 })
  const g = s.game
  blindShowdown(s)
  assert.deepEqual(g.result.busted, [0])
  assert.equal(ended(g), false)
  const knockout = structuredClone(s)
  knockout.game.mode = knockout.options.mode = 'knockout'
  assert.equal(ended(knockout.game), true)
  assert.equal(startNext(knockout), false)
  // Let the computers play the next hand, then fold through the rest to
  // isolate the orbit limit from strategic decisions.
  assert.equal(startNext(s), true)
  while (!g.result) {
    assert.notEqual(g.actor, 0)
    step(s)
  }
  while (startNext(s)) foldToLast(s)
  assert.equal(s.stats[0].played, 1)
  assert.equal(g.handNo, 30)
  assert.equal(g.orbit, 10)
  assert.equal(ended(g), true)
  assert.deepEqual(standings(g).at(-1), { id: 0, name: '你', rank: 4, stack: 0, bustedAt: 1 })
})

test('只剩一名玩家时提前结算，同手出局先比较手前筹码，后出局者名次靠前', t => {
  seeded(t, 1)
  const s = newSession({ seats: 4, startingStack: 55 })
  const g = s.game
  // Before blinds, the four seats hold 20, 50, 50 and 100.
  for (const p of g.players) p.stack = [20, 50, 50, 100][p.id] - p.committed
  assert.deepEqual(standings(g).map(p => p.rank), [1, 2, 2, 4])
  step(s, { type: 'call' })
  act(g, { type: 'raise', to: 50 })
  act(g, { type: 'call' })
  act(g, { type: 'call' })
  while (!g.result) step(s)
  assert.deepEqual(g.result.busted, [0, 2])
  assert.deepEqual(standings(g).map(p => p.id), [1, 3, 2, 0])
  assert.deepEqual(standings(g).map(p => p.rank), [1, 2, 3, 4])
  assert.equal(startNext(s), true)
  // Seat 3 puts its remaining 50 chips at risk against seat 1.
  while (!g.result) {
    if (g.actor === null) step(s)
    else {
      const legal = legalActions(g)
      if (legal.canRaise && g.currentBet < 50) act(g, { type: 'raise', to: 50 })
      else act(g, { type: legal.canCheck ? 'check' : 'call' })
    }
  }
  assert.equal(ended(g), true)
  assert.equal(g.handNo, 2)
  assert.equal(startNext(s), false)
  assert.deepEqual(standings(g).map(p => p.bustedAt), [null, 2, 1, 1])
})

test('同时出局且手前筹码相同时并列，盲注不会影响名次', t => {
  seeded(t, 1)
  const s = newSession({ seats: 4 })
  step(s, { type: 'raise', to: 2000 })
  while (s.game.actor !== null) act(s.game, { type: 'call' })
  while (!s.game.result) step(s)
  assert.equal(ended(s.game), true)
  assert.deepEqual(s.game.result.busted, [0, 2, 3])
  assert.deepEqual(standings(s.game).map(p => p.rank), [1, 2, 2, 2])
})

function beforeCustomRules(session) {
  const data = structuredClone(session)
  delete data.book
  delete data.prefs.hud
  delete data.options.smallBlind
  delete data.options.ante
  delete data.options.orbitLimit
  delete data.game.ante
  delete data.game.orbitLimit
  for (const h of data.past) {
    for (const key of ['ante', 'orbitLimit', 'sb', 'bb', 'startingSquid']) delete h[key]
    for (const p of h.players) delete p.startingStack
  }
  return data
}

function saveAsLegacy(session) {
  const data = beforeCustomRules(session)
  delete data.options.mode
  delete data.options.bounty
  for (const key of ['mode', 'orbit', 'pendingDealers', 'eliminations']) delete data.game[key]
  for (const hand of data.past) {
    delete hand.mode
    delete hand.orbit
  }
  assert.equal(save(data), true)
}

test('旧存档保留淘汰赛规则和盲注节奏，恢复出局顺序与手前筹码，重复读档不丢失', t => {
  useStorage(t)
  seeded(t, 1)
  const s = newSession({ seats: 4, mode: 'knockout', escalating: true })
  blindShowdown(s)
  assert.equal(startNext(s), true)
  saveAsLegacy(s)
  const restored = load()
  assert.equal(restored.legacy, true)
  assert.equal(restored.options.mode, 'knockout')
  assert.equal(restored.game.mode, 'knockout')
  assert.equal(restored.options.escalating, true)
  assert.equal(restored.options.seats, 4)
  assert.equal(restored.options.smallBlind, 10)
  assert.equal(restored.game.ante, 0)
  assert.equal(restored.prefs.hud, false)
  assert.deepEqual(restored.past[0].players.map(p => p.startingStack), [2000, 2000, 2000, 2000])
  assert.deepEqual([restored.past[0].sb, restored.past[0].bb], [2, 3])
  assert.deepEqual(restored.game.eliminations[3], { handNo: 1, stack: 2000 })
  for (let i = 2; i <= 34; i++) {
    foldToLast(restored)
    assert.equal(startNext(restored), true)
  }
  assert.equal(restored.game.smallBlind, 60)
  assert.equal(save(restored), true)
  assert.deepEqual(load(), restored)
  assert.equal(newSession().legacy, undefined)
})

test('旧存档中玩家刚出局时保留本场结束状态', t => {
  useStorage(t)
  seeded(t, 4)
  const s = newSession({ seats: 4, mode: 'knockout' })
  blindShowdown(s)
  saveAsLegacy(s)
  const restored = load()
  assert.equal(restored.legacy, true)
  assert.equal(ended(restored.game), true)
  assert.equal(startNext(restored), false)
  assert.deepEqual(standings(restored.game), standings(s.game))
})

test('鱿鱼先结赏金再统计和判定淘汰，余额不够时提前结束', t => {
  useStorage(t)
  const s = newSession({ seats: 2, mode: 'squid', startingStack: 100, bounty: 5 })
  assert.equal(s.game.squid.unit, 100)
  foldToLast(s)
  assert.deepEqual(s.game.result.squid.delta, [-90, 90])
  assert.equal(s.stats[1].biggest, 100)
  assert.equal(ended(s.game), true)
  assert.deepEqual(s.game.eliminations[0], { handNo: 1, stack: 100 })
  assert.deepEqual(standings(s.game).map(p => p.stack), [200, 0])
  assert.equal(save(s), true)
  assert.deepEqual(load(), s)
})

test('鱿鱼批次和庄家圈独立计数，八人十圈后不可继续', () => {
  const s = newSession({ mode: 'squid', startingStack: 10000, bounty: 2 })
  for (let hand = 0; hand < 80; hand++) {
    assert.equal(s.game.squid.round, Math.floor(hand / 7) + 1)
    assert.equal(s.game.orbit, Math.floor(hand / 8) + 1)
    foldToLast(s)
    assert.equal(startNext(s), hand !== 79)
  }
  assert.equal(ended(s.game), true)
  assert.equal(s.past.length, 79)
  assert.equal(standings(s.game).reduce((sum, row) => sum + row.stack, 0), 80000)
})

test('不接受越界圈数、重复待坐庄席位、错记淘汰或鱿鱼数量不守恒的存档', t => {
  useStorage(t)
  const s = newSession({ mode: 'squid' })
  const { game: g } = s
  g.orbit = ORBIT_LIMIT + 1
  save(s)
  assert.equal(load(), null)
  g.orbit = 1
  g.pendingDealers.push(g.pendingDealers[0])
  save(s)
  assert.equal(load(), null)
  g.pendingDealers.pop()
  g.eliminations[0] = { handNo: 1, stack: 100 }
  save(s)
  assert.equal(load(), null)
  g.eliminations[0] = null
  g.squid.counts[1]++
  save(s)
  assert.equal(load(), null)
})

test('新局参数必须为范围内的整数，前注不超过初始大盲', () => {
  const { game, options, prefs } = newSession()
  assert.deepEqual([options.smallBlind, options.ante, options.orbitLimit], [10, 0, 10])
  assert.deepEqual([game.smallBlind, game.bigBlind, game.ante, game.orbitLimit], [10, 20, 0, 10])
  assert.equal(prefs.hud, false)
  for (const [key, invalid] of Object.entries({
    startingStack: [0, 1.5, 100000, '100'], smallBlind: [0, 1.5, 1001],
    ante: [-1, 0.5, 21], orbitLimit: [0, 1.5, 51],
  })) {
    for (const v of invalid) assert.throws(() => newSession({ [key]: v }), RangeError)
  }
  assert.throws(() => newSession({ smallBlind: 1, ante: 3 }), RangeError)
  const tiny = newSession({ smallBlind: 1, ante: 2, startingStack: 1, orbitLimit: 1 })
  assert.equal(tiny.game.pot, 8)
  assert.equal(tiny.game.actor, null)
  while (!tiny.game.result) step(tiny)
  assert.equal(tiny.game.result.pots[0].amount, 8)
})

test('一个自定义圈的经典与鱿鱼牌局轮庄完结，淘汰赛忽略圈数上限', () => {
  for (const mode of ['classic', 'squid', 'knockout']) {
    const s = newSession({ mode, seats: 3, orbitLimit: 1, smallBlind: 15, ante: 5 })
    assert.equal(s.game.pot, 60)
    for (let i = 1; i <= 3; i++) {
      foldToLast(s)
      const end = i === 3 && mode !== 'knockout'
      assert.equal(ended(s.game), end)
      assert.equal(startNext(s), !end)
    }
  }
})

test('升盲始终基于初始小盲按比例四舍五入，前注不变，读档后延续至最后一档', t => {
  useStorage(t)
  let s = newSession({ seats: 3, smallBlind: 3, ante: 2, escalating: true, startingStack: 99999, orbitLimit: 50 })
  const blinds = [3, 5, 8, 12, 18, 30, 45, 75, 120, 180, 300, 450, 600, 900, 1500, 1500]
  for (let i = 0; i < 128; i++) {
    const sb = blinds[Math.floor(i / 8)]
    assert.deepEqual([s.game.smallBlind, s.game.bigBlind, s.game.ante], [sb, 2 * sb, 2])
    if (i === 9 || i === 119) {
      assert.equal(save(s), true)
      s = load()
      assert.equal(s.options.smallBlind, 3)
    }
    foldToLast(s)
    assert.equal(startNext(s), true)
  }
})

test('最大参数八人五十圈，保留本局全部 400 手并正确恢复终局', t => {
  useStorage(t)
  const s = newSession({ startingStack: 99999, smallBlind: 1000, ante: 2000, orbitLimit: 50 })
  for (let hand = 1; hand <= 400; hand++) {
    assert.equal(s.game.pot, 19000)
    foldToLast(s)
    assert.equal(startNext(s), hand !== 400)
  }
  assert.equal(s.game.orbit, 50)
  assert.equal(s.past.length, 399)
  assert.equal(s.past.at(-1).handNo, 1)
  assert.equal(s.past[0].handNo, 399)
  assert.equal(save(s), true)
  const restored = load()
  assert.equal(ended(restored.game), true)
  assert.equal(restored.past.length, 399)
  assert.ok(standings(restored.game).every(p => p.stack === 99999))
})

test('快照保留前注、盲注座位、手前筹码和独立的手前鱿鱼状态，含退回及赏金', () => {
  const s = newSession({ mode: 'squid', seats: 3, smallBlind: 15, ante: 4, bounty: 2, orbitLimit: 3 })
  const g = s.game
  let balances = [2000, 2000, 2000]
  for (let hand = 1; hand <= 5; hand++) {
    const before = structuredClone(g.squid)
    const live = snapshot(g)
    assert.deepEqual(live.players.map(p => p.startingStack), balances)
    if (hand === 1) step(s, { type: 'raise', to: 200 })
    foldToLast(s)
    const settled = snapshot(g)
    assert.deepEqual(live.startingSquid, before)
    assert.deepEqual(settled.startingSquid, before)
    assert.deepEqual(settled.players.map(p => p.startingStack), balances)
    assert.deepEqual([settled.ante, settled.sb, settled.bb, settled.orbitLimit], [4, g.sb, g.bb, 3])
    assert.equal(settled.startingSquid.unit, 60)
    if (hand === 1) assert.ok(g.result.refunds[0] > 0)
    if (hand === 2) assert.ok(g.result.squid.delta.some(amount => amount !== 0))
    balances = g.players.map(p => p.stack)
    assert.equal(startNext(s), true)
    assert.deepEqual(s.past[0], settled)
  }
})

test('升级 v1.1 鱿鱼存档，在未结算或已结算手之后逆推历史，保留原升盲基数和剩余圈数', t => {
  useStorage(t)
  const s = newSession({ seats: 3, mode: 'squid', escalating: true })
  for (let i = 0; i < 10; i++) {
    foldToLast(s)
    assert.equal(startNext(s), true)
  }
  for (const settled of [false, true]) {
    if (settled) foldToLast(s)
    const old = beforeCustomRules(s)
    old.past.length = 6
    assert.equal(save(old), true)
    const restored = load()
    assert.equal(restored.options.smallBlind, 10)
    assert.equal(restored.game.smallBlind, 15)
    assert.equal(restored.game.orbit, 4)
    assert.equal(restored.game.orbitLimit, 10)
    assert.equal(restored.options.mode, 'squid')
    assert.equal(restored.prefs.hud, false)
    assert.deepEqual(restored.past, s.past.slice(0, 6))
    assert.deepEqual(snapshot(restored.game), snapshot(s.game))
    assert.equal(save(restored), true)
    assert.deepEqual(load(), restored)
  }
})
