import test from 'node:test'
import assert from 'node:assert/strict'
import { act, legalActions } from '../src/engine.js'
import {
  newSession, step, startNext, snapshot, ended, standings, rebuy, cashOut, save, load,
} from '../src/session.js'
import { heroDecisions, replayAt, replayEnd } from '../src/replay.js'

function isolated(t, seed = 1) {
  const random = Math.random
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let saved
  const storage = { setItem: (_, data) => { saved = data }, getItem: () => saved }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  t.after(() => {
    Math.random = random
    if (!old) delete globalThis.localStorage
    else Object.defineProperty(globalThis, 'localStorage', old)
  })
}

function restore(session) {
  assert.ok(save(session))
  const next = load()
  assert.deepEqual(next, session)
  return next
}

function foldAround(s) {
  const g = s.game
  if (g.mode === 'bomb') act(g, { type: 'raise', to: legalActions(g).minRaiseTo })
  while (g.actor !== null) act(g, { type: 'fold' })
  step(s)
}

function shove(s) {
  const g = s.game
  while (!g.result) {
    const l = legalActions(g)
    if (!l) step(s)
    else if (l.canRaise) act(g, { type: 'raise', to: l.maxRaiseTo })
    else act(g, { type: l.canCheck ? 'check' : 'call' })
  }
}

test('短牌、炸弹、双面均按圈结束，每次发牌冻结公开读数与待坐庄列表', t => {
  isolated(t)
  for (const mode of ['short', 'bomb', 'double']) {
    let s = newSession({ mode, seats: 3, orbitLimit: 1, ante: 2, straddle: true, bombBB: 3 })
    for (let i = 0; i < 3; i++) {
      s = restore(s)
      const g = s.game
      assert.equal(g.street, mode === 'bomb' ? 'flop' : 'preflop')
      assert.equal(g.straddler, mode === 'bomb' ? null : i)
      assert.equal(g.board2?.length, mode === 'double' ? 0 : undefined)
      assert.equal(g.reads[0].hands, i)
      const pending = [...g.startingPendingDealers]
      foldAround(s)
      const h = snapshot(g)
      const end = replayAt(h, replayEnd(h))
      assert.deepEqual(end.reads, g.reads)
      assert.deepEqual(end.pendingDealers, pending)
      assert.deepEqual(end.result, g.result)
      assert.equal(rebuy(s), false)
      assert.equal(cashOut(s), false)
      assert.equal(ended(g), i === 2)
      assert.equal(startNext(s), i !== 2)
    }
    assert.equal(s.book.career.finished, 1)
    assert.equal(s.book.table[0].hands, 3)
    assert.equal(s.book.career.matches[0].mode, mode)
  }
})

test('短牌转牌起分面，读档恢复共享前缀与烧牌，最终只统计一手', t => {
  isolated(t)
  let s = newSession({ mode: 'short', seats: 2, runTwice: true, startingStack: 100, ante: 1 })
  const g = s.game
  act(g, { type: 'call' })
  act(g, { type: 'check' })
  step(s)
  act(g, { type: 'raise', to: legalActions(g).maxRaiseTo })
  act(g, { type: 'call' })
  step(s)
  assert.equal(g.sharedCount, 3)
  assert.equal(g.burns.length, 3)
  s = restore(s)
  while (!s.game.result) step(s)
  s = restore(s)
  const h = snapshot(s.game)
  assert.deepEqual(replayAt(h, replayEnd(h)).result, s.game.result)
  assert.equal(s.stats[0].played, 1)
  assert.equal(s.book.career.totals[1].hands, 1)
  const bad = structuredClone(s)
  bad.game.board2[0] = bad.game.board[1]
  save(bad)
  assert.equal(load(), null)
})

test('猎人赛按淘汰赛结束，手前积分隔离，回放与存档都不重复计分', t => {
  isolated(t)
  let s = newSession({ mode: 'hunter', seats: 3, startingStack: 100, orbitLimit: 1 })
  act(s.game, { type: 'raise', to: 100 })
  act(s.game, { type: 'fold' })
  act(s.game, { type: 'call' })
  while (!s.game.result) step(s)
  s = restore(s)
  assert.deepEqual(s.game.hunter.points, [100, 0, 0])
  assert.equal(standings(s.game).find(p => p.id === 0).points, 100)
  assert.equal(s.book.table[0].net, 110)
  const h = snapshot(s.game)
  assert.deepEqual(h.startingHunter.points, [0, 0, 0])
  const before = replayAt(h, heroDecisions(h)[0])
  assert.deepEqual(before.hunter.points, h.startingHunter.points)
  before.hunter.points[0] = 50
  assert.equal(h.startingHunter.points[0], 0)
  assert.deepEqual(replayAt(h, replayEnd(h)).result, s.game.result)
  assert.equal(startNext(s), true)
  assert.deepEqual(snapshot(s.game).startingHunter.points, [100, 0, 0])
  assert.equal(s.game.players[2].out, true)
  for (let i = 0; i < 3; i++) {
    foldAround(s)
    assert.equal(startNext(s), true)
  }
  for (let i = 0; i < 12; i++) {
    shove(s)
    if (ended(s.game)) break
    assert.equal(startNext(s), true)
  }
  assert.ok(ended(s.game))
  assert.equal(s.game.hunter.points.reduce((sum, p) => sum + p), 200)
  assert.equal(s.book.career.matches[0].points, s.game.hunter.points[0])
  s = restore(s)
  s.game.hunter.points[0]++
  save(s)
  assert.equal(load(), null)
})

test('现金桌仅手间补足差额，再买入不算获利，按净额而非余额排名并离场', t => {
  isolated(t)
  let s = newSession({ mode: 'cash', seats: 2, startingStack: 100, escalating: true, orbitLimit: 1 })
  assert.equal(s.options.escalating, false)
  assert.equal(rebuy(s), false)
  assert.equal(cashOut(s), false)
  foldAround(s)
  const original = snapshot(s.game)
  assert.equal(rebuy(s), true)
  assert.equal(rebuy(s), false)
  const event = { handNo: 1, player: 0, amount: 10 }
  assert.deepEqual(s.game.cash.history, [event])
  assert.deepEqual(s.game.result.rebuys, [event])
  assert.deepEqual(original.result.rebuys, [])
  assert.deepEqual(s.game.cash.buyIns, [110, 100])
  assert.equal(s.book.career.totals[0].net, -10)
  const h = snapshot(s.game)
  assert.deepEqual(h.players.map(p => p.startingStack), [100, 100])
  assert.deepEqual(h.startingCash.buyIns, [100, 100])
  const replay = replayAt(h, replayEnd(h))
  assert.deepEqual(replay.cash, s.game.cash)
  assert.deepEqual(replay.result, s.game.result)
  assert.deepEqual(replay.players.map(p => p.stack), [100, 110])
  s = restore(s)
  assert.equal(startNext(s), true)
  assert.deepEqual(s.past[0], h)
  assert.equal(standings(s.game).find(p => p.id === 0).net, -10)
  foldAround(s)
  assert.equal(ended(s.game), false)
  assert.deepEqual(standings(s.game).map(p => [p.stack, p.net, p.rank]), [[110, 0, 1], [100, 0, 1]])
  assert.equal(cashOut(s), true)
  assert.equal(ended(s.game), true)
  assert.equal(startNext(s), false)
  assert.equal(cashOut(s), false)
  assert.equal(rebuy(s), false)
  assert.equal(s.book.career.finished, 1)
  assert.equal(s.book.career.matches[0].buyIn, 110)
  assert.equal(s.book.career.matches[0].net, 0)
  assert.equal(s.book.career.matches[0].hands, 2)
  assert.equal(s.book.career.matches[0].rank, 1)
  s = restore(s)
  const h2 = snapshot(s.game)
  assert.equal(replayAt(h2, replayEnd(h2)).cash.closed, true)
  const again = newSession({}, s.prefs, s)
  assert.equal(again.book.career.matches.length, 1)
  assert.equal(again.book.career.totals[0].hands, 2)
})

test('现金桌玩家打空后只能补充或离场，电脑只在真正发下一手前补充，手前累计买入正确', t => {
  isolated(t, 1)
  let s = newSession({ mode: 'cash', seats: 4, startingStack: 100, ante: 2 })
  shove(s)
  assert.deepEqual(s.game.result.busted, [0, 2, 3])
  assert.deepEqual(s.game.eliminations, [null, null, null, null])
  assert.equal(ended(s.game), false)
  assert.equal(startNext(s), false)
  assert.deepEqual(s.game.cash.history, [])
  const leaving = structuredClone(s)
  assert.equal(cashOut(leaving), true)
  assert.equal(leaving.book.career.matches[0].net, -100)
  assert.equal(leaving.book.career.matches[0].rank, 2)
  assert.equal(rebuy(leaving), false)
  assert.equal(rebuy(s), true)
  assert.deepEqual(s.game.cash.buyIns, [200, 100, 100, 100])
  s = restore(s)
  assert.equal(startNext(s), true)
  assert.deepEqual(s.game.cash.buyIns, [200, 100, 200, 200])
  assert.deepEqual(s.game.cash.history.map(e => e.player), [0, 2, 3])
  assert.ok(s.game.players.every(p => !p.out && p.cards.length === 2))
  assert.deepEqual(s.game.players.map(p => p.stack + p.committed), [100, 400, 100, 100])
  assert.deepEqual(standings(s.game).map(p => p.net), [300, -100, -100, -100])
  assert.equal(s.game.players.reduce((n, p) => n + p.stack, s.game.pot), 700)
  s = restore(s)
  const h = s.past[0]
  assert.deepEqual(h.players.map(p => p.startingStack), [100, 100, 100, 100])
  assert.deepEqual(h.result.rebuys, s.game.cash.history)
  assert.deepEqual(replayAt(h, replayEnd(h)).cash, s.game.cash)
  assert.deepEqual(snapshot(s.game).startingCash.buyIns, s.game.cash.buyIns)
  assert.deepEqual(s.game.reads.map(r => r.hands), [1, 1, 1, 1])
})

test('现金桌超出圈数与回放窗口仍保留原始累计买入、总盈亏及手数', t => {
  isolated(t)
  let s = newSession({ mode: 'cash', seats: 2, startingStack: 500, smallBlind: 1, orbitLimit: 1 })
  for (let i = 0; i < 101; i++) {
    if (i) assert.equal(startNext(s), true)
    foldAround(s)
    if (i === 0) assert.equal(rebuy(s), true)
  }
  s = restore(s)
  assert.equal(s.past.length, 80)
  assert.equal(s.game.orbit, 51)
  assert.deepEqual(s.game.cash.buyIns, [501, 500])
  assert.equal(s.game.cash.history.length, 1)
  assert.equal(s.game.cash.history[0].handNo, 1)
  assert.equal(cashOut(s), true)
  const [item] = s.book.career.matches
  assert.deepEqual([item.hands, item.net, item.buyIn, item.rank], [101, -1, 501, 2])
})

test('现金买入明细与总量必须守恒，拒绝重复补充、篡改余额或伪造离场', t => {
  isolated(t)
  const s = newSession({ mode: 'cash', seats: 2 })
  foldAround(s)
  rebuy(s)
  for (const change of [
    g => g.cash.buyIns[0]++,
    g => g.cash.history.push(g.cash.history[0]),
    g => g.players[0].stack++,
    g => { g.cash.closed = true },
    g => g.result.rebuys.pop(),
  ]) {
    const bad = structuredClone(s)
    change(bad.game)
    assert.ok(save(bad))
    assert.equal(load(), null)
  }
})

test('从 v1.4 存档迁移，保留原始读数、待坐庄位置和策略条件', t => {
  isolated(t)
  const s = newSession({ seats: 3, mode: 'squid' })
  foldAround(s)
  startNext(s)
  const old = structuredClone(s)
  for (const data of [old.options, old.game, ...old.past]) {
    for (const key of ['board2', 'sharedCount', 'straddle', 'straddler', 'runTwice', 'bombBB']) delete data[key]
  }
  save(old)
  const restored = load()
  assert.deepEqual(restored, s)
  const h = restored.past[0]
  const before = replayAt(h, heroDecisions(h)[0])
  assert.deepEqual(before.pendingDealers, h.startingPendingDealers)
  assert.deepEqual(before.reads, h.reads)
})
