import test from 'node:test'
import assert from 'node:assert/strict'
import { createGame, act, advance, legalActions } from '../src/engine.js'
import { DECK } from '../src/evaluator.js'
import { awardSquid } from '../src/squid.js'
import { snapshot } from '../src/session.js'
import { emptyMetrics, trackHand, summarize, position, startingClass } from '../src/metrics.js'

function seeded(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
}

// Numeric actions are raises to that street total. Check/call any unscripted
// streets so tests use the same public history format as the game.
function play(stacks, moves, options = {}, beforeSettle) {
  const names = stacks.map((_, id) => String(id))
  const hand = createGame({ names, stacks, ...options }, seeded(15))
  let i = 0
  while (!hand.result) {
    if (hand.actor === null) {
      if (hand.street === 'river') beforeSettle?.(hand)
      advance(hand)
    } else {
      const choice = moves[i++] ?? (legalActions(hand).canCheck ? 'check' : 'call')
      act(hand, typeof choice === 'number' ? { type: 'raise', to: choice } : { type: choice })
    }
  }
  assert.ok(i >= moves.length)
  return hand
}

const count = (hand, id = 0) => trackHand(emptyMetrics(), hand, id)

test('未结算、空座与未参与本手的出局者不计样本，零机会显示为空', () => {
  assert.deepEqual(count(createGame()), emptyMetrics())
  const h = play([200, 0, 200], ['fold'])
  assert.deepEqual(count(h, 1), emptyMetrics())
  assert.deepEqual(count(h, 9), emptyMetrics())
  assert.deepEqual(summarize(emptyMetrics()), {
    hands: 0, won: 0, net: 0, bb: 0, bb100: null, vpip: null, pfr: null,
    threeBet: null, af: null, cbet: null, wtsd: null, wsd: null,
  })
})

test('前注、大小盲及大盲免费过牌不计 VPIP，小盲补齐计入；前注全下仍计摊牌', () => {
  const h = play([100, 100, 100], ['fold', 'call', 'check'], { ante: 2 })
  assert.deepEqual(h.players.map(p => count(h, p.id).vpip), [0, 1, 0])
  assert.deepEqual(h.players.map(p => count(h, p.id).pfr), [0, 0, 0])
  assert.deepEqual(h.players.map(p => count(h, p.id).sawFlop), [0, 1, 1])
  assert.equal(summarize(count(h, 2)).cbet, null)
  const walk = count(play([100, 100], ['fold'], { ante: 5 }), 1)
  assert.deepEqual(walk, { ...emptyMetrics(), hands: 1, won: 1, net: 15, bb: 0.75 })
  const forced = count(play([2, 100], [], { ante: 5 }))
  assert.equal(forced.vpip, 0)
  assert.equal(forced.showdown, 1)
  assert.equal(forced.sawFlop, 1)
})

test('3Bet 只统计面对首次加注的合法再加注机会，允许先跟后加，4Bet 不重复记入', () => {
  const h = play([500, 500, 500, 500], [60, 'call', 160, 'fold', 320, 'fold', 'fold'])
  const all = h.players.map(p => count(h, p.id))
  assert.deepEqual(all.map(p => p.threeBetOpp), [1, 1, 0, 0])
  assert.deepEqual(all.map(p => p.threeBet), [0, 1, 0, 0])
  assert.deepEqual(all.map(p => p.pfr), [0, 1, 0, 1])
  const limpRaise = count(play([400, 400, 400], ['call', 60, 'fold', 150, 'fold']))
  assert.equal(limpRaise.threeBet, 1)
  assert.equal(limpRaise.vpip, 1)
  assert.equal(limpRaise.pfr, 1)
})

test('短全下不重开、仅能跟注、无可匹配对手时没有 3Bet 机会', () => {
  const h = play([400, 35, 400], ['call', 35, 'call', 'call'])
  assert.equal(count(h, 0).threeBetOpp, 0)
  assert.equal(count(h, 2).threeBetOpp, 1)
  assert.equal(count(play([300, 300, 50], [60, 'call', 'call']), 2).threeBetOpp, 0)
  const shortFold = play([300, 300, 65], [60, 'call', 'fold'], { ante: 5 })
  assert.equal(count(shortFold, 2).threeBetOpp, 0)
  const saved = snapshot(shortFold)
  assert.equal(saved.players[2].startingStack, 65)
  assert.deepEqual(count(saved, 2), count(shortFold, 2))
  const shove = play([200, 300], [200, 'call'])
  assert.equal(count(shove, 1).threeBetOpp, 0)
  assert.equal(count(shove, 0).cbetOpp, 0)
  assert.equal(count(play([300, 80, 300], [60, 80, 'call', 'call']), 1).threeBet, 1)
})

test('翻后 AF 按动作计数；先手下注和过牌加注均非持续下注，翻牌弃牌计入 WTSD 分母', () => {
  const h = play([500, 500], [60, 'call', 'check', 40, 'call', 60, 120, 'call', 50, 'call'])
  const opener = summarize(count(h))
  assert.equal(opener.cbet, 1)
  assert.equal(opener.af, 2)
  assert.equal(summarize(count(h, 1)).af, 1)
  const lead = summarize(count(play([500, 500], [60, 'call', 40, 'fold'])))
  assert.equal(lead.cbet, null)
  assert.equal(lead.wtsd, 0)
  assert.equal(lead.wsd, null)
  const trap = play([500, 500], [60, 130, 'call', 'check', 40, 90, 'call'])
  assert.equal(summarize(count(trap, 1)).cbet, 0)
  assert.equal(count(trap, 1).aggressive, 1)
  assert.equal(count(trap).cbetOpp, 0)
})

test('主池和边池获奖每手只计一次，平分也记胜手，退回和鱿鱼只影响净额', () => {
  const h = play([200, 100, 100, 60], [60, 200, 'call', 'call'], {}, hand => {
    hand.board = ['2h', '3s', '6d', '8c', '9d']
    const cards = [['Kd', 'Qc'], ['Ts', 'Tc'], ['Th', 'Td'], ['As', 'Ah']]
    hand.players.forEach((p, id) => { p.cards = cards[id] })
  })
  assert.deepEqual(h.result.refunds, [100, 0, 0, 0])
  h.squid = { total: 3, remaining: 1, counts: [2, 0, 0, 0], round: 1, bounty: 1, unit: 20 }
  awardSquid(h)
  const rows = h.players.map(p => summarize(count(h, p.id)))
  assert.deepEqual(rows.map(p => p.net), [-20, -100, -100, 220])
  assert.deepEqual(rows.map(p => p.won), [0, 1, 1, 1])
  assert.deepEqual(rows.map(p => p.wsd), [0, 1, 1, 1])
  assert.deepEqual(rows.map(p => p.wtsd), [1, 1, 1, 1])
  assert.deepEqual(rows.map(p => p.hands), [1, 1, 1, 1])
})

test('原始计数可逐项相加和 JSON 往返，BB/100 按各手真实大盲归一', () => {
  const a = play([400, 400], ['fold'])
  const b = play([400, 400], ['fold'], { dealer: 1, smallBlind: 25, bigBlind: 50 })
  const m = count(a)
  assert.equal(trackHand(m, b), m)
  const sum = count(a), other = count(b)
  for (const key of Object.keys(sum)) sum[key] += other[key]
  assert.deepEqual(JSON.parse(JSON.stringify(m)), sum)
  assert.equal(summarize(m).net, 15)
  assert.equal(summarize(m).bb100, 0)
})

test('频率使用对应分母，多手汇总后仍为比例且不按百分数放大', () => {
  const m = emptyMetrics()
  trackHand(m, play([500, 500], [60, 150, 'call', 80, 'fold']), 1)
  trackHand(m, play([500, 500], [60, 'call']), 1)
  trackHand(m, play([500, 500], ['fold']), 1)
  const v = summarize(m)
  assert.equal(v.hands, 3)
  assert.equal(v.vpip, 2 / 3)
  assert.equal(v.pfr, 1 / 3)
  assert.equal(v.threeBet, 1 / 2)
  assert.equal(v.cbet, 1)
  assert.equal(v.wtsd, 1 / 2)
  assert.equal(v.af, null)
})

test('位置按开局有效座位及庄家顺时针确定，跳过空座，单挑庄家兼小盲', () => {
  const h = play(Array(8).fill(100), Array(7).fill('fold'), { dealer: 4 })
  assert.deepEqual(h.players.map(p => position(h, p.id)),
    ['UTG+1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB', 'UTG'])
  const short = play([100, 0, 100, 0, 100, 100], ['fold', 'fold', 'fold'], { dealer: 2 })
  assert.deepEqual(short.players.map(p => position(short, p.id)), ['CO', null, 'BTN', null, 'SB', 'BB'])
  const hu = play([100, 0, 100], ['fold'], { dealer: 2 })
  assert.deepEqual(hu.players.map(p => position(hu, p.id)), ['BB', null, 'BTN'])
})

test('1,326 种底牌归为 169 类，其他座位不读底牌，HUD 不依赖任何暗牌', () => {
  const h = play([500, 500], [60, 'call', 'check', 40, 'call'])
  const stats = count(h, 1)
  const hide = (obj, key) => Object.defineProperty(obj, key, { get() { assert.fail(key) } })
  hide(h.players[1], 'cards')
  hide(h, 'deck')
  hide(h, 'burns')
  hide(h.result, 'hands')
  assert.equal(startingClass(h, 1), null)
  assert.deepEqual(count(h, 1), stats)
  const classes = new Map()
  for (let i = 0; i < DECK.length; i++) {
    for (let j = 0; j < i; j++) {
      h.players[0].cards = [DECK[i], DECK[j]]
      const name = startingClass(h)
      classes.set(name, (classes.get(name) ?? 0) + 1)
    }
  }
  assert.equal(classes.size, 169)
  assert.equal(classes.get('AA'), 6)
  assert.equal(classes.get('AKs'), 4)
  assert.equal(classes.get('AKo'), 12)
  hide(h.players[0], 'cards')
  assert.equal(count(h).hands, 1)
})

test('500 手随机局面逐次核对合法机会，原始牌局与公开快照得出完全相同的指标', () => {
  const rng = seeded(2193)
  for (let n = 0; n < 500; n++) {
    const names = Array.from({ length: 2 + n % 7 }, (_, i) => String(i))
    const stacks = names.map(() => 1 + Math.floor(rng() * 250))
    const h = createGame({ names, stacks, dealer: n % names.length, ante: n % 21 }, rng)
    const expected = names.map(() => ({ threeBetOpp: 0, threeBet: 0, cbetOpp: 0, cbet: 0 }))
    let opens = 0, initiative = null, flopBet = false
    while (!h.result) {
      if (h.actor === null) { advance(h); continue }
      const legal = legalActions(h)
      const id = h.actor
      const raise = legal.canRaise && rng() < 0.32
      if (h.street === 'preflop') {
        if (opens === 1 && legal.canRaise) {
          expected[id].threeBetOpp++
          expected[id].threeBet += Number(raise)
        }
        if (raise) {
          opens++
          initiative = id
        }
      } else if (h.street === 'flop') {
        if (initiative === id && !flopBet && legal.canRaise) {
          expected[id].cbetOpp++
          expected[id].cbet += Number(raise)
        }
        if (raise) flopBet = true
      }
      if (raise) act(h, { type: 'raise', to: rng() < 0.3 ? legal.maxRaiseTo : legal.minRaiseTo })
      else if (legal.canCheck) act(h, { type: 'check' })
      else act(h, { type: rng() < 0.43 ? 'fold' : 'call' })
    }
    const saved = snapshot(h)
    for (const p of h.players) {
      const metrics = count(h, p.id)
      assert.deepEqual(metrics, count(saved, p.id))
      for (const [key, value] of Object.entries(expected[p.id])) assert.equal(metrics[key], value)
    }
  }
})
