import test from 'node:test'
import assert from 'node:assert/strict'
import { createGame, act, advance } from '../src/engine.js'
import { makeReads, opponentRead, finalHand, nextStreetValue } from '../src/adaptive.js'
import { actionStrategy, rangeFor, chooseAction } from '../src/bots.js'
import { initSquid } from '../src/squid.js'

function seeded(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
}
const profile = folds => ({ hands: 300, vpip: 180, pfr: 102, foldOpp: 100, folds })
const inspect = (g, level = 'hard') => actionStrategy(g, g.actor, level, seeded(33))
const frequency = (policy, type) => policy.actions
  .filter(a => a.action.type === type).reduce((n, a) => n + a.probability, 0)

function flop() {
  const g = createGame({ names: ['甲', '乙'] }, seeded(88))
  act(g, { type: 'raise', to: 60 })
  act(g, { type: 'call' })
  advance(g)
  return g
}

test('公开统计为独立快照，拒绝小样本和非法计数，按真实机会数分别收缩', () => {
  const old = { ...profile(80), net: 99, won: 3, cards: ['As', 'Kh'] }
  const [read] = makeReads([old])
  old.folds = 0
  assert.equal(read.folds, 80)
  assert.ok(!('cards' in read || 'net' in read || 'won' in read))
  assert.deepEqual(JSON.parse(JSON.stringify(read)), read)
  const neutral = opponentRead(null, 6)
  assert.deepEqual(opponentRead({ hands: 9, vpip: 9 }, 6), neutral)
  assert.deepEqual(opponentRead(read, 6, 'easy'), neutral)
  const base = { hands: 300, threeBet: 2, threeBetOpp: 4 }
  assert.equal(opponentRead(base, 6).reraise, 0)
  const small = opponentRead({ ...base, threeBet: 5, threeBetOpp: 20 }, 6)
  const large = opponentRead({ ...base, threeBet: 50, threeBetOpp: 200 }, 6)
  assert.ok(large.reraise > small.reraise && small.reraise > 0)
  assert.equal(opponentRead({ hands: 300, pfr: 999 }, 6).open, 0)
  assert.ok(opponentRead({ hands: 300, sawFlop: 80, showdown: 70 }, 6).fold < 0)
  assert.ok(opponentRead({ hands: 300, cbet: 60, cbetOpp: 70 }, 6).aggression > 0)
})

test('同底牌与公共牌，面对高弃牌对手更常施压，手数不足和休闲难度均不适应', () => {
  const g = flop()
  g.board = ['As', 'Kc', '2d']
  g.players[1].cards = ['Td', '9h']
  const baseline = inspect(g)
  const easy = inspect(g, 'easy')
  g.reads = [{ hands: 3, folds: 9, foldOpp: 9 }]
  assert.deepEqual(inspect(g), baseline)
  g.reads = [profile(5)]
  const station = inspect(g)
  g.reads = [profile(95)]
  const timid = inspect(g)
  assert.equal(timid.readHands, 300)
  assert.equal(station.equity, timid.equity)
  assert.ok(frequency(timid, 'raise') > frequency(station, 'raise') + 0.1)
  assert.deepEqual(inspect(g, 'easy'), easy)
})

test('只使用对手统计，预设范围不读取任何底牌，开池宽度对弃牌倾向有反应', () => {
  const g = createGame({ dealer: 3 }, seeded(24))
  const hide = (obj, key) => Object.defineProperty(obj, key, { get() { assert.fail(key) } })
  const low = makeReads(g.players.map(() => profile(5)))
  const high = makeReads(g.players.map(() => profile(95)))
  hide(low, g.actor)
  hide(high, g.actor)
  hide(g, 'deck')
  hide(g, 'burns')
  for (const p of g.players) hide(p, 'cards')
  g.reads = low
  const station = rangeFor(g, g.actor)
  g.reads = high
  const timid = rangeFor(g, g.actor)
  assert.equal(station.cells.length, 169)
  assert.ok(timid.mix.raise > station.mix.raise)
  assert.equal(rangeFor(g, 3), null)
})

test('按下一张公共牌分组估算转牌和河牌响应，多种下注金额合法且与牌堆无关', () => {
  const g = flop()
  const policy = inspect(g)
  assert.equal(policy.nextStreet, 'turn')
  assert.ok(policy.futureCards >= 40 && policy.futureCards <= 47)
  assert.deepEqual(policy.actions.filter(a => a.action.type === 'raise').map(a => a.action.to), [40, 60, 90, 120])
  for (const a of policy.actions) act(structuredClone(g), a.action)
  const guarded = structuredClone(g)
  for (const [obj, key] of [[guarded, 'deck'], [guarded, 'burns'], [guarded.players[0], 'cards']]) {
    Object.defineProperty(obj, key, { get() { assert.fail(key) } })
  }
  assert.deepEqual(inspect(guarded), policy)
  assert.equal(inspect(g, 'easy').nextStreet, null)
  act(g, { type: 'check' })
  act(g, { type: 'check' })
  advance(g)
  const turn = inspect(g)
  assert.equal(turn.nextStreet, 'river')
  assert.ok(turn.futureCards >= 40 && turn.futureCards <= 46)
  act(g, { type: 'raise', to: g.players[g.actor].stack })
  assert.equal(inspect(g).nextStreet, null)
})

test('后续街会按明牌分支调整跟注和下注，均值相同的不同牌面仍有不同策略价值', () => {
  const ctx = { opponents: [{}], behind: 0, aggression: 0, fold: 0, level: 'hard' }
  const steady = [{ probability: 1, equity: 0.5 }]
  const volatile = [{ probability: 0.5, equity: 0.05 }, { probability: 0.5, equity: 0.95 }]
  const flat = nextStreetValue(ctx, steady, 100, 250)
  const split = nextStreetValue(ctx, volatile, 100, 250)
  assert.ok(split > flat)
  assert.equal(nextStreetValue(ctx, volatile, 100, 0), 0)
  assert.equal(nextStreetValue(ctx, [], 100, 250), 0)
})

test('末手仅有一只鱿鱼时仍计赏金，多于一只时不会结算，仅末手不计', () => {
  const g = createGame({ names: ['甲', '乙', '丙'] }, seeded(123))
  Object.assign(g, { mode: 'squid', orbit: 5, orbitLimit: 5, pendingDealers: [1] })
  initSquid(g, 2)
  assert.equal(finalHand(g), false)
  assert.ok(inspect(g).bonus > 0)
  g.pendingDealers = []
  assert.equal(finalHand(g), true)
  assert.equal(inspect(g).bonus, 0)
  g.squid.remaining--
  g.squid.counts[1]++
  assert.ok(inspect(g).bonus > 0)
  delete g.pendingDealers
  assert.equal(finalHand(g), false)
})

test('最后一手弃牌能锁定第一名时保护排名，筹码 EV 保持原值；淘汰赛仍按筹码决策', () => {
  const g = createGame({ names: ['甲', '乙'], dealer: 1, stacks: [1800, 1200] }, seeded(7))
  act(g, { type: 'raise', to: 1200 })
  g.players[0].cards = ['As', 'Ad']
  Object.assign(g, { mode: 'classic', orbit: 2, orbitLimit: 3, pendingDealers: [] })
  const earlier = inspect(g)
  assert.equal(frequency(earlier, 'call'), 1)
  g.orbit++
  const final = inspect(g)
  assert.equal(final.rankAware, true)
  assert.equal(final.finalHand, true)
  assert.equal(frequency(final, 'fold'), 1)
  assert.deepEqual(final.actions.map(a => a.ev), earlier.actions.map(a => a.ev))
  assert.deepEqual(final.actions.map(a => a.baseProbability), earlier.actions.map(a => a.probability))
  assert.equal(chooseAction(g, 0, 'hard', seeded(33)).type, 'fold')
  g.mode = 'knockout'
  assert.deepEqual(inspect(g), earlier)
})

test('短筹码单挑采用推弃频率，面对超出短筹码范围的全下回到抽样摊牌', () => {
  for (const stack of [200, 2000]) {
    const g = createGame({ names: ['甲', '乙'], startingStack: stack }, seeded(7))
    const first = inspect(g)
    assert.equal(first.model, stack === 200 ? 'push-fold' : 'preflop')
    act(g, { type: 'raise', to: stack })
    const response = inspect(g)
    assert.equal(response.model, stack === 200 ? 'push-fold' : 'showdown')
    assert.ok(response.actions.every(a => Number.isFinite(a.ev)))
    assert.equal(response.terminal, true)
    assert.equal(response.nextStreet, null)
  }
})
