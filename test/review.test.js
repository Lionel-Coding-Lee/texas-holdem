import test from 'node:test'
import assert from 'node:assert/strict'
import { act, advance, createGame, legalActions } from '../src/engine.js'
import { DECK } from '../src/evaluator.js'
import { initSquid, awardSquid } from '../src/squid.js'
import { snapshot } from '../src/session.js'
import { coachStrategy, gradeAction, reviewDecision, reviewHand, reviewSummary } from '../src/review.js'

// Stack the test deck without changing the engine. The known runout is never
// included in a coach decision before it appears in the public history.
function table({ stacks = [2000, 2000], dealer = 0, ante = 0, squid = false,
  hero = ['Js', 'Ts'], board = ['As', 'Ks', 'Qs', '7d', '2c'] } = {}) {
  const names = stacks.map((_, i) => String(i))
  const g = createGame({ names, stacks, dealer, ante }, () => 0.25)
  const spare = DECK.filter(c => !hero.includes(c) && !board.includes(c))
  g.players[0].cards = hero
  for (const p of g.players.slice(1)) p.cards = [spare.pop(), spare.pop()]
  g.deck = spare.concat([board[4], spare.pop(), board[3], spare.pop(), board[2], board[1], board[0], spare.pop()])
  g.mode = squid ? 'squid' : 'classic'
  if (squid) initSquid(g)
  return g
}

function finish(g, moves, beforeAction) {
  let i = 0
  while (!g.result) {
    if (g.actor === null) advance(g)
    else {
      const move = moves[i++] ?? (legalActions(g).canCheck ? 'check' : 'call')
      if (g.actor === 0) beforeAction?.(g)
      act(g, typeof move === 'number' ? { type: 'raise', to: move } : { type: move })
    }
  }
  assert.ok(i >= moves.length)
  awardSquid(g)
  return snapshot(g)
}

test('只复盘自主行动，逐街对照实战策略，含前注、鱿鱼及自定义下注', () => {
  const g = table({ stacks: [600, 600, 600], ante: 3, squid: true })
  const seen = []
  const hand = finish(g, ['call', 'call', 'check', 'check', 'check', 23, 'call', 'fold',
    'check', 'check', 'check', 'check'], live => {
    seen.push({ strategy: coachStrategy(live), board: live.board.slice(), index: live.history.length })
  })
  const saved = structuredClone(hand)
  const rows = reviewHand(hand)
  assert.deepEqual(rows.map(r => r.street), ['preflop', 'flop', 'turn', 'river'])
  assert.deepEqual(rows.map(r => r.actual.type), ['call', 'raise', 'check', 'check'])
  assert.equal(rows[1].actual.to, 23)
  assert.equal(rows[1].grade, '未覆盖')
  assert.equal(rows[1].lossBB, null)
  assert.ok(rows[0].bonus > 0)
  for (const [i, d] of rows.entries()) {
    const { strategy, board, index } = seen[i]
    assert.equal(d.index, index)
    assert.deepEqual(d.board, board)
    assert.deepEqual(d.cards, hand.players[0].cards)
    assert.equal(d.model, strategy.model)
    assert.equal(d.equity, strategy.equity)
    assert.equal(d.bonus, strategy.bonus)
    assert.deepEqual(d.actions.map(a => ({ action: a.action, probability: a.probability, ev: a.ev ?? a.points })),
      strategy.actions)
    assert.ok(Math.abs(d.actions.reduce((n, a) => n + a.probability, 0) - 1) < 1e-10)
    assert.equal(typeof d.reason, 'string')
    assert.ok(d.reason.length > 0)
  }
  assert.deepEqual(hand, saved)
  assert.deepEqual(reviewHand(JSON.parse(JSON.stringify(hand))), rows)
  assert.throws(() => reviewDecision(hand, 0), RangeError)
  assert.throws(() => reviewDecision(hand, rows[0].index + 1), RangeError)
})

test('单点复盘无法读取后续行动、最终牌面、对手底牌和结算结果，原选择不影响建议', () => {
  const hand = finish(table({ squid: true, stacks: [400, 400, 400] }), ['call', 'call', 'check'])
  const index = hand.history.findIndex(a => a.street === 'flop' && a.player === 0)
  const reference = reviewDecision(hand, index)
  const hide = (obj, key) => Object.defineProperty(obj, key, { get() { assert.fail('读取了 ' + key) } })
  for (const key of ['result', 'board', 'pot']) hide(hand, key)
  for (const p of hand.players) {
    if (p.id !== 0) hide(p, 'cards')
    for (const key of ['folded', 'committed', 'out']) hide(p, key)
  }
  for (let i = index + 1; i < hand.history.length; i++) hide(hand.history, i)
  assert.deepEqual(reviewDecision(hand, index), reference)
  hand.history[index] = { type: 'bet', to: 73, player: 0 }
  const other = reviewDecision(hand, index)
  assert.deepEqual(other.actions, reference.actions)
  assert.deepEqual(other.best, reference.best)
  assert.equal(other.equity, reference.equity)
  assert.notDeepEqual(other.actual, reference.actual)
})

test('普通翻前用经验分，翻前面对全下关闭行动时用抽样 EV', () => {
  const hero = ['Ac', 'Ah']
  const [chart] = reviewHand(finish(table({ hero, board: ['2d','5s','6h','7s','Jd'] }), ['fold']))
  assert.equal(chart.model, 'preflop')
  assert.ok(chart.actions.every(a => a.ev === null && Number.isFinite(a.points)))
  assert.equal(chart.lossBB, null)
  assert.ok(chart.pointsGap > 0)
  assert.ok(chart.score < 95)
  const [shove] = reviewHand(finish(table({ dealer: 1, hero, board: ['2d','5s','6h','7s','Jd'] }), [2000, 'fold']))
  assert.equal(shove.street, 'preflop')
  assert.equal(shove.model, 'showdown')
  assert.equal(shove.equityModel, 'sampled')
  assert.ok(shove.actions.every(a => a.points === null && Number.isFinite(a.ev)))
  assert.equal(shove.pointsGap, null)
  assert.ok(shove.lossBB > 0)
  assert.equal(shove.best.type, 'call')
})

test('短码面对超额全下只计算可争夺底池，差值以大盲计，重试不会修改原记录', () => {
  const hand = finish(table({ stacks: [500, 2000] }),
    ['call', 'check', 'check', 'check', 'check', 'check', 1980, 'fold'])
  const d = reviewHand(hand).at(-1)
  assert.equal(d.model, 'showdown')
  assert.equal(d.equityModel, 'enumerated')
  assert.equal(d.terminal, true)
  assert.equal(d.contestable, 1000)
  assert.equal(d.callAmount, 480)
  assert.equal(d.odds, 0.48)
  // A royal flush wins all 1,000 eligible chips. The decision costs 480.
  assert.ok(Math.abs(d.lossBB - 26) < 1e-8)
  assert.equal(d.score, 48)
  assert.equal(d.grade, '明显偏差')
  assert.equal(d.actualProbability, 0)
  const saved = structuredClone(d)
  const retry = gradeAction(d, { type: 'call' })
  assert.equal(retry.score, 100)
  assert.equal(retry.grade, '最佳')
  assert.equal(retry.lossBB, 0)
  assert.equal(retry.actualProbability, 1)
  assert.deepEqual(d, saved)
  assert.throws(() => gradeAction(d, { type: 'check' }), RangeError)
  assert.throws(() => gradeAction(d, { type: 'raise', to: 5000 }), RangeError)
})

test('即使只差一个筹码也不套用近邻金额的估值或频率，未覆盖不影响汇总', () => {
  const [d] = reviewHand(finish(table(), [51, 'fold']))
  assert.ok(d.actions.some(a => a.action.to === 50))
  assert.deepEqual(d.actual, { type: 'raise', to: 51 })
  assert.equal(d.grade, '未覆盖')
  for (const key of ['lossBB', 'pointsGap', 'actualProbability', 'score']) assert.equal(d[key], null)
  assert.equal(gradeAction(d, d.best).score, 100)
  assert.throws(() => gradeAction(d, { type: 'raise', to: 39 }), RangeError)
  assert.throws(() => gradeAction(d, { type: 'raise', to: 50.5 }), RangeError)
  const summary = reviewSummary([d])
  assert.equal(summary.uncovered, 1)
  assert.equal(summary.scored, 0)
  assert.equal(summary.score, null)
  assert.equal(summary.lossBB, null)
  assert.deepEqual(summary.mistakes, [])
})

test('单挑河牌使用有限下注树，重试支持原始 bet 记录，自选未覆盖金额时排除 EV 差', () => {
  const hand = finish(table(), [])
  const d = reviewHand(hand).at(-1)
  assert.equal(d.street, 'river')
  assert.equal(d.model, 'river-solver')
  const aggressive = d.actions.find(a => a.action.type === 'raise')
  assert.ok(aggressive)
  const retry = gradeAction(d, { type: 'bet', to: aggressive.action.to })
  assert.equal(retry.actual.type, 'raise')
  assert.equal(retry.actualProbability, aggressive.probability)
  assert.ok(Number.isFinite(retry.lossBB))
  const other = gradeAction(d, { type: 'raise', to: 199 })
  assert.equal(other.score, null)
  assert.equal(other.lossBB, null)
  assert.match(other.reason, /未覆盖/)
})

test('汇总区分评分样本与 EV 样本，按街统计并按分数列出值得重试的决策', () => {
  const [chart] = reviewHand(finish(table(), ['fold']))
  const [uncovered] = reviewHand(finish(table(), [51, 'fold']))
  const missed = reviewHand(finish(table({ stacks: [500, 2000] }),
    ['call', 'check', 'check', 'check', 'check', 'check', 1980, 'fold'])).at(-1)
  const optimal = gradeAction(missed, missed.best)
  const result = reviewSummary([chart, uncovered, missed, optimal])
  assert.equal(result.total, 4)
  assert.equal(result.scored, 3)
  assert.equal(result.evCount, 2)
  assert.equal(result.score, Math.round((chart.score + missed.score + optimal.score) / 3))
  assert.equal(result.lossBB, missed.lossBB)
  assert.equal(result.byStreet.preflop.evCount, 0)
  assert.equal(result.byStreet.preflop.lossBB, null)
  assert.equal(result.byStreet.preflop.uncovered, 1)
  assert.equal(result.byStreet.river.score, 74)
  assert.equal(result.byStreet.flop.score, null)
  assert.ok(result.mistakes.includes(missed))
  assert.ok(result.mistakes.every(d => d.score !== null && d.score < 95))
  assert.deepEqual(result.mistakes, [...result.mistakes].sort((a, b) => a.score - b.score))
  assert.deepEqual(reviewHand(finish(table({ stacks: [2, 2000], ante: 5 }), [])), [])
  assert.equal(reviewSummary([]).score, null)
})
