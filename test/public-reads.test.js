import test from 'node:test'
import assert from 'node:assert/strict'
import { act, advance, createGame } from '../src/engine.js'
import { finalHand } from '../src/adaptive.js'
import { newSession, snapshot, startNext, step } from '../src/session.js'
import { heroDecisions, replayAt } from '../src/replay.js'
import { gradeAction, reviewHand, reviewSummary, coachStrategy } from '../src/review.js'

const headsUp = (stacks, dealer = 0) =>
  createGame({ names: ['你', '对手'], stacks, dealer }, () => 0.37)

test('整局按手前冻结公开 HUD，计入上一手的弃牌机会，后来的统计不影响旧决策', () => {
  const s = newSession({ seats: 2, orbitLimit: 15 })
  for (let i = 0; i < 12; i++) {
    const g = s.game
    assert.equal(g.reads[1].hands, i)
    assert.equal(g.reads[1].folds, i)
    assert.equal(g.reads[1].foldOpp, i)
    assert.equal(g.reads[0].foldOpp, 0)
    act(g, { type: 'call' })
    act(g, { type: 'check' })
    step(s)
    if (g.actor === 1) act(g, { type: 'check' })
    assert.equal(g.actor, 0)
    const live = coachStrategy(g)
    act(g, { type: 'raise', to: g.bigBlind })
    act(g, { type: 'fold' })
    step(s)
    assert.equal(s.book.career.totals[1].folds, i + 1)
    assert.equal(g.reads[1].folds, i)
    assert.equal(startNext(s), true)
    const hand = s.past[0]
    assert.equal(hand.reads[1].folds, i)
    assert.ok(!('cards' in hand.reads[1]) && !('net' in hand.reads[1]))
    const index = heroDecisions(hand).at(-1)
    const replay = replayAt(hand, index)
    assert.deepEqual(coachStrategy(replay), live)
    assert.equal(live.readHands, i < 10 ? 0 : i)
    replay.reads[1].folds = 700
    assert.equal(hand.reads[1].folds, i)
  }
  const old = s.past.at(-1)
  const before = reviewHand(old)
  s.book.career.totals[1].folds = 900
  s.game.reads[1].hands = 900
  assert.equal(old.reads[1].folds, 0)
  assert.deepEqual(reviewHand(JSON.parse(JSON.stringify(old))), before)
})

test('只使用手前待坐庄列表，尚未轮庄者本手出局不会把先前决策当作最后一手', () => {
  const g = headsUp([1000, 300])
  Object.assign(g, { mode: 'classic', orbit: 1, orbitLimit: 1, pendingDealers: [1], startingPendingDealers: [1] })
  g.players[0].cards = ['Js', 'Ts']
  g.players[1].cards = ['7d', '2d']
  g.deck = ['9c', '3d', '4c', '5h', 'Qs', 'Ks', 'As', '2h']
  act(g, { type: 'raise', to: 300 })
  act(g, { type: 'call' })
  while (!g.result) advance(g)
  assert.deepEqual(g.result.busted, [1])
  g.pendingDealers = []
  const hand = snapshot(g)
  const index = heroDecisions(hand)[0]
  assert.deepEqual(replayAt(hand, index).pendingDealers, [1])
  assert.equal(finalHand(replayAt(hand, index)), false)
  delete hand.startingPendingDealers
  delete hand.reads
  assert.equal(finalHand(replayAt(hand, index)), false)
  assert.equal(reviewHand(hand)[0].rankAware, false)
})

test('最后一手保冠弃牌按名次优先评分，仍展示原筹码 EV，不把放弃的正 EV 计入失分', () => {
  const g = headsUp([1800, 1200], 1)
  Object.assign(g, { mode: 'classic', orbit: 3, orbitLimit: 3, pendingDealers: [], startingPendingDealers: [] })
  g.players[0].cards = ['As', 'Ad']
  act(g, { type: 'raise', to: 1200 })
  const live = coachStrategy(g)
  act(g, { type: 'fold' })
  advance(g)
  const [d] = reviewHand(snapshot(g))
  assert.ok(d.rankAware && d.protectLead)
  assert.equal(d.best.type, 'fold')
  assert.equal(d.score, 100)
  assert.equal(d.grade, '最佳')
  assert.equal(d.lossBB, null)
  assert.ok(d.chipLossBB > 0)
  assert.match(d.reason, /锁定第一名/)
  assert.deepEqual(d.actions.map(a => a.ev), live.actions.map(a => a.ev))
  assert.equal(d.actions.find(a => a.action.type === 'call').baseProbability, 1)
  const alternate = gradeAction(d, { type: 'call' })
  assert.ok(alternate.score < d.score)
  assert.equal(alternate.chipLossBB, 0)
  const report = reviewSummary([d])
  assert.equal(report.rankCount, 1)
  assert.equal(report.evCount, 0)
  assert.equal(report.lossBB, null)
  assert.deepEqual(report.mistakes, [])
})

test('短筹码首推与跟推复盘使用推弃模型，合法平跟未覆盖，首推不显示虚假权益', () => {
  for (const dealer of [0, 1]) {
    const g = headsUp([200, 200], dealer)
    act(g, { type: 'raise', to: 200 })
    act(g, { type: 'fold' })
    advance(g)
    const [d] = reviewHand(snapshot(g))
    assert.equal(d.model, 'push-fold')
    assert.equal(d.depth, 10)
    assert.match(d.reason, /推弃模型/)
    assert.ok(Number.isFinite(d.lossBB))
    assert.ok(d.actions.every(a => a.points === null && Number.isFinite(a.ev)))
    if (dealer === 0) {
      assert.equal(d.equity, null)
      assert.doesNotMatch(d.reason, /权益/)
      const other = gradeAction(d, { type: 'call' })
      assert.equal(other.grade, '未覆盖')
      assert.equal(other.lossBB, null)
      assert.equal(other.score, null)
    } else {
      assert.ok(d.equity > 0)
      assert.match(d.reason, /跟注门槛/)
    }
  }
})
