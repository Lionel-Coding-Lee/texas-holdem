import test from 'node:test'
import assert from 'node:assert/strict'
import { act, advance, createGame, legalActions, nextHand, validDeck } from '../src/engine.js'
import { deckFor } from '../src/evaluator.js'
import { initSquid, awardSquid } from '../src/squid.js'
import { beginBook, trackSettled } from '../src/career.js'

function table(stacks, options = {}, order = '') {
  const names = stacks.map((_, id) => String(id))
  const deck = deckFor(options.mode).slice()
  const cards = order ? order.split(' ') : []
  const rng = () => {
    const i = cards.length ? deck.indexOf(cards.shift()) : deck.length - 1
    assert.notEqual(i, -1)
    const draw = (i + 0.5) / deck.length
    deck[i] = deck.at(-1)
    deck.pop()
    return draw
  }
  const game = createGame({ names, stacks, ...options }, rng)
  assert.ok(validDeck(game))
  return game
}
const passive = g => act(g, { type: legalActions(g).canCheck ? 'check' : 'call' })
const raise = (g, to) => act(g, { type: 'raise', to })
function toStreet(g, street) {
  while (g.street !== street) {
    assert.ok(!g.result)
    if (g.actor === null) advance(g)
    else passive(g)
  }
}
function finish(g) {
  while (!g.result) {
    if (g.actor === null) advance(g)
    else passive(g)
    assert.ok(validDeck(g))
  }
  return g.result
}

test('同一发牌顺序下，短牌同花赢过葫芦，标准牌相反', () => {
  for (const mode of ['short', 'classic']) {
    const g = table([100, 100], { mode }, 'Qc Ah Qd Kh 6s Qh 8h 8d 7s 6h 9s Js')
    const result = finish(g)
    assert.deepEqual(result.hands.map(h => h.name), ['同花', '葫芦'])
    assert.deepEqual(result.winners, [mode === 'short' ? 0 : 1])
  }
})

test('九人短牌全部翻前全下仍够发两面，各街分别烧牌，不重牌', () => {
  const g = table(Array(9).fill(100), { mode: 'short', straddle: true, runTwice: true })
  raise(g, 100)
  finish(g)
  assert.equal(g.deck.length, 2)
  assert.equal(g.burns.length, 6)
  assert.equal(g.sharedCount, 0)
  assert.equal(g.result.hands2.length, 9)
  assert.equal(g.players.reduce((sum, p) => sum + p.stack, 0), 900)
  assert.ok([...g.deck, ...g.burns, ...g.board, ...g.board2, ...g.players.flatMap(p => p.cards)]
    .every(c => /^[6-9TJQKA]/.test(c)))
})

test('抓盲 2BB 使用活注，枪口位最后行动，一街后最低下注恢复 1BB', () => {
  const g = table([200, 200, 200, 200], { straddle: true, ante: 3, dealer: 1 })
  assert.equal(g.pot, 82)
  assert.deepEqual([g.sb, g.bb, g.straddler, g.actor], [2, 3, 0, 1])
  assert.deepEqual(g.history.at(-1), {
    street: 'preflop', type: 'straddle', player: 0, amount: 40, to: 40, allIn: false,
  })
  assert.equal(legalActions(g).minRaiseTo, 80)
  const raised = structuredClone(g)
  raise(raised, 100)
  assert.equal(legalActions(raised).minRaiseTo, 160)
  for (const [id, amount] of [[1, 40], [2, 30], [3, 20], [0, 0]]) {
    assert.equal(g.actor, id)
    assert.equal(legalActions(g).callAmount, amount)
    passive(g)
  }
  advance(g)
  assert.equal(g.actor, 2)
  assert.equal(legalActions(g).minRaiseTo, 20)
  finish(g)
  nextHand(g)
  assert.deepEqual([g.sb, g.bb, g.straddler, g.actor], [3, 0, 1, 2])
})

test('单挑、炸弹底池和前注后不足两倍大盲时跳过抓盲，足额全下仍需跟足', () => {
  for (const g of [
    table([100, 100], { straddle: true }),
    table([200, 200, 200], { mode: 'bomb', straddle: true }),
    table([42, 100, 100], { ante: 3, straddle: true }),
  ]) {
    assert.equal(g.straddler, null)
    assert.ok(!g.history.some(h => h.type === 'straddle'))
  }
  const g = table([43, 100, 100], { ante: 3, straddle: true })
  assert.equal(g.straddler, 0)
  assert.equal(g.players[0].allIn, true)
  assert.equal(legalActions(g).callAmount, 30)
  finish(g)
})

test('炸弹底池跳过盲注与翻前行动，短码先缴前注，封闭后只分尚未发出的牌', () => {
  const g = table([120, 23, 8, 180], { mode: 'bomb', ante: 10, straddle: true, runTwice: true })
  assert.deepEqual(g.history.map(a => a.type),
    ['ante', 'ante', 'ante', 'ante', 'bomb', 'bomb', 'bomb', 'deal'])
  assert.deepEqual(g.players.map(p => p.committed), [110, 23, 8, 110])
  assert.equal(g.pot, 251)
  assert.equal(g.actor, 3)
  assert.equal(g.street, 'flop')
  assert.ok(g.players.every(p => !p.bet))
  assert.equal(g.board2, null)
  assert.equal(legalActions(g).minRaiseTo, 20)
  raise(g, 20)
  passive(g)
  const result = finish(g)
  assert.equal(g.sharedCount, 3)
  assert.equal(g.burns.length, 5)
  assert.deepEqual(g.board2.slice(0, 3), g.board.slice(0, 3))
  assert.equal(result.refunds[3], 10)
  assert.deepEqual(result.pots.map(p => p.amount), [32, 45, 194])
  assert.equal(result.payouts.reduce((a, b) => a + b, 0), 281)
})

test('炸弹局没有实际大盲，庄家直接轮到下一位存活者，已出局座位不再缴纳', () => {
  const g = table([20, 200, 20, 200], { mode: 'bomb', bombBB: 1 },
    'Ks Qs Js As Kh Qh Jh Ah 3s 2d 4h 6c 5s 8s 7s Tc')
  assert.equal(g.pot, 80)
  assert.deepEqual(finish(g).busted, [2])
  nextHand(g)
  assert.equal(g.dealer, 1)
  assert.equal(g.actor, 3)
  assert.equal(g.pot, 60)
  assert.deepEqual(g.history.filter(a => a.type === 'bomb').map(a => a.player), [0, 1, 3])
})

test('双面与全下两次发牌按每个底池分别结算，奇数先给第一面，溢出退回不拆分', () => {
  for (const mode of ['double', 'classic']) {
    const g = table([10, 21, 31, 50], { mode, runTwice: true, smallBlind: 1 },
      'Ks Qs Js As Kh Qh Jh Ah 3s 2d 4h 6c 3c Jd Jc 2h 5s 8s 5c 6h 7s Tc 7c 9s')
    raise(g, 50)
    const result = finish(g)
    assert.deepEqual(g.board, ['2d', '4h', '6c', '8s', 'Tc'])
    assert.deepEqual(g.board2, ['Jd', 'Jc', '2h', '6h', '9s'])
    assert.equal(g.burns.length, 6)
    assert.deepEqual(result.pots.map(p => p.boards), [
      [{ amount: 20, winners: [0] }, { amount: 20, winners: [3] }],
      [{ amount: 17, winners: [1] }, { amount: 16, winners: [3] }],
      [{ amount: 10, winners: [2] }, { amount: 10, winners: [3] }],
    ])
    assert.deepEqual(result.refunds, [0, 0, 0, 19])
    assert.deepEqual(result.payouts, [20, 17, 10, 65])
    assert.equal(result.hands2[3].name, '四条')
    assert.equal(new Set(result.winners).size, 4)
    const session = { options: { mode, seats: 4 }, book: beginBook() }
    trackSettled(session, g)
    trackSettled(session, g)
    assert.ok(session.book.table.slice(0, 4).every(row => row.hands === 1 && row.won === 1))
    assert.equal(session.book.table[3].net, 15)
    nextHand(g)
    assert.equal(g.handNo, 2)
    assert.equal(g.sharedCount, 0)
    assert.deepEqual(g.board2, mode === 'double' ? [] : null)
  }
})

test('两面都平分时分别从庄家左侧分配余筹，鱿鱼不重复发放', () => {
  const g = table([5, 5, 5], { mode: 'squid', runTwice: true, smallBlind: 1 },
    '2c 3c 4c 5c 6c 7c 2d As Ks Qs 3d Ah Kh Qh 4d Js 5d Jh 6d Ts 7d Th')
  initSquid(g)
  raise(g, 5)
  const result = finish(g)
  assert.deepEqual(result.pots[0].boards, [
    { amount: 8, winners: [1, 2, 0] }, { amount: 7, winners: [1, 2, 0] },
  ])
  assert.deepEqual(result.payouts, [4, 6, 5])
  awardSquid(g)
  assert.equal(result.squid.winner, null)
  assert.equal(g.squid.remaining, 2)
})

test('每面只有一枚筹码时保留并列关系，未分到筹码的座位不记获胜', () => {
  const g = table([1, 1], { mode: 'squid', runTwice: true, smallBlind: 1 },
    '2c 3c 4c 5c 2d As Ks Qs 3d Ah Kh Qh 4d Js 5d Jh 6d Ts 7d Th')
  initSquid(g)
  const result = finish(g)
  awardSquid(g)
  assert.deepEqual(result.pots[0].winners, [1, 0])
  assert.deepEqual(result.payouts, [0, 2])
  assert.deepEqual(result.winners, [1])
  assert.deepEqual(result.busted, [0])
  assert.equal(result.squid.winner, null)
  const session = { options: { mode: 'squid', seats: 2 }, book: beginBook() }
  trackSettled(session, g)
  assert.equal(session.book.table[0].won, 0)
  assert.equal(session.book.table[1].won, 1)
})

test('只在下注结束且仍有公共牌可发时跑两次，转牌后共享四张，河牌后不分面', () => {
  for (const [street, shared] of [['preflop', 0], ['flop', 3], ['turn', 4], ['river', 5]]) {
    const g = table([100, 200], { runTwice: true })
    toStreet(g, street)
    const prefix = g.board.slice()
    const l = legalActions(g)
    raise(g, l.maxRaiseTo)
    assert.equal(g.board2, null)
    const result = finish(g)
    if (street === 'river') {
      assert.equal(g.board2, null)
      assert.equal(result.hands2, undefined)
      continue
    }
    assert.equal(g.sharedCount, shared)
    assert.deepEqual(g.board2.slice(0, shared), prefix)
    assert.equal(g.board2.length, 5)
    assert.equal(g.history.filter(e => e.cards2).length, 3 - [0, 3, 4].indexOf(shared))
  }
  const folded = table([100, 500], { runTwice: true })
  raise(folded, 100)
  act(folded, { type: 'fold' })
  assert.equal(finish(folded).showdown, false)
  assert.equal(folded.board2, null)
})

test('双面每街同时发两组牌，每街只行动一次，弃牌获胜不亮牌不拆池', () => {
  const g = table([100, 100], { mode: 'double' })
  toStreet(g, 'flop')
  assert.equal(g.board.length, 3)
  assert.equal(g.board2.length, 3)
  assert.equal(g.burns.length, 2)
  raise(g, 20)
  act(g, { type: 'fold' })
  const result = finish(g)
  assert.deepEqual(result.payouts, [0, 60])
  assert.deepEqual(result.refunds, [0, 20])
  assert.equal(result.showdown, false)
  assert.equal(result.pots[0].boards, undefined)
  assert.equal(result.hands2, undefined)
})

test('两次发牌恢复时检查共享前缀、独立烧牌和重复牌', () => {
  const g = table([100, 100], { runTwice: true })
  toStreet(g, 'flop')
  raise(g, 80)
  finish(g)
  const bad = change => {
    const copy = structuredClone(g)
    change(copy)
    assert.equal(validDeck(copy), false)
  }
  bad(h => { h.board2[0] = h.board[1] })
  bad(h => { h.board2[4] = h.board[4] })
  bad(h => { h.sharedCount = 0 })
  bad(h => { h.burns.pop() })
  bad(h => { h.runTwice = false })
  assert.throws(() => table([100, 100], { runTwice: 1 }))
  assert.throws(() => table([100, 100], { straddle: 2 }))
  assert.throws(() => table([100, 100], { mode: 'bomb', bombBB: 0 }))
})
