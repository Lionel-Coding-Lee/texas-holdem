import test from 'node:test'
import assert from 'node:assert/strict'
import { act } from '../src/engine.js'
import { newSession, step, startNext, snapshot } from '../src/session.js'
import { assess, matchReview } from '../src/study.js'
import { heroDecisions, replayAt } from '../src/replay.js'
import { reviewDecision, gradeAction } from '../src/review.js'

test('完成一手即评分，错题可跨场重试，调整选择不会修改正式成绩',()=>{
  const s=newSession()
  s.game.players[0].cards=['Ah','Ad']
  while(s.game.actor!==null) act(s.game,{type:'fold'})
  step(s)
  assert.equal(s.drills.length,1)
  assert.equal(s.drills[0].hand.players.filter(p=>p.cards.length).length,1)
  assert.equal(matchReview(s).total,1)
  assert.equal(matchReview(s).evCount,0)
  const previous=structuredClone(s)
  assess(s,snapshot(s.game))
  assert.deepEqual(previous,s)
  const next=newSession({},s.prefs,s)
  const item=next.drills[0], index=item.marks[0].index
  assert.equal(index,heroDecisions(item.hand)[0])
  const before=structuredClone(next)
  const point=reviewDecision(item.hand,index)
  assert.equal(gradeAction(point,point.best).score,100)
  assert.equal(replayAt(item.hand,index).actor,0)
  assert.deepEqual(before,next)
  assert.equal(matchReview(next).total,0)
})

test('长场报告覆盖已过期的牌局，低分牌谱存储有界',()=>{
  const s=newSession({mode:'knockout',seats:2,startingStack:5000})
  for (let i=0;i<84;i++) {
    if(i) startNext(s)
    s.game.players[0].cards=['Ah','Ad']
    while(s.game.actor!==null) act(s.game,{type:'fold'})
    step(s)
  }
  assert.equal(s.drills.length,32)
  assert.equal(s.past.length,40)
  const report=matchReview(s)
  assert.equal(report.hands,42)
  assert.equal(report.scored,42)
  assert.equal(report.mistakes.length,42)
  assert.equal(report.lossBB,null)
  assert.equal(report.byStreet.flop.score,null)
})
