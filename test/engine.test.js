import test from 'node:test'
import assert from 'node:assert/strict'
import { DECK } from '../src/evaluator.js'
import { act, advance, createGame, legalActions, nextHand } from '../src/engine.js'

const sum = xs => xs.reduce((a, b) => a + b, 0)
const stacksOf = s => s.players.map(p => p.stack)
const restore = s => JSON.parse(JSON.stringify(s))
const callOrCheck = s => act(s, { type: legalActions(s).canCall ? 'call' : 'check' })
const raise = (s, to) => act(s, { type: 'raise', to })
const fold = s => act(s, { type: 'fold' })
const game = (stacks, options = {}, rng) =>
  createGame({ names: stacks.map((_, i) => String(i)), stacks, ...options }, rng)

function finish(s) {
  for (let n = 0; !s.result; n++) {
    assert.ok(n < 50)
    if (s.actor === null) advance(s)
    else callOrCheck(s)
  }
  return s.result
}

// Drive Fisher–Yates with a deterministic draw order, from the first hole
// card clockwise past the button through the final burn and river.
function rig(order) {
  const pool = DECK.slice()
  const cards = order.split(' ')
  return () => {
    const index = cards.length ? pool.indexOf(cards.shift()) : pool.length - 1
    assert.notEqual(index, -1)
    const fraction = (index + 0.5) / pool.length
    pool[index] = pool.at(-1)
    pool.pop()
    return fraction
  }
}

test('六人桌含盲注、行动次序、各街发牌和牌局记录，可在任意步序列化继续', () => {
  let s = createGame()
  assert.equal(s.players.length, 6)
  assert.deepEqual([s.handNo, s.dealer, s.sb, s.bb, s.pot], [1, 0, 1, 2, 30])
  assert.deepEqual(stacksOf(s), [2000, 1990, 1980, 2000, 2000, 2000])
  assert.deepEqual(s.history.map(e => e.type), ['sb', 'bb'])
  assert.deepEqual(legalActions(s), {
    canFold: true, canCall: true, canCheck: false, canRaise: true,
    callAmount: 20, minRaiseTo: 40, maxRaiseTo: 2000,
  })
  for (const actor of [3, 4, 5, 0, 1, 2]) {
    assert.equal(s.actor, actor)
    assert.equal(legalActions(s).callAmount, actor === 2 ? 0 : actor === 1 ? 10 : 20)
    s = restore(callOrCheck(s))
  }
  assert.equal(s.actor, null)
  assert.equal(s.pot, 120)
  for (const [street, count] of [['flop', 3], ['turn', 4], ['river', 5]]) {
    s = restore(advance(s))
    assert.equal(s.street, street)
    assert.equal(s.board.length, count)
    assert.equal(s.currentBet, 0)
    assert.equal(s.history.at(-1).type, 'deal')
    assert.ok(s.players.every(p => p.lastAction === null && p.bet === 0))
    for (const actor of [1, 2, 3, 4, 5, 0]) {
      assert.equal(s.actor, actor)
      assert.ok(legalActions(s).canCheck)
      assert.equal(legalActions(s).minRaiseTo, 20)
      s = restore(callOrCheck(s))
    }
    assert.equal(legalActions(s), null)
  }
  advance(s)
  assert.ok(s.result.showdown)
  assert.equal(s.result.pots.length, 1)
  assert.equal(sum(s.result.payouts), 120)
  assert.equal(sum(stacksOf(s)), 12000)
  nextHand(s)
  assert.deepEqual([s.handNo, s.dealer, s.sb, s.bb, s.actor], [2, 1, 2, 3, 4])
  assert.equal(s.result, null)
  assert.equal(s.history.length, 2)
})

test('弃牌获胜不亮牌，未被跟注的部分退回，不重复分配', () => {
  const s = game([500, 500, 500])
  raise(s, 200)
  assert.equal(s.history.at(-1).type, 'raise')
  fold(s)
  fold(s)
  assert.equal(s.actor, null)
  advance(s)
  assert.equal(s.result.showdown, false)
  assert.deepEqual(s.board, [])
  assert.deepEqual(s.result.hands, [null, null, null])
  assert.deepEqual(s.result.winners, [0])
  assert.deepEqual(s.result.pots, [{ amount: 50, eligible: [0], winners: [0] }])
  assert.deepEqual(s.result.refunds, [180, 0, 0])
  assert.deepEqual(s.result.payouts, [230, 0, 0])
  assert.deepEqual(stacksOf(s), [530, 490, 480])
  assert.throws(() => advance(s))
})

test('单挑由庄家缴小盲，翻前先行动，翻后最后行动，下一手互换', () => {
  const s = game([500, 500])
  assert.deepEqual([s.dealer, s.sb, s.bb, s.actor], [0, 0, 1, 0])
  callOrCheck(s)
  assert.equal(s.actor, 1)
  callOrCheck(s)
  advance(s)
  assert.equal(s.actor, 1)
  raise(s, 35)
  assert.equal(s.history.at(-1).type, 'bet')
  assert.equal(s.actor, 0)
  assert.equal(legalActions(s).minRaiseTo, 70)
  fold(s)
  advance(s)
  assert.equal(s.board.length, 3)
  nextHand(s)
  assert.deepEqual([s.dealer, s.sb, s.bb, s.actor], [1, 1, 0, 1])
})

test('筹码不足盲注且只剩一名玩家可行动时，仅补有效差额，禁止向空边池下注', () => {
  const small = game([5, 500])
  assert.equal(small.actor, null)
  assert.deepEqual(finish(small).refunds, [0, 15])
  const tiny = game([500, 5])
  assert.equal(tiny.actor, null)
  assert.deepEqual(finish(tiny).refunds, [5, 0])
  const short = game([500, 15])
  assert.equal(short.actor, 0)
  assert.equal(legalActions(short).callAmount, 5)
  assert.equal(legalActions(short).canRaise, false)
  callOrCheck(short)
  assert.equal(short.actor, null)
  for (const count of [3, 4, 5]) {
    advance(short)
    assert.equal(short.actor, null)
    assert.equal(short.board.length, count)
    assert.equal(short.result, null)
  }
  advance(short)
  assert.equal(short.result.pots[0].amount, 30)
  const multi = game([500, 500, 5])
  assert.equal(legalActions(multi).callAmount, 20)
  assert.equal(legalActions(multi).minRaiseTo, 40)
  callOrCheck(multi)
  callOrCheck(multi)
  advance(multi)
  assert.equal(multi.actor, 1)
  assert.deepEqual(finish(multi).pots.map(p => p.amount), [15, 30])
})

test('单个短全下不会对已行动玩家重新开放加注，未行动的玩家照常加注', () => {
  const s = game([1000, 90, 1000, 1000])
  raise(s, 70) // 3
  assert.equal(legalActions(s).minRaiseTo, 120)
  callOrCheck(s) // 0
  assert.deepEqual([legalActions(s).minRaiseTo, legalActions(s).maxRaiseTo], [90, 90])
  raise(s, 90) // 1
  assert.equal(s.minRaise, 50)
  assert.equal(legalActions(s).minRaiseTo, 140)
  callOrCheck(s) // 2
  for (const actor of [3, 0]) {
    assert.equal(s.actor, actor)
    assert.equal(legalActions(s).callAmount, 20)
    assert.equal(legalActions(s).canRaise, false)
    assert.throws(() => raise(s, 140))
    callOrCheck(s)
  }
  advance(s)
  assert.equal(s.actor, 2)
  assert.equal(legalActions(s).minRaiseTo, 20)
})

test('多次短全下累计达到完整加注时，仅为已面对足够增量的玩家重新开放加注', () => {
  const s = game([1000, 120, 1000, 1000, 90])
  raise(s, 70) // 3
  raise(s, 90) // 4
  callOrCheck(s) // 0
  raise(s, 120) // 1
  callOrCheck(s) // 2
  assert.equal(s.actor, 3)
  assert.equal(legalActions(s).minRaiseTo, 170)
  callOrCheck(s)
  assert.equal(s.actor, 0)
  assert.equal(legalActions(s).canRaise, false)
  callOrCheck(s)
  assert.equal(s.actor, null)
})

test('翻牌后短码不足最低下注时可全下，完整加注仍须至少增加一个大盲', () => {
  const s = game([500, 500, 25, 500])
  while (s.actor !== null) callOrCheck(s)
  advance(s)
  callOrCheck(s) // 1 checks
  assert.equal(legalActions(s).minRaiseTo, 5)
  raise(s, 5) // 2 all-in
  assert.equal(legalActions(s).minRaiseTo, 25)
  callOrCheck(s) // 3
  callOrCheck(s) // 0
  assert.equal(s.actor, 1)
  assert.equal(legalActions(s).canRaise, false)
})

test('四人全下时分别计算主池与两个边池，并退回多出的筹码', () => {
  const s = game([50, 100, 200, 300], {},
    rig('Ks Qs Js As Kh Qh Jh Ah 3s 2d 4h 6c 5s 8s 7s Tc'))
  raise(s, 300)
  for (const id of [0, 1, 2]) {
    assert.equal(s.actor, id)
    assert.equal(legalActions(s).callAmount, s.players[id].stack)
    callOrCheck(s)
  }
  const result = finish(s)
  assert.deepEqual(s.board, ['2d', '4h', '6c', '8s', 'Tc'])
  assert.deepEqual(result.pots, [
    { amount: 200, eligible: [0, 1, 2, 3], winners: [0] },
    { amount: 150, eligible: [1, 2, 3], winners: [1] },
    { amount: 200, eligible: [2, 3], winners: [2] },
  ])
  assert.deepEqual(result.winners, [0, 1, 2])
  assert.deepEqual(result.refunds, [0, 0, 0, 100])
  assert.deepEqual(stacksOf(s), [200, 150, 200, 100])
  assert.deepEqual(result.busted, [])
})

test('公牌平分底池，单枚余筹码从庄家左手第一位赢家起分配', () => {
  const s = game([100, 100, 100], { smallBlind: 1, bigBlind: 2 },
    rig('2c 3c 4c 5c 6c 7c 8c As Ks Qs 9c Js Tc Ts'))
  raise(s, 4)
  fold(s)
  const result = finish(s)
  assert.equal(result.hands[1], null)
  assert.equal(result.hands[0].name, '皇家同花顺')
  assert.deepEqual(result.payouts, [4, 0, 5])
})

test('已弃牌玩家投入不同数额时，同一组赢家只平分一次', () => {
  const s = game([100, 100, 100, 100, 100], { smallBlind: 1, bigBlind: 3 },
    rig('2c 3c 4c 5c 6c 7c 8c 9c Tc Jc Qc As Ks Qs Kc Js Ac Ts'))
  raise(s, 6)
  raise(s, 12)
  callOrCheck(s)
  fold(s)
  fold(s)
  fold(s)
  const result = finish(s)
  assert.deepEqual(result.payouts, [17, 0, 0, 0, 17])
  assert.equal(result.pots.length, 1)
})

test('三人转单挑时跳过出局玩家，避免同一玩家连缴大盲，冠军产生后不可再发牌', () => {
  const s = game([20, 200, 200], {},
    rig('As Ks Js Ah Kh Jh 3s 2d 4h 6c 5s 8s 7s Tc'))
  assert.deepEqual(finish(s).busted, [0])
  assert.deepEqual(stacksOf(s), [0, 240, 180])
  s.smallBlind = 15
  s.bigBlind = 30
  nextHand(s, rig('As Ks Ah Kh 3s 2d 4h 6c 5s 8s 7s Tc'))
  assert.equal(s.players[0].out, true)
  assert.deepEqual(s.players[0].cards, [])
  assert.deepEqual([s.dealer, s.sb, s.bb, s.actor, s.pot], [2, 2, 1, 2, 45])
  raise(s, 180)
  assert.deepEqual(finish(s).busted, [2])
  assert.throws(() => nextHand(s))
})

test('前注在盲注前收取，计入底池但不抵跟注金额，退回时只退未匹配的下注', () => {
  const s = game([100, 100, 100, 100], { ante: 5 })
  assert.deepEqual(s.history.map(h => h.type), ['ante', 'ante', 'ante', 'ante', 'sb', 'bb'])
  assert.deepEqual(s.history[0], {
    type: 'ante', player: 0, street: 'preflop', amount: 5, to: 0, allIn: false,
  })
  assert.equal(s.players[0].lastAction, null)
  assert.equal(s.pot, 50)
  assert.deepEqual(stacksOf(s), [95, 85, 75, 95])
  assert.deepEqual(s.players.map(p => p.bet), [0, 10, 20, 0])
  assert.deepEqual(s.players.map(p => p.committed), [5, 15, 25, 5])
  assert.equal(legalActions(s).callAmount, 20)
  assert.equal(legalActions(s).maxRaiseTo, 95)
  assert.equal(legalActions(s).minRaiseTo, 40)
  raise(s, 45)
  while (s.actor !== null) fold(s)
  advance(s)
  assert.equal(s.result.pots[0].amount, 70)
  assert.deepEqual(s.result.refunds, [0, 0, 0, 25])
  assert.deepEqual(stacksOf(s), [95, 85, 75, 145])
})

test('前注缴空大盲，小盲只能再投两枚，最后一名玩家只需跟两枚并按投入额分池', () => {
  const s = game([5, 12, 8, 100], { ante: 10 },
    rig('Ks Qs Js As Kh Qh Jh Ah 3s 2d 4h 6c 5s 8s 7s Tc'))
  assert.deepEqual(s.history.map(h => [h.type, h.amount]), [
    ['ante', 5], ['ante', 10], ['ante', 8], ['ante', 10], ['sb', 2],
  ])
  assert.equal(s.players[2].lastAction.allIn, true)
  assert.equal(s.players[1].lastAction.to, 2)
  assert.equal(s.actor, 3)
  assert.equal(legalActions(s).callAmount, 2)
  assert.equal(legalActions(s).canRaise, false)
  const result = finish(s)
  assert.deepEqual(result.pots.map(p => p.amount), [20, 9, 8])
  assert.deepEqual(result.payouts, [20, 17, 0, 0])
  assert.deepEqual(result.busted, [2])
  nextHand(s)
  assert.deepEqual(s.history.filter(h => h.type === 'ante').map(h => h.player), [0, 1, 3])
})

test('两盲均在前注时全下，多名深筹码玩家仍按完整大盲补齐', () => {
  const s = game([100, 10, 10, 100], { ante: 10 })
  assert.equal(s.actor, 3)
  assert.equal(legalActions(s).callAmount, 20)
  callOrCheck(s)
  assert.equal(legalActions(s).callAmount, 20)
  callOrCheck(s)
  assert.equal(s.actor, null)
  advance(s)
  assert.equal(s.currentBet, 0)
  assert.equal(s.actor, 3)
  assert.deepEqual(finish(s).pots.map(p => p.amount), [40, 40])
})

test('全部筹码不足前注时直接跑完公牌，不缴零额盲注', () => {
  const s = game([1, 2, 4], { ante: 10 })
  assert.equal(s.actor, null)
  assert.equal(s.pot, 7)
  assert.deepEqual(s.history.map(h => h.type), ['ante', 'ante', 'ante'])
  assert.ok(s.players.every(p => p.allIn && p.bet === 0 && p.stack === 0))
  const result = finish(s)
  assert.equal(result.showdown, true)
  assert.deepEqual(result.pots.map(p => p.amount), [3, 2])
  assert.deepEqual(result.refunds, [0, 0, 2])
  assert.equal(sum(stacksOf(s)), 7)
})

test('未设置前注与显式为零的完整牌局一致，未设置大盲时按小盲两倍计算', () => {
  const a = createGame({}, () => 0.5)
  const b = createGame({ ante: 0 }, () => 0.5)
  assert.deepEqual(a, b)
  finish(a)
  finish(b)
  assert.deepEqual(a, b)
  const custom = createGame({ smallBlind: 30 })
  assert.equal(custom.bigBlind, 60)
  assert.equal(custom.pot, 90)
})

test('非法行动和非法输入被拒绝，状态保持不变', () => {
  assert.throws(() => game([500]))
  assert.throws(() => game([0, 0, 10]))
  assert.throws(() => game([-5, 1, 10]))
  assert.throws(() => game([100, 100], { smallBlind: 30, bigBlind: 20 }))
  for (const ante of [-1, 0.5, 21, '0', null]) assert.throws(() => game([100, 100], { ante }))
  assert.throws(() => game([100, 100], { dealer: 2 }))
  const s = game([100, 100])
  const before = restore(s)
  assert.throws(() => advance(s))
  assert.throws(() => nextHand(s))
  assert.throws(() => act(s, { type: 'check' }))
  assert.throws(() => act(s, { type: 'allin' }))
  for (const to of [0, 39, 101, 77.3, NaN, '50', undefined]) {
    assert.throws(() => raise(s, to))
  }
  assert.deepEqual(s, before)
  callOrCheck(s)
  assert.throws(() => fold(s))
  assert.throws(() => act(s, { type: 'call' }))
})

test('多种人数、前注、盲注和筹码下随机完成 2,000 手，筹码守恒且无重复发牌', () => {
  let seed = 42
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  const int = n => Math.floor(rng() * n)
  for (let run = 0; run < 2000; run++) {
    const n = 2 + int(8)
    const smallBlind = 1 + int(25)
    const stacks = Array.from({ length: n }, () => 1 + int(200))
    const total = sum(stacks)
    const ante = run % 2 ? int(2 * smallBlind + 1) : 0
    const s = game(stacks, { smallBlind, ante, dealer: int(n) }, rng)
    for (let i = 0; !s.result; i++) {
      assert.ok(i < 200)
      assert.equal(sum(stacksOf(s)) + s.pot, total)
      assert.equal(sum(s.players.map(p => p.committed)), s.pot)
      const l = legalActions(s)
      if (!l) {
        advance(s)
        continue
      }
      const p = s.players[s.actor]
      assert.ok(!p.out && !p.folded && p.stack > 0)
      assert.ok(l.callAmount >= 0 && l.callAmount <= p.stack)
      if (l.canFold && rng() < 0.25) fold(s)
      else if (l.canRaise && rng() < 0.35) {
        raise(s, rng() < 0.4 ? l.maxRaiseTo : l.minRaiseTo + int(l.maxRaiseTo - l.minRaiseTo + 1))
      } else callOrCheck(s)
    }
    assert.equal(sum(stacksOf(s)), total)
    assert.equal(sum(s.result.payouts), s.pot)
    assert.equal(sum(s.result.pots.map(p => p.amount)) + sum(s.result.refunds), s.pot)
    assert.ok(s.result.winners.length > 0)
    assert.ok(s.result.winners.every(id => !s.players[id].folded))
    assert.ok(s.players.every(p => Number.isSafeInteger(p.stack) && p.stack >= 0))
    const deck = [...s.deck, ...s.burns, ...s.board, ...s.players.flatMap(p => p.cards)]
    assert.equal(deck.length, 52)
    assert.equal(new Set(deck).size, 52)
  }
})
