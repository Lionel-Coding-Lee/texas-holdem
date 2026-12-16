import test from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { classes, handIndex } from '../src/preflop-hands.js'
import { solvePushFold, showdownShare, compatible } from '../src/pushfold.js'
import { preflopStrategy, preflopRange } from '../src/preflop.js'

const { createGame, legalActions, act } = await import(pathToFileURL('src/engine.js'))
const { DECK } = await import(pathToFileURL('src/evaluator.js'))
const near = (a,b,tolerance = 1e-9) => assert.ok(Math.abs(a-b) < tolerance, a+' vs '+b)
const table = (n = 8, options = {}) => createGame({
  names:Array.from({length:n}, (_,i) => String(i)), ...options,
}, () => 0.38)
const mean = weights => classes.reduce((sum,h) => sum + weights[h.index]*h.combos/1326,0)
const combo = label => classes.find(h => h.label === label)
const check = (g,level='hard') => {
  const me = g.players[g.actor], legal = legalActions(g)
  const others = g.players.filter(p => p !== me && !p.out && !p.folded)
  const effective = Math.min(me.bet + me.stack, Math.max(...others.map(p => p.stack+p.bet)))
  const pot = g.pot + legal.callAmount
  return {
    state:g, me, legal, level, effective, blind:g.bigBlind, pot, odds:legal.callAmount/pot,
    terminal:others.length === 1 && !legal.canRaise && legal.canCall,
  }
}

function verify(g) {
  const ctx = check(g)
  const { actions, hand } = preflopStrategy(ctx)
  const { cells, mix } = preflopRange(ctx)
  const index = handIndex(...ctx.me.cards)
  assert.equal(cells.length,169)
  assert.equal(cells[index].label, hand)
  near(Object.values(mix).reduce((x,y) => x+y,0),1)
  near(actions.reduce((s,x) => s+x.probability,0),1)
  for (const {action,ev,probability} of actions) {
    assert.ok(Number.isFinite(ev) && probability >= 0 && probability <= 1)
    if (action.type === 'fold') assert.equal(ev,0)
    near(cells[index][action.type],probability)
    act(structuredClone(g),action)
  }
  return preflopStrategy(ctx)
}

test('169 类起手牌包含 1,326 种组合，每种底牌的对手组合数量逐项核对', () => {
  const deals = classes.map(() => [])
  for (let a = 0; a < DECK.length; a++) {
    for (let b = 0; b < a; b++) {
      const index = handIndex(DECK[a],DECK[b])
      assert.equal(index, handIndex(DECK[b],DECK[a]))
      deals[index].push([a,b])
    }
  }
  assert.equal(new Set(classes.map(h => h.label)).size,169)
  assert.equal(deals.flat().length,1326)
  for (const h of classes) {
    assert.equal(deals[h.index].length, h.combos)
    const mine = deals[h.index][0]
    let total = 0
    for (const o of classes) {
      const legal = deals[o.index].filter(([a,b]) => !mine.includes(a) && !mine.includes(b)).length
      assert.equal(compatible(h,o), legal)
      const share = showdownShare(h.index,o.index)
      assert.ok(share >= 0 && share <= 1)
      near(share + showdownShare(o.index,h.index),1)
      total += legal
    }
    assert.equal(total,1225)
  }
  const aces = combo('AA')
  const all = classes.reduce((s,h) => s+showdownShare(aces.index,h.index)*compatible(aces,h)/1225,0)
  assert.ok(all > .84 && all < .86)
})

test('从推牌、跟推与弃牌的终局收益独立复算 CFR+ 最佳响应差距', () => {
  for (const [depth,ante,small] of [[1.5,0,.5],[6.75,.1,.4],[10,0,.5],[12,.25,.5]]) {
    const s = solvePushFold(depth,ante,small)
    let gap = 0
    for (const h of classes) {
      const i = h.index
      let push = 0, call = 0, reach = 0
      for (const o of classes) {
        const j = o.index, p = compatible(h,o)/1225
        const prize = 2*(depth+ante)*showdownShare(i,j)
        push += p * ((1-s.call[j])*(small+1+2*ante) + s.call[j]*(prize-depth+small))
        call += p * s.push[j]*(prize-depth+1)
        reach += p * s.push[j]
      }
      near(push,s.pushEV[i])
      near(call/reach,s.callEV[i])
      near(s.callEquity[i]*2*(depth+ante) - (depth-1),s.callEV[i])
      gap += h.combos/1326 * (Math.max(0,push)-push*s.push[i] + Math.max(0,call)-call*s.call[i])
    }
    near(s.gapBB,gap)
    assert.ok(gap < .001)
  }
})

test('短筹码单挑按真实深度和前注求解，无随机依赖，重复调用相同', () => {
  const usual = solvePushFold(10)
  assert.deepEqual(usual,solvePushFold(10))
  const shallow = solvePushFold(4), withAnte = solvePushFold(10,.25)
  for (const x of [shallow,withAnte]) {
    assert.ok(mean(x.push) > mean(usual.push))
    assert.ok(mean(x.call) > mean(usual.call))
  }
  assert.ok(usual.push.some(p => p>.01 && p<.99))
  for (const stacks of [[200,200],[1000,200],[215,430],[1000,35]]) {
    const g = table(2,{ stacks, ante:5 })
    const opening = verify(g)
    assert.equal(opening.model,'push-fold')
    assert.equal(opening.spot.depth,(Math.min(...stacks)-5)/g.bigBlind)
    const raise = opening.actions.find(x => x.action.type === 'raise')
    act(g,raise.action)
    const reply = verify(g)
    assert.equal(reply.model,'push-fold')
    const call = reply.actions.find(x => x.action.type === 'call')
    near(call.ev, reply.equity * 2 * Math.min(...stacks) - legalActions(g).callAmount)
  }
})

test('单挑推弃模型排除鱿鱼奖金、非首次推牌、多人弃到两人和深筹码', () => {
  const g = table(2,{startingStack:160})
  assert.equal(preflopStrategy(check(g,'easy')).model,'preflop')
  g.squid = { remaining:1 }
  assert.equal(verify(g).model,'preflop')
  delete g.squid
  act(g,{type:'call'})
  assert.equal(verify(g).model,'preflop')
  const multi = table(5,{startingStack:180})
  for (let i=0; i<3; i++) act(multi,{type:'fold'})
  assert.equal(verify(multi).model,'preflop')
  const deep = table(2)
  assert.equal(verify(deep).model,'preflop')
  act(deep,{type:'raise',to:2000})
  assert.equal(preflopStrategy(check(deep)),null)
})

test('开池、隔离、3-Bet 和 4-Bet 根据座位、有效深度与加注线变化', () => {
  const g = table()
  const early = preflopRange(check(g))
  assert.equal(early.spot.position,'UTG')
  assert.ok(early.mix.raise < preflopRange(check(table(6))).mix.raise)
  assert.ok(early.mix.raise < preflopRange(check(table(8,{ante:4}))).mix.raise)
  assert.ok(early.cells.some(c => c.fold>.05 && c.raise>.05))
  while (g.actor !== g.dealer) act(g,{type:'fold'})
  const late = preflopRange(check(g))
  assert.equal(late.spot.position,'BTN')
  assert.ok(late.mix.raise > 2*early.mix.raise)
  act(g,{type:'raise',to:50})
  assert.equal(verify(g).spot.round,'3-bet')
  act(g,{type:'raise',to:180})
  const cold = preflopRange(check(g))
  assert.ok(cold.spot.cold)
  act(g,{type:'fold'})
  const four = verify(g)
  assert.equal(four.spot.round,'4-bet')
  assert.equal(four.spot.lastRaiser,'SB')
  assert.ok(preflopRange(check(g)).mix.raise > cold.mix.raise)
  const limped = table()
  act(limped,{type:'call'})
  const iso = verify(limped)
  assert.equal(iso.spot.round,'isolate')
  assert.ok(iso.actions.find(a => a.action.type === 'raise').action.to >= 80)
  const short = table(8,{startingStack:180})
  assert.equal(verify(short).actions.find(a => a.action.type === 'raise').action.to,180)
})

test('翻前分析不触碰牌堆、烧牌或他人底牌，整张范围矩阵也无需本人牌', () => {
  for (const state of [table(2,{startingStack:180}), table(8)]) {
    const expected = preflopStrategy(check(state))
    const hide = (object,key) => Object.defineProperty(object,key,{get(){assert.fail(key)}})
    hide(state,'deck')
    hide(state,'burns')
    for (const p of state.players) if (p.id!==state.actor) hide(p,'cards')
    assert.deepEqual(preflopStrategy(check(state)),expected)
    hide(state.players[state.actor],'cards')
    assert.equal(preflopRange(check(state)).cells.length,169)
  }
})

test('短筹码性能与数值检查，逐一求解 24 种不同参数', t => {
  const ms = []
  for (let i = 0; i < 24; i++) {
    const start = performance.now()
    const solution = solvePushFold(1.1 + 10.8*i/23, (i%4)/4)
    ms.push(performance.now()-start)
    assert.ok(solution.gapBB < .001 && solution.iterations <= 192)
    for (const vector of [solution.push,solution.call,solution.callEquity]) {
      assert.ok(vector.every(p => p>=0 && p<=1))
    }
  }
  ms.sort((a,b) => a-b)
  t.diagnostic(`中位 ${ms[12].toFixed(1)} ms，P95 ${ms[22].toFixed(1)} ms`)
})
