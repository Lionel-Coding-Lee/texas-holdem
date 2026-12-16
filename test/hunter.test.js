import test from 'node:test'
import assert from 'node:assert/strict'
import { createGame, advance, act, legalActions, nextHand } from '../src/engine.js'
import { DECK } from '../src/evaluator.js'
import { initHunter, awardHunter, HUNTER_BOUNTY } from '../src/hunter.js'
import { snapshot } from '../src/session.js'
import { replayAt, replayEnd } from '../src/replay.js'

function rig(order) {
  const deck = DECK.slice()
  const cards = order.split(' ')
  return () => {
    const i = cards.length ? deck.indexOf(cards.shift()) : deck.length - 1
    assert.notEqual(i, -1)
    const draw = (i + 0.5) / deck.length
    deck[i] = deck.at(-1)
    deck.pop()
    return draw
  }
}
function shove(g) {
  while (!g.result) {
    if (g.actor === null) advance(g)
    else {
      const l = legalActions(g)
      if (l.canRaise) act(g, { type: 'raise', to: l.maxRaiseTo })
      else act(g, { type: l.canCheck ? 'check' : 'call' })
    }
  }
}
function prizeGame({ n = 4, dealer = 0, busted = [0], pots }) {
  const game = { players: Array.from({ length: n }, (_, id) => ({ id })), dealer, result: { busted, pots } }
  initHunter(game)
  awardHunter(game)
  return game
}

test('非猎人局、未结算或已发赏时不处理，未淘汰玩家时积分不变', () => {
  const g = createGame({ mode: 'hunter', names: ['你', '甲'] })
  awardHunter(g)
  assert.equal(g.hunter, undefined)
  initHunter(g)
  assert.equal(HUNTER_BOUNTY, 100)
  awardHunter(g)
  assert.deepEqual(g.hunter.points, [0, 0])
  act(g, { type: 'fold' })
  advance(g)
  awardHunter(g)
  assert.deepEqual(g.result.hunter, { delta: [0, 0], awards: [] })
  assert.deepEqual(g.hunter.points, [0, 0])
  assert.throws(() => initHunter(g, [0]))
  assert.throws(() => initHunter(g, [0, -5]))
})

test('不同出局者的最后一枚筹码投入不同边池，按各自边池实际赢家发赏，不动筹码', () => {
  const g = createGame({
    mode: 'hunter', names: ['你', '甲', '乙', '丙'], stacks: [10, 21, 31, 50], smallBlind: 1,
  }, rig('Js Qs Ks As Jh Qh Kh Ah 3s 2d 4h 6c 5s 8s 7s Tc'))
  initHunter(g)
  shove(g)
  const before = structuredClone(g)
  assert.deepEqual(g.result.pots.map(p => p.winners), [[0], [3], [3]])
  assert.deepEqual(g.result.refunds, [0, 0, 0, 19])
  awardHunter(g)
  const hunter = {
    delta: [0, 0, 0, 200],
    awards: [
      { busted: 1, pot: 1, shares: [{ id: 3, points: 100 }] },
      { busted: 2, pot: 2, shares: [{ id: 3, points: 100 }] },
    ],
  }
  before.result.hunter = hunter
  before.hunter.points = hunter.delta.slice()
  assert.deepEqual(g, before)
  awardHunter(g)
  assert.deepEqual(g, before)
  nextHand(g)
  assert.deepEqual(g.hunter.points, hunter.delta)
  assert.equal(g.result, null)
  act(g, { type: 'fold' })
  advance(g)
  awardHunter(g)
  assert.deepEqual(g.result.hunter.delta, [0, 0, 0, 0])
  assert.deepEqual(g.hunter.points, [0, 0, 0, 200])
})

test('三名赢家平分一份，余分归庄家左手首位实际赢家', () => {
  const g = prizeGame({
    dealer: 1, pots: [{ eligible: [0, 1, 2, 3], amount: 40, winners: [1, 2, 3] }],
  })
  assert.deepEqual(g.hunter.points, [0, 33, 34, 33])
  assert.deepEqual(g.result.hunter.awards[0].shares, [
    { id: 2, points: 34 }, { id: 3, points: 33 }, { id: 1, points: 33 },
  ])
})

test('双面每面 50 分，各面独立平分余分，同一赢家跨面合并', () => {
  const g = prizeGame({ pots: [{
    eligible: [0, 1, 2, 3], amount: 41, winners: [1, 2, 3],
    boards: [{ amount: 21, winners: [1] }, { amount: 20, winners: [3, 2, 1] }],
  }] })
  assert.deepEqual(g.hunter.points, [0, 67, 17, 16])
  assert.deepEqual(g.result.hunter.awards[0].shares, [
    { id: 1, points: 67 }, { id: 2, points: 17 }, { id: 3, points: 16 },
  ])
})

test('某面同牌但未收筹码者，只能分其实际获奖的另一面', () => {
  const g = prizeGame({ pots: [{
    eligible: [0, 1, 2, 3], amount: 4, winners: [1, 2, 3],
    boards: [{ amount: 2, winners: [1, 2, 3] }, { amount: 2, winners: [3] }],
  }] })
  assert.deepEqual(g.hunter.points, [0, 25, 25, 50])
})

test('两面平分时因余筹规则出局的座位不会拿到自己的悬赏，回放积分独立', () => {
  const g = createGame({
    mode: 'hunter', runTwice: true, names: ['你', '甲'], smallBlind: 1, stacks: [1, 1],
  }, rig('2c 3c 4c 5c 2d As Ks Qs 3d Ah Kh Qh 4d Js 5d Jh 6d Ts 7d Th'))
  const before = [25, 75]
  initHunter(g, before)
  shove(g)
  awardHunter(g)
  assert.deepEqual(g.result.busted, [0])
  assert.deepEqual(g.result.pots[0].winners, [1, 0])
  assert.deepEqual(g.result.hunter.delta, [0, 100])
  assert.deepEqual(g.hunter.points, [25, 175])
  const h = snapshot(g)
  assert.deepEqual(h.startingHunter.points, before)
  const state = replayAt(h, replayEnd(h))
  awardHunter(state)
  assert.deepEqual(state.result.hunter, g.result.hunter)
  assert.deepEqual(state.hunter, g.hunter)
  state.hunter.points[0] += 15
  assert.deepEqual(before, [25, 75])
  assert.deepEqual(g.hunter.points, [25, 175])
})

test('300 局随机多人全下，检查积分总量、出局对应底池、实际收筹码者和筹码守恒', () => {
  let seed = 11073
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  const int = n => Math.floor(n * rng())
  for (let i = 0; i < 300; i++) {
    const n = 2 + int(7)
    const stacks = Array.from({ length: n }, () => 1 + int(100))
    const g = createGame({
      mode: 'hunter', names: stacks.map((_, id) => String(id)), stacks,
      runTwice: i % 2 === 1, straddle: rng() < 0.5, dealer: int(n), ante: int(20),
    }, rng)
    initHunter(g)
    shove(g)
    const chips = g.players.map(p => p.stack)
    awardHunter(g)
    const { hunter, pots, busted, payouts, refunds } = g.result
    assert.equal(hunter.delta.reduce((a, b) => a + b), 100 * busted.length)
    assert.equal(hunter.awards.length, busted.length)
    assert.deepEqual(g.players.map(p => p.stack), chips)
    for (const award of hunter.awards) {
      assert.equal(award.pot, pots.findLastIndex(p => p.eligible.includes(award.busted)))
      assert.equal(award.shares.reduce((a, b) => a + b.points, 0), 100)
      assert.equal(award.shares.length, new Set(award.shares.map(s => s.id)).size)
      for (const { id, points } of award.shares) {
        assert.ok(points > 0 && Number.isInteger(points))
        assert.ok(pots[award.pot].winners.includes(id))
        assert.ok(!busted.includes(id) && payouts[id] > refunds[id])
      }
    }
  }
})
