import test from 'node:test'
import assert from 'node:assert/strict'
import { act, advance, createGame, legalActions, validDeck } from '../src/engine.js'
import { initSquid, awardSquid } from '../src/squid.js'
import { snapshot } from '../src/session.js'
import { heroDecisions, replayAt, replayEnd } from '../src/replay.js'

function seeded(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
}

function table(options, rng = seeded(2)) {
  const g = createGame({ names: ['你', '甲', '乙'], ...options }, rng)
  Object.assign(g, { orbit: 1, orbitLimit: 10 })
  if (g.mode === 'squid') initSquid(g)
  return g
}

const hand = g => JSON.parse(JSON.stringify(snapshot(g)))
const passive = g => act(g, { type: legalActions(g).canCheck ? 'check' : 'call' })
function visible(g) {
  const { deck, burns, ...state } = structuredClone(g)
  for (const p of state.players) {
    if (p.id && (p.folded || p.out || !state.result?.showdown)) p.cards = []
  }
  return state
}

test('抓盲行动不算英雄决策，前两次强制支付后仍不能提前知道实际抓盲座位', () => {
  const g = table({ straddle: true, mode: 'short' })
  while (g.actor !== null) passive(g)
  const h = hand(g)
  assert.deepEqual(heroDecisions(h), [5])
  assert.equal(replayAt(h, 2).straddler, null)
  assert.equal(replayAt(h, 3).straddler, 0)
  assert.equal(replayAt(h, 3).actor, 1)
  assert.equal(legalActions(replayAt(h, 3)).minRaiseTo, 80)
  assert.equal(legalActions(replayAt(h, 5)).canCheck, true)
  assert.deepEqual(replayAt(h, replayEnd(h)), visible(g))
  h.players[0].cards[0] = '3h'
  assert.throws(() => replayAt(h, 0), /牌面/)
})

test('炸弹前注和底注依序进入底池，翻牌前没有决策，发牌后才能行动', () => {
  const g = table({ mode: 'bomb', bombBB: 3, ante: 5, straddle: true })
  const h = hand(g)
  assert.deepEqual(heroDecisions(h), [])
  assert.equal(replayEnd(h), 7)
  for (let i = 0; i <= 6; i++) {
    const s = replayAt(h, i)
    assert.equal(s.actor, null)
    assert.equal(s.currentBet, 0)
    assert.deepEqual(s.board, [])
    assert.equal(s.pot, Math.min(i, 3) * 5 + Math.max(0, i - 3) * 60)
  }
  assert.deepEqual(replayAt(h, 7), visible(g))
  assert.equal(g.actor, 1)
})

test('双面同步出现，封闭后两次发牌只复制已知前缀，不能读取最终的公共牌或分面点', () => {
  for (const mode of ['short', 'double', 'bomb', 'classic']) {
    const g = table({ mode, runTwice: true, straddle: true })
    while (g.street !== 'turn') {
      if (g.actor === null) advance(g)
      else passive(g)
    }
    const index = g.history.length
    const before = visible(g)
    act(g, { type: 'raise', to: legalActions(g).maxRaiseTo })
    while (g.actor !== null) passive(g)
    const closed = visible(g)
    advance(g)
    const river = visible(g)
    advance(g)
    const h = hand(g)
    assert.equal(g.sharedCount, mode === 'double' ? 0 : 4)
    assert.deepEqual(replayAt(h, replayEnd(h)), visible(g))
    const hide = (obj, key) => Object.defineProperty(obj, key, { get() { throw Error('偷看 ' + key) } })
    for (const key of ['board', 'board2', 'result', 'sharedCount', 'straddler', 'pot']) hide(h, key)
    for (const p of h.players.slice(1)) hide(p, 'cards')
    assert.deepEqual(replayAt(h, river.history.length), river)
    for (let i = closed.history.length; i < h.history.length; i++) hide(h.history, i)
    assert.deepEqual(replayAt(h, closed.history.length), closed)
    for (let i = index; i < closed.history.length; i++) hide(h.history, i)
    assert.deepEqual(replayAt(h, index), before)
  }
})

test('拒绝遗漏、额外或重复的第二面新牌', () => {
  for (const mode of ['double', 'classic']) {
    const g = table({ mode })
    while (g.actor !== null) passive(g)
    advance(g)
    const h = hand(g)
    const deal = h.history.at(-1)
    if (mode === 'double') {
      deal.cards2[0] = deal.cards[0]
      assert.throws(() => replayAt(h, replayEnd(h)), /牌面/)
      delete deal.cards2
    } else deal.cards2 = ['6h', '8s', 'Ts']
    assert.throws(() => replayAt(h, replayEnd(h)), /牌面数/)
  }
})

test('在 480 手跨玩法随机牌局中逐步核对重放、空座、合法动作、鱿鱼奖励与总筹码', () => {
  const rng = seeded(155)
  const int = n => Math.floor(rng() * n)
  const modes = ['short', 'bomb', 'double', 'classic', 'squid', 'knockout']
  for (let round = 0; round < 480; round++) {
    const n = 2 + int(8)
    const stacks = Array.from({ length: n }, (_, i) => i >= 2 && int(6) === 0 ? 0 : int(300) + 1)
    const smallBlind = 1 + int(16)
    const g = table({
      mode: modes[round % modes.length], names: stacks.map((_, i) => String(i)), stacks,
      ante: int(2 * smallBlind + 1), smallBlind, dealer: int(n),
      runTwice: rng() < 0.75, straddle: rng() < 0.5, bombBB: 1 + int(6),
    }, rng)
    const frames = []
    while (!g.result) {
      assert.ok(validDeck(g))
      frames.push(visible(g))
      const l = legalActions(g)
      if (!l) advance(g)
      else if (l.canFold && rng() < 0.25) act(g, { type: 'fold' })
      else if (l.canRaise && rng() < 0.4) act(g, {
        type: 'raise', to: rng() < 0.5 ? l.maxRaiseTo : l.minRaiseTo,
      })
      else passive(g)
    }
    awardSquid(g)
    const h = hand(g)
    const marks = []
    for (const reference of frames) {
      const index = reference.history.length
      if (reference.actor === 0) marks.push(index)
      const state = replayAt(h, index)
      assert.deepEqual(state, reference)
      assert.deepEqual(legalActions(state), legalActions(reference))
    }
    assert.deepEqual(heroDecisions(h), marks)
    assert.deepEqual(replayAt(h, replayEnd(h)), visible(g))
    const r = g.result
    assert.equal(r.winners.length, new Set(r.winners).size)
    assert.equal(r.payouts.reduce((a, b) => a + b, 0), g.pot)
    for (const p of r.pots) {
      if (g.board2 && r.showdown) {
        assert.equal(p.boards[0].amount + p.boards[1].amount, p.amount)
        assert.ok(p.boards.every(b => b.winners.every(id => p.eligible.includes(id))))
      }
    }
    assert.equal(g.players.reduce((sum, p) => sum + p.stack, 0), stacks.reduce((a, b) => a + b, 0))
    assert.ok(validDeck(g))
  }
})
