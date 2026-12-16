import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initSquid, prepareSquid, awardSquid } from '../src/squid.js'

function table(stacks, bounty=1) {
  const game = { dealer:0,bigBlind:20,players:stacks.map((stack,id)=>({stack,id,out:false})) }
  initSquid(game,bounty)
  return game
}
function win(game,...winners) {
  game.result={pots:[{winners}],busted:[]}
  awardSquid(game)
  assert.equal(game.result.squid.delta.reduce((a,b)=>a+b,0),0)
  return game.result.squid
}

test('鱿鱼允许重复持有，发完才按只收取赏金，下一批按当前大盲定价',()=>{
  const g=table([1000,1000,1000,1000],2)
  const first=win(g,1)
  assert.deepEqual(first.delta,[0,0,0,0])
  g.bigBlind=30
  prepareSquid(g)
  win(g,1)
  assert.deepEqual(first.counts,[0,1,0,0])
  assert.equal(g.squid.unit,40)
  const last=win(g,3)
  assert.deepEqual(last.delta,[-120,160,-120,80])
  awardSquid(g)
  assert.deepEqual(g.players.map(p=>p.stack),[880,1160,880,1080])
  prepareSquid(g)
  assert.equal(g.squid.round,2)
  assert.equal(g.squid.unit,60)
  assert.deepEqual(g.squid.counts,[0,0,0,0])
  assert.deepEqual(last.counts,[0,2,0,1])
})

test('平分主池不发鱿鱼，独赢边池不额外领取',()=>{
  const g=table([100,100,100])
  g.result={pots:[{winners:[0,2]},{winners:[1]}]}
  awardSquid(g)
  assert.equal(g.result.squid.winner,null)
  assert.equal(g.squid.remaining,2)
  g.result={pots:[{winners:[0]},{winners:[1]}]}
  awardSquid(g)
  assert.deepEqual(g.squid.counts,[1,0,0])
})

test('短码付清后出局，余筹按份额分配，下一批跳过空座',()=>{
  const g=table([5,100,100,100])
  win(g,2)
  win(g,2)
  const last=win(g,3)
  assert.deepEqual(last.delta,[-5,-60,43,22])
  assert.deepEqual(g.result.busted,[0])
  g.players[0].out=true
  prepareSquid(g)
  assert.equal(g.squid.total,2)
  assert.ok(g.players.every(p=>p.stack>=0))
})

test('发完时已出局的持有人不收赏金，避免复活',()=>{
  const g=table([100,100,100,100])
  win(g,2)
  g.players[2].stack=0
  g.players[2].out=true
  win(g,1)
  const last=win(g,0)
  assert.deepEqual(last.delta,[20,20,0,-40])
  assert.equal(g.players[2].stack,0)
})
