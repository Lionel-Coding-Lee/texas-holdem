import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newSession, step, startNext, ended} from '../src/session.js'
import {act} from '../src/engine.js'
import {restoreBook, trackSettled} from '../src/career.js'

function foldAround(s) {
  while(s.game.actor!==null) act(s.game,{type:'fold'})
  step(s)
}

test('结算只计一次，重开不会把未结束的最后一手记入历史',()=>{
  const s=newSession({seats:2,smallBlind:5,ante:1})
  foldAround(s)
  const before=structuredClone(s.book)
  trackSettled(s,s.game)
  assert.deepEqual(s.book,before)
  startNext(s)
  const next=newSession({seats:2,smallBlind:10},s.prefs,s)
  assert.equal(next.book.career.matches[0].rank,null)
  assert.equal(next.book.table[0].hands,0)
  foldAround(next)
  const {totals,matches,positions,starting}=next.book.career
  assert.equal(totals[0].hands,2)
  assert.equal(totals[0].net,-16)
  assert.equal(totals[0].bb,-1.1)
  assert.equal(positions.BTN.hands,2)
  assert.equal(Object.values(starting).reduce((n,h)=>n+h.net,0),-16)
  assert.equal(matches.length,1)
  assert.deepEqual(s.book,before)
})

test('完赛后保存排名，连续重新开局不重复计数',()=>{
  const s=newSession({seats:3,orbitLimit:1})
  do {foldAround(s)} while(startNext(s))
  assert.ok(ended(s.game))
  assert.equal(s.book.career.matches[0].rank,1)
  assert.equal(s.book.career.titles,1)
  const next=newSession({},s.prefs,s)
  assert.deepEqual(next.book.career,s.book.career)
  const again=newSession({},s.prefs,next)
  assert.deepEqual(again.book.career,next.book.career)
})

test('旧版已结算快照能回填职业统计并正确折算鱿鱼奖金',()=>{
  const s=newSession({mode:'squid',seats:4,bounty:2})
  for(let i=0;i<9;i++){
    if(i)startNext(s)
    foldAround(s)
  }
  const original=s.book.career
  delete s.book
  restoreBook(s,null)
  assert.deepEqual(s.book.career,original)
  assert.equal(s.book.through,9)
  assert.equal(original.totals.reduce((n,m)=>n+m.net,0),0)
  const clone=structuredClone(s.book)
  restoreBook(s,null)
  assert.deepEqual(s.book,clone)
})

test('对局中断历史和累计净赢曲线有上限，统计总量完整',()=>{
  let s=newSession({seats:2})
  for (let i=0;i<110;i++){
    foldAround(s)
    startNext(s)
    foldAround(s)
    s=newSession({seats:2},s.prefs,s)
  }
  const c=s.book.career
  assert.equal(c.matches.length,100)
  assert.equal(c.trend.length,200)
  assert.equal(c.totals[0].hands,220)
  assert.equal(c.totals[0].net,0)
  assert.equal(c.finished,0)
})
