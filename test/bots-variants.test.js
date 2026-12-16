import test from 'node:test'
import assert from 'node:assert/strict'
import { act, advance, createGame, legalActions } from '../src/engine.js'
import { deckFor, score } from '../src/evaluator.js'
import { actionStrategy, rangeFor } from '../src/bots.js'
import { finalHand } from '../src/adaptive.js'

const seed = n => () => ((n = (Math.imul(n,1664525)+1013904223)>>>0)/2**32)
const table = (mode, seats=2, opts={}) => createGame({
  names:Array.from({length:seats},(_,i) => String(i)), mode, ...opts,
},seed(2178))
const passive = state => act(state, {type:legalActions(state).canCheck ? 'check' : 'call'})
function through(state, street) {
  while (state.street !== street) state.actor === null ? advance(state) : passive(state)
  return state
}
const analyse = (state, level='hard', rng=seed(41)) => actionStrategy(state,state.actor,level,rng)
const noSample = () => assert.fail('这个局面应穷举')
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-8, a+' vs '+b)

// Independently enumerate every compatible holding against the easy level's
// uniform range. Both boards must exclude all cards visible on either board.
function riverShares(g) {
  const hero = g.players[g.actor].cards
  const boards = [g.board,g.board2].filter(Boolean)
  const deck = deckFor(g.mode).filter(c => !hero.includes(c) && !boards.some(b => b.includes(c)))
  const shares = boards.map(board => {
    const mine = score([...hero,...board],g.mode)
    let n=0, points=0
    for(let i=0;i<deck.length;i++) {
      for(let j=0;j<i;j++) {
        const rival = score([...board,deck[i],deck[j]],g.mode)
        n++
        points += mine>rival ? 1 : mine===rival ? .5 : 0
      }
    }
    assert.equal(n,g.mode==='short' ? 406 : 780)
    return points/n
  })
  const a = analyse(g,'easy',noSample)
  assert.equal(a.equityModel,'enumerated')
  near(a.equity,shares.reduce((x,y) => x+y,0)/boards.length)
  if (g.board2) shares.forEach((share,i) => near(a.boardEquities[i],share))
  for(const level of ['normal','hard']) {
    assert.notEqual(analyse(g,level,noSample).model,'river-solver')
  }
}

test('36 张牌只展示 81 类、630 组起手牌，短牌和双面牌均停用标准推弃求解', () => {
  const g = table('short',2,{startingStack:160})
  const grid = rangeFor(g,g.actor)
  assert.equal(grid.ranks,'AKQJT9876')
  assert.equal(grid.cells.length,81)
  assert.ok(grid.cells.every((c,i) => c.index===i && !/[2345]/.test(c.label)))
  assert.equal(grid.cells.reduce((sum,c) => sum+c.combos,0),630)
  near(Object.values(grid.mix).reduce((a,b) => a+b,0),1)
  assert.equal(analyse(g).model,'preflop')
  assert.equal(analyse(table('double',2,{startingStack:160})).model,'preflop')
  act(g,{type:'raise',to:160})
  const facing = analyse(g)
  assert.equal(facing.model,'showdown')
  assert.equal(facing.equityModel,'sampled')
})

test('短牌河牌排除 2 至 5，按 A6789 顺子及同花大于葫芦穷举 406 组', () => {
  const g = through(table('short'),'river')
  g.board = ['6h','7h','8s','9h','9s']
  g.players[g.actor].cards = ['Ah','Th']
  riverShares(g)
  near(analyse(g,'easy',noSample).equity,405/406)
  g.board = ['6h','7d','8s','9c','Jh']
  g.players[g.actor].cards = ['As','Kd']
  riverShares(g)
})

test('双面河牌穷举共用 780 组底牌，两面的明牌互相排除', () => {
  const g = through(table('double'),'river')
  g.board = ['6h','7h','8s','9h','9s']
  g.board2 = ['4c','5h','Ts','2h','Td']
  g.players[g.actor].cards = ['Ah','Th']
  riverShares(g)
})

test('双面主池和边池分别拆分，平局按座次派余筹，另一面独赢', () => {
  const g = through(table('double',3,{stacks:[45,21,45]}),'river')
  g.board = ['As','Ks','Qs','Js','Ts']
  g.board2 = ['Kh','Qh','Jh','9d','2c']
  g.players[0].cards = ['Ah','Th']
  act(g,{type:'raise',to:1})
  act(g,{type:'raise',to:25})
  const a = analyse(g)
  assert.equal(a.terminal,true)
  // Main 63 -> 32+31. Button gets 10 of the tied 32. Side 48 -> 24+24.
  near(a.boardEquities[0],22/56)
  near(a.boardEquities[1],1)
  near(a.equity,77/111)
  near(a.actions.find(x => x.action.type === 'call').ev,77-25)
})

test('转牌全下的两面河牌分支精确穷举，交换牌面后权益对称', () => {
  const g = through(table('double'),'turn')
  g.board = ['As','Ks','Qs','Js']
  g.board2 = ['4c','5c','6d','7s']
  g.players[0].cards = ['Ts','2h']
  act(g,{type:'raise',to:1980})
  const a = analyse(g,'hard',noSample)
  assert.equal(a.equityModel,'enumerated')
  near(a.boardEquities[0],1)
  assert.ok(a.boardEquities[1] < .85)
  const b = analyse({...g,board:g.board2,board2:g.board},'hard',noSample)
  near(b.equity,a.equity)
  near(b.boardEquities[0],a.boardEquities[1])
  near(b.boardEquities[1],a.boardEquities[0])
})

test('先共用转牌、封口后发两次河牌时，两次边际权益与单发精确结果一致', () => {
  for(const mode of ['classic','short','bomb']) {
    const g = through(table(mode),'turn')
    act(g,{type:'raise',to:legalActions(g).maxRaiseTo})
    const once = analyse(g,'hard',noSample)
    const twice = analyse({...g,runTwice:true},'hard',noSample)
    near(twice.boardEquities[0],once.equity)
    near(twice.boardEquities[1],once.equity)
    near(twice.equity,once.equity)
  }
})

test('多人双面翻牌抽样共用对手手牌，交换两面不改变合并权益', () => {
  const g = through(table('double',8),'flop')
  const a = analyse(g)
  const b = analyse({...g,board:g.board2,board2:g.board})
  assert.equal(a.equityModel,'sampled')
  assert.ok(a.futureCards>0)
  near(a.boardEquities[0],b.boardEquities[1])
  near(a.boardEquities[1],b.boardEquities[0])
  near(a.equity,b.equity)
})

test('实际抓头才改变开池尺度和最后行动权，炸弹底池没有翻牌前决策', () => {
  const g = table('cash',8,{straddle:true})
  const open = analyse(g)
  assert.equal(open.spot.raises,0)
  assert.equal(open.spot.voluntary,0)
  assert.equal(open.actions.find(x => x.action.type==='raise').action.to,100)
  while(g.actor!==g.straddler)passive(g)
  const last = analyse(g)
  assert.equal(last.spot.position,'STR')
  assert.ok(last.actions.some(x => x.action.type==='check'))
  const short = table('cash',4,{straddle:true,stacks:[200,200,200,30]})
  assert.equal(short.straddler,null)
  assert.equal(analyse(short).spot.straddled,false)
  const bomb = table('bomb',4,{straddle:true})
  assert.equal(rangeFor(bomb,bomb.actor),null)
  assert.equal(analyse(bomb).model,'estimate')
})

test('特殊模式不读取暗牌或牌堆，动作可执行，末圈只用于限圈玩法', () => {
  for(const mode of ['short','double','bomb','cash','hunter']) {
    const g = through(table(mode,8,{straddle:true,runTwice:true}),'flop')
    const policy = analyse(g)
    const hide = (obj,key) => Object.defineProperty(obj,key,{get(){assert.fail('读取了 '+key)}})
    for(const x of policy.actions) {
      assert.ok(Number.isFinite(x.ev) && x.probability>=0 && x.probability<=1)
      act(structuredClone(g),x.action)
    }
    hide(g,'deck')
    hide(g,'burns')
    for(const p of g.players)if(p.id!==g.actor)hide(p,'cards')
    assert.deepEqual(analyse(g),policy)
    Object.assign(g,{orbit:10,orbitLimit:10,pendingDealers:[]})
    assert.equal(finalHand(g),!['cash','hunter'].includes(mode))
  }
})
