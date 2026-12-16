import test from 'node:test'
import assert from 'node:assert/strict'
import { createGame, legalActions, act, advance } from '../src/engine.js'
import { initSquid, awardSquid } from '../src/squid.js'
import { newSession, snapshot, startNext, step, load, save } from '../src/session.js'
import { actionStrategy } from '../src/bots.js'
import { heroDecisions, replayAt, replayEnd } from '../src/replay.js'

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

function visible(game) {
  const { deck, burns, pendingDealers, eliminations, ...state } = structuredClone(game)
  if (state.startingPendingDealers) state.pendingDealers=state.startingPendingDealers.slice()
  for (const p of state.players) {
    if (p.id !== 0 && (!game.result?.showdown || p.folded || p.out)) p.cards = []
  }
  return state
}

// Keep the original live states as an independent reference, then rewind
// solely from the final, serializable history snapshot.
function sample() {
  const game = createGame({ names: ['你', '甲', '乙'], ante: 5 }, seeded(7))
  Object.assign(game, { mode: 'squid', orbit: 1, orbitLimit: 10 })
  initSquid(game, 2)
  const frames = new Map()
  const sequence = [60, 'fold', 'call', 'deal', 'check', 80, 200, 'call',
    'deal', 'check', 'check', 'deal', 90, 'call', 'settle']
  for (const command of sequence) {
    frames.set(game.history.length, visible(game))
    if (game.actor === null) advance(game)
    else act(game, typeof command === 'number' ? { type: 'raise', to: command } : { type: command })
  }
  awardSquid(game)
  frames.set(game.history.length + 1, visible(game))
  const hand = JSON.parse(JSON.stringify(snapshot(game)))
  return { frames, hand }
}

test('索引从发底牌开始，逐人缴前注后轮到两盲，筹码与下注额逐步变化', () => {
  const { hand } = sample()
  const first = replayAt(hand)
  assert.equal(first.actor, null)
  assert.deepEqual(first.players.map(p => p.stack), [2000, 2000, 2000])
  assert.deepEqual(first.players.map(p => p.cards), [hand.players[0].cards, [], []])
  assert.deepEqual(first.history, [])
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => replayAt(hand, i).pot), [0, 5, 10, 15, 25, 45])
  assert.deepEqual(replayAt(hand, 3).players.map(p => p.bet), [0, 0, 0])
  assert.deepEqual(replayAt(hand, 4).players.map(p => p.bet), [0, 10, 0])
  assert.equal(replayAt(hand, 4).actor, null)
  assert.equal(replayAt(hand, 5).actor, 0)
  assert.equal(legalActions(replayAt(hand, 5)).maxRaiseTo, 1995)
})

test('任意跳转精确重现所有街与结算，摊牌时只公开对手实际亮出的两张', () => {
  const { hand, frames } = sample()
  assert.equal(replayEnd(hand), 20)
  assert.deepEqual(heroDecisions(hand), [5, 10, 12, 15, 18])
  assert.deepEqual([8, 9, 13, 14, 16, 17].map(i => replayAt(hand, i).board.length), [0, 3, 3, 4, 4, 5])
  const original = structuredClone(hand)
  for (const [i, reference] of [...frames].reverse()) {
    const state = replayAt(hand, i)
    assert.deepEqual(state, reference)
    assert.equal(JSON.stringify(state.history), JSON.stringify(reference.history))
    assert.deepEqual(legalActions(state), legalActions(reference))
    assert.ok(!('deck' in state) && !('burns' in state))
  }
  const atEnd = replayAt(hand, replayEnd(hand))
  assert.deepEqual(atEnd.players[1].cards, [])
  assert.equal(atEnd.players[2].cards.length, 2)
  assert.deepEqual(replayAt(hand, 19).players[2].cards, [])
  assert.deepEqual(hand, original)
})

function block(obj, key) {
  Object.defineProperty(obj, key, { get() { throw new Error('越界读取 ' + key) } })
}

test('每个英雄决策只读取手前信息和日志前缀，分析结果与当时完全一致', () => {
  const { hand, frames } = sample()
  for (const index of heroDecisions(hand)) {
    const censored = structuredClone(hand)
    for (const key of ['result', 'board', 'pot', 'deck', 'burns', 'squid']) block(censored, key)
    for (const p of censored.players) {
      for (const key of ['committed', 'stack', 'bet', 'folded', 'out', 'lastAction']) block(p, key)
      if (p.id) block(p, 'cards')
    }
    for (let i = 0; i < censored.history.length; i++) {
      if (i >= index) block(censored.history, i)
      else block(censored.history[i], 'hidden')
    }
    const state = replayAt(censored, index)
    assert.equal(state.actor, 0)
    assert.equal(state.result, null)
    assert.equal(state.history.length, index)
    assert.deepEqual(state, frames.get(index))
    assert.deepEqual(actionStrategy(state, 0, 'hard', seeded(5)),
      actionStrategy(frames.get(index), 0, 'hard', seeded(5)))
    const old = structuredClone(hand)
    act(state, { type: legalActions(state).canCheck ? 'check' : 'fold' })
    state.squid.counts[0]++
    state.board.pop()
    state.players[0].cards.pop()
    assert.deepEqual(hand, old)
  }
})

test('短码前注、未缴足的盲注和三个底池，直播已全下时仍等结算才亮牌', () => {
  const game = createGame({ names: ['你', '甲', '乙', '丙'], stacks: [5, 12, 8, 100], ante: 10 }, seeded(4))
  Object.assign(game, { mode: 'classic', orbit: 2, orbitLimit: 5 })
  const before = snapshot(game)
  assert.equal(replayEnd(before), 5)
  assert.equal(legalActions(replayAt(before, 5)).callAmount, 2)
  act(game, { type: 'call' })
  while (!game.result) {
    const live = snapshot(game)
    assert.ok(live.players[1].cards.length)
    assert.ok(replayAt(live, replayEnd(live)).players.slice(1).every(p => !p.cards.length))
    assert.throws(() => replayAt(live, replayEnd(live) + 1))
    advance(game)
  }
  const hand = snapshot(game)
  assert.deepEqual(heroDecisions(hand), [])
  const end = replayAt(hand, replayEnd(hand))
  assert.deepEqual(end.result.pots.map(p => p.amount), [20, 9, 8])
  assert.deepEqual(end, visible(game))
})

test('累计短全下只对部分玩家重开加注，重放可直接重做英雄决策', () => {
  const game = createGame({ names: ['你', '甲', '乙', '丙', '丁'], stacks: [1000, 120, 1000, 1000, 90] })
  Object.assign(game, { mode: 'classic', orbit: 2, orbitLimit: 5 })
  for (const value of [70, 90, 0, 120, 0, 0, 0]) {
    act(game, value ? { type: 'raise', to: value } : { type: 'call' })
  }
  const hand = snapshot(game)
  const [first, second] = heroDecisions(hand)
  const canRaise = replayAt(hand, first)
  assert.equal(legalActions(canRaise).minRaiseTo, 140)
  act(canRaise, { type: 'raise', to: 140 })
  assert.equal(canRaise.currentBet, 140)
  const locked = replayAt(hand, second)
  assert.equal(legalActions(locked).canRaise, false)
  assert.equal(legalActions(locked).callAmount, 30)
  assert.throws(() => act(locked, { type: 'raise', to: 170 }))
  act(locked, { type: 'call' })
  assert.deepEqual(locked, visible(game))
})

test('从旧存档恢复盲位、起始筹码和发奖前鱿鱼，未摊牌时结算也不读对手底牌', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let json
  const store = { setItem: (_, s) => { json = s }, getItem: () => json }
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
  const s = newSession({ mode: 'squid', seats: 3 })
  const expected = []
  for (let i = 0; i < 4; i++) {
    while (s.game.actor !== null) act(s.game, { type: 'fold' })
    step(s)
    expected.unshift(visible(s.game))
    startNext(s)
  }
  for (const h of s.past) {
    for (const key of ['ante', 'sb', 'bb', 'orbitLimit', 'startingSquid']) delete h[key]
    for (const p of h.players) delete p.startingStack
  }
  assert.ok(save(s))
  const restored = load()
  restored.past.forEach((h, i) => {
    for (const p of h.players.slice(1)) block(p, 'cards')
    assert.deepEqual(replayAt(h, replayEnd(h)), expected[i])
  })
})

test('异常步骤、行动者、下注、公共牌或结算记录均被拒绝', () => {
  const { hand } = sample()
  for (const i of [-1, 0.5, NaN, '0', 21]) assert.throws(() => replayAt(hand, i), RangeError)
  const broken = change => {
    const h = structuredClone(hand)
    change(h)
    assert.throws(() => replayAt(h, replayEnd(h)))
  }
  broken(h => { h.history[6].player = 0 })
  broken(h => { h.history[2].amount++ })
  broken(h => { h.history[8].cards[1] = h.players[0].cards[0] })
  broken(h => { h.players[2].cards = [] })
  broken(h => { h.result.payouts[0]++ })
})

test('随机人数、出局空座、盲注与鱿鱼牌局，逐步比对原引擎状态', () => {
  const rng = seeded(358)
  const int = n => Math.floor(rng() * n)
  for (let run = 0; run < 150; run++) {
    const n = 2 + int(7)
    const names = Array.from({ length: n }, (_, i) => String(i))
    const stacks = names.map((_, i) => i < n - 2 && int(5) === 0 ? 0 : 1 + int(200))
    const smallBlind = 1 + int(16)
    const game = createGame({ names, stacks, smallBlind, ante: int(smallBlind * 2 + 1), dealer: int(n) }, rng)
    Object.assign(game, { mode: run % 2 ? 'classic' : 'squid', orbit: 1, orbitLimit: 10 })
    if (game.mode === 'squid') initSquid(game)
    const frames = []
    while (!game.result) {
      frames.push(visible(game))
      const legal = legalActions(game)
      if (!legal) advance(game)
      else if (legal.canFold && rng() < 0.25) act(game, { type: 'fold' })
      else if (legal.canRaise && rng() < 0.35) {
        const to = rng() < 0.5 ? legal.maxRaiseTo : legal.minRaiseTo
        act(game, { type: 'raise', to })
      } else act(game, { type: legal.canCall ? 'call' : 'check' })
    }
    awardSquid(game)
    const h = snapshot(game)
    const marks = []
    for (const frame of frames) {
      const index = frame.history.length
      if (frame.actor === 0) marks.push(index)
      assert.deepEqual(replayAt(h, index), frame)
    }
    assert.deepEqual(heroDecisions(h), marks)
    assert.deepEqual(replayAt(h, replayEnd(h)), visible(game))
  }
})
