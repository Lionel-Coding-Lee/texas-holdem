import test from 'node:test'
import assert from 'node:assert/strict'
import { createGame, act, advance, legalActions, nextHand } from '../src/engine.js'
import { actionStrategy, botStyle, chooseAction } from '../src/bots.js'
import { DECK, score } from '../src/evaluator.js'

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

const levels = ['easy', 'normal', 'hard']

function headsUp() {
  return createGame({ names: ['庄', '大盲'] }, seeded(932))
}

function checkedToRiver() {
  const s = headsUp()
  act(s, { type: 'call' })
  while (s.street !== 'river') {
    if (s.actor === null) advance(s)
    else act(s, { type: 'check' })
  }
  return s
}

test('仅替当前座位决策，不读取牌堆、烧牌或他人底牌，也不修改牌局', () => {
  const s = headsUp()
  assert.throws(() => chooseAction(s, 1), /未轮到/)
  act(s, { type: 'call' })
  act(s, { type: 'check' })
  advance(s)
  act(s, { type: 'raise', to: 25 })
  assert.equal(s.actor, 0)
  const snapshot = structuredClone(s)
  const hide = (obj, key) => Object.defineProperty(obj, key, {
    get() { throw new Error('Private information read: ' + key) },
  })
  hide(snapshot, 'deck')
  hide(snapshot, 'burns')
  hide(snapshot.players[1], 'cards')
  const before = structuredClone(s)
  for (const level of levels) {
    assert.deepEqual(chooseAction(s, 0, level, seeded(66)), chooseAction(snapshot, 0, level, seeded(66)))
  }
  assert.deepEqual(s, before)
})

test('手持 AA 再加注，面对全下时 72 不同花弃牌，短码持 AA 跟注', () => {
  const s = headsUp()
  act(s, { type: 'raise', to: 60 })
  s.players[1].cards = ['Ac', 'As']
  for (const level of levels) {
    const action = chooseAction(s, 1, level, seeded(6))
    assert.equal(action.type, 'raise')
    assert.ok(action.to >= legalActions(s).minRaiseTo)
  }
  const overbet = createGame({ names: ['A', 'B'], stacks: [2000, 500] }, seeded(38))
  act(overbet, { type: 'raise', to: 2000 })
  for (const level of levels) {
    overbet.players[1].cards = ['7d', '2c']
    assert.equal(chooseAction(overbet, 1, level, seeded(5)).type, 'fold')
    overbet.players[1].cards = ['Ac', 'As']
    assert.equal(chooseAction(overbet, 1, level, seeded(5)).type, 'call')
  }
})

test('七名对手风格不同，庄家位置的起手范围比前位宽', () => {
  assert.equal(new Set([1, 2, 3, 4, 5, 6, 7].map(botStyle)).size, 7)
  const early = createGame({ dealer: 0 }, seeded(1))
  const late = createGame({ dealer: 3 }, seeded(1))
  while (late.actor !== 3) act(late, { type: 'fold' })
  for (const s of [early, late]) s.players[3].cards = ['Ad', '8c']
  assert.equal(chooseAction(early, 3, 'normal', () => 0.5).type, 'fold')
  assert.equal(chooseAction(late, 3, 'normal', () => 0.5).type, 'raise')
})

test('河牌能区分稳赢、公共牌平分与听牌落空', () => {
  const s = checkedToRiver()
  s.board = ['As', 'Ks', 'Qs', 'Jh', '7c']
  s.players[1].cards = ['Ts', 'Js']
  const first = actionStrategy(s, 1, 'hard')
  assert.equal(first.model, 'river-solver')
  assert.ok(first.iterations > 0 && first.ev >= s.pot)
  verifyStrategy(s, first)
  // Out of position the solver can prefer a check-raise. In position, a
  // check ends the hand and there is no further opportunity to extract value.
  act(s, { type: 'check' })
  s.players[1].cards = ['3s', '2d']
  s.players[0].cards = ['Ts', 'Js']
  assert.equal(chooseAction(s, 0, 'hard', seeded(239)).type, 'raise')
  act(s, { type: 'raise', to: 1000 })
  assert.equal(chooseAction(s, 1, 'hard', seeded(71)).type, 'fold')
  s.board = ['As', 'Ks', 'Qs', 'Js', 'Ts']
  for (const level of levels) assert.deepEqual(chooseAction(s, 1, level, seeded(77)), { type: 'call' })
})

test('混合三种难度完成 2、6、9 人比赛，所有行动合法、筹码守恒并决出冠军', () => {
  for (const count of [2, 6, 9]) {
    const rng = seeded(3245 + count)
    const names = Array.from({ length: count }, (_, i) => 'Player ' + i)
    const s = createGame({ names, startingStack: 640 }, rng)
    let steps = 0
    while (true) {
      assert.ok(++steps < 5000)
      if (s.result) {
        assert.equal(s.players.reduce((sum, p) => sum + p.stack, 0), count * 640)
        if (s.players.filter(p => p.stack).length === 1) break
        if (s.handNo % 8 === 0) {
          s.smallBlind *= 2
          s.bigBlind *= 2
        }
        nextHand(s, rng)
      } else if (s.actor === null) advance(s)
      else act(s, chooseAction(s, s.actor, levels[(s.handNo + s.actor) % 3], rng))
    }
  }
})

function verifyStrategy(state, strategy) {
  const { actions, ev } = strategy
  assert.ok(actions.length > 0)
  assert.ok(Math.abs(actions.reduce((n, a) => n + a.probability, 0) - 1) < 1e-10)
  assert.ok(Math.abs(actions.reduce((n, a) => n + a.ev * a.probability, 0) - ev) < 1e-8)
  for (const a of actions) {
    assert.ok(a.probability >= 0 && a.probability <= 1)
    assert.ok(Number.isFinite(a.ev))
    if (a.action.type === 'fold') assert.equal(a.ev, 0)
    act(structuredClone(state), a.action)
  }
}

test('边缘起手牌按明确概率混合，实际抽样频率与策略一致', () => {
  const s = createGame({ dealer: 3 }, seeded(1))
  s.players[0].cards = ['As', '4s']
  const strategy = actionStrategy(s, 0)
  assert.equal(strategy.model, 'preflop')
  assert.equal(strategy.equityModel, 'chart')
  assert.equal(strategy.equity, null)
  verifyStrategy(s, strategy)
  assert.ok(strategy.actions.filter(a => a.probability > 0.05).length > 1)
  const frequencies = { fold: 0, call: 0, raise: 0 }
  for (let i = 0; i < 1000; i++) {
    const action = chooseAction(s, 0, 'normal', () => (i + 0.5) / 1000)
    frequencies[action.type]++
  }
  for (const a of strategy.actions) {
    assert.ok(Math.abs(frequencies[a.action.type] - 1000 * a.probability) <= 1)
  }
})

test('河牌单挑面对全下时枚举 990 种组合，均匀范围下的胜率与跟注 EV 可独立复算', () => {
  const s = checkedToRiver()
  act(s, { type: 'raise', to: 1980 })
  const own = [...s.players[0].cards, ...s.board]
  const cards = DECK.filter(card => !own.includes(card))
  const value = score(own)
  let combinations = 0, points = 0
  for (let i = 0; i < cards.length; i++) {
    for (let j = 0; j < i; j++) {
      const other = score([...s.board, cards[i], cards[j]])
      combinations++
      points += value === other ? 0.5 : value > other ? 1 : 0
    }
  }
  assert.equal(combinations, 990)
  const exact = actionStrategy(s, 0, 'easy', () => assert.fail('无需抽样'))
  assert.equal(exact.model, 'showdown')
  assert.equal(exact.equityModel, 'enumerated')
  assert.equal(exact.terminal, true)
  assert.ok(Math.abs(exact.equity - points / 990) < 1e-12)
  const call = exact.actions.find(a => a.action.type === 'call')
  assert.ok(Math.abs(call.ev - (points / 990 * 4000 - 1980)) < 1e-8)
  verifyStrategy(s, exact)
})

test('挑战难度转牌单挑面对全下枚举所有河牌，短码跟注不计不可赢取的筹码', () => {
  const s = createGame({ names: ['庄', '盲'], stacks: [2000, 500] }, seeded(19))
  act(s, { type: 'call' })
  while (s.street !== 'turn') {
    if (s.actor === null) advance(s)
    else act(s, { type: 'check' })
  }
  act(s, { type: 'check' })
  act(s, { type: 'raise', to: 1980 })
  s.board = ['As', 'Ks', 'Qs', '7c']
  s.players[1].cards = ['Js', 'Ts']
  const result = actionStrategy(s, 1, 'hard', () => assert.fail('无需抽样'))
  assert.equal(result.equityModel, 'enumerated')
  const call = result.actions.find(a => a.action.type === 'call')
  assert.equal(call.probability, 1)
  assert.ok(Math.abs(call.ev - 520) < 1e-6)
  verifyStrategy(s, result)
})

test('三人全下公共牌平分时主池、边池分别计价，无独赢鱿鱼奖金', () => {
  const s = createGame({ names: ['庄', '小盲', '大盲'], stacks: [2000, 140, 500] }, seeded(41))
  while (s.street !== 'river') {
    if (s.actor === null) advance(s)
    else act(s, { type: legalActions(s).canCheck ? 'check' : 'call' })
  }
  act(s, { type: 'raise', to: 120 })
  act(s, { type: 'raise', to: 480 })
  s.board = ['As', 'Ks', 'Qs', 'Js', 'Ts']
  s.players[0].cards = ['2c', '3d']
  s.squid = { counts: [0, 1, 0], unit: 20, remaining: 1, total: 2 }
  const result = actionStrategy(s, 0, 'hard', seeded(92))
  // 420 / 3 + 720 / 2 - 480. Treating the full pot as three-way would fold.
  const call = result.actions.find(a => a.action.type === 'call')
  assert.ok(Math.abs(call.ev - 20) < 1e-6)
  assert.equal(call.probability, 1)
  verifyStrategy(s, result)
})

test('鱿鱼剩最后一只时，无持有者的独赢收益上升，已有持有者提升较小', () => {
  const s = createGame({ dealer: 3 }, seeded(219))
  s.players[0].cards = ['As', '4s']
  const classic = actionStrategy(s, 0)
  s.squid = { counts: [0, 0, 0, 0, 0, 0], total: 5, remaining: 5, unit: 20 }
  const early = actionStrategy(s, 0)
  s.squid = { ...s.squid, counts: [0, 1, 1, 1, 1, 0], remaining: 1 }
  const late = actionStrategy(s, 0)
  s.squid.counts = [1, 0, 1, 1, 1, 0]
  const protectedSeat = actionStrategy(s, 0)
  assert.equal(classic.bonus, 0)
  assert.ok(late.bonus > early.bonus)
  assert.ok(late.bonus > protectedSeat.bonus)
  assert.ok(late.ev > early.ev && early.ev > classic.ev)
})

test('八人桌随机牌局覆盖各街及三种难度，所有候选行动合法且 EV 与概率有效', () => {
  const names = Array.from({ length: 8 }, (_, i) => String(i))
  const rng = seeded(54985)
  const streets = new Set(), seats = new Set()
  for (let n = 0; n < 18; n++) {
    const s = createGame({ names, dealer: n % 8, startingStack: 800 }, rng)
    if (n % 2) s.squid = { counts: names.map(() => 0), total: 7, remaining: 7, unit: 20 }
    while (!s.result) {
      if (s.actor === null) { advance(s); continue }
      streets.add(s.street)
      seats.add(s.actor)
      const strategy = actionStrategy(s, s.actor, levels[(n + s.actor) % 3], rng)
      verifyStrategy(s, strategy)
      // Keep the occasional full field to the river to exercise 8-way sampling.
      if (n % 6 === 0) act(s, { type: legalActions(s).canCheck ? 'check' : 'call' })
      else {
        let r = rng()
        act(s, strategy.actions.find(a => (r -= a.probability) < 0).action)
      }
    }
    assert.equal(s.players.reduce((n, p) => n + p.stack, 0), 6400)
  }
  assert.equal(streets.size, 4)
  assert.equal(seats.size, 8)
})
