import test from 'node:test'
import assert from 'node:assert/strict'
import { act, legalActions } from '../src/engine.js'
import { position } from '../src/metrics.js'
import { coachStrategy } from '../src/review.js'
import {
  trainingPresets, trainingTopics, trainingPositions, trainingState, trainingDecision, gradeTraining,
  trainingPlan, nextTraining, emptyTraining, recordTraining, saveTraining, loadTraining,
} from '../src/training.js'

const exercise = id => trainingPresets.find(p => p.id === id)
const base = exercise('flush-draw')

test('训练预设覆盖四个阶段、多人和单挑，全部是实际可行动的公开局面', () => {
  assert.ok(trainingPresets.length >= 8)
  assert.equal(new Set(trainingPresets.map(p => p.id)).size, trainingPresets.length)
  assert.equal(new Set(trainingPresets.map(p => p.street)).size, 4)
  assert.ok(trainingPresets.some(p => p.seats === 2))
  assert.ok(trainingPresets.some(p => p.seats >= 4))
  for (const p of trainingPresets) {
    const g = trainingState(p)
    assert.equal(g.actor, 0)
    assert.equal(g.players.length, p.seats)
    assert.equal(position(g), p.position)
    assert.deepEqual(g.players[0].cards, p.cards)
    assert.deepEqual(g.board, p.board)
    assert.ok(!('deck' in g || 'burns' in g))
    assert.ok(g.players.slice(1).every(q => q.cards.length === 0))
    assert.equal(g.pot, g.players.reduce((n, q) => n + q.committed, 0))
    const d = trainingDecision(p)
    const policy = coachStrategy(g)
    assert.equal(d.id, p.id)
    assert.equal(d.model, policy.model)
    assert.deepEqual(d.legal, legalActions(g))
    assert.deepEqual(d.actions.map(a => a.probability), policy.actions.map(a => a.probability))
    assert.ok(Math.abs(d.actions.reduce((n, a) => n + a.probability, 0) - 1) < 1e-8)
    for (const option of d.actions) {
      act(structuredClone(g), option.action)
      const result = gradeTraining(d, option.action)
      assert.ok(Number.isInteger(result.score) && result.score >= 0 && result.score <= 100)
      assert.equal(result.actualProbability, option.probability)
      assert.ok(result.reason.includes(p.lesson))
      if (d.model === 'preflop') assert.equal(result.lossBB, null)
      else assert.ok(Number.isFinite(result.lossBB))
    }
    assert.equal(gradeTraining(d, d.best).score, 100)
    assert.ok(!('score' in d || 'actual' in d))
  }
})

test('同一手牌对照不同位置、赔率，短筹码推弃和河牌求解均可训练', () => {
  const early = trainingDecision(exercise('early-ace'))
  const late = trainingDecision(exercise('button-ace'))
  assert.deepEqual(early.cards, late.cards)
  assert.equal(early.best.type, 'fold')
  assert.equal(late.best.type, 'raise')
  const small = trainingDecision(exercise('odds-small'))
  const big = trainingDecision(exercise('odds-large'))
  assert.equal(small.equityModel, 'enumerated')
  assert.equal(small.odds, 0.125)
  assert.equal(big.odds, 0.375)
  assert.equal(small.best.type, 'call')
  assert.equal(big.best.type, 'fold')
  assert.equal(trainingDecision(exercise('short-push')).model, 'push-fold')
  assert.equal(trainingDecision(exercise('river-nuts')).model, 'river-solver')
})

test('每种桌型与合法位置都可作答，包括首位过牌再面对下注、盲位补齐和短码全下', () => {
  for (let seats = 2; seats <= 8; seats++) {
    const positions = trainingPositions(seats)
    assert.equal(positions.length, seats)
    assert.equal(new Set(positions).size, seats)
    for (const pos of positions) {
      for (const board of [[], ['2h', '4d', '6s']]) {
        for (const facing of [0, 51, 200]) {
          const spec = { seats, position: pos, cards: ['As', 'Kc'], board, stack: 200, facing }
          const g = trainingState(spec)
          assert.equal(g.actor, 0)
          assert.equal(position(g), pos)
          const legal = legalActions(g)
          if (facing === 200) assert.equal(legal.canRaise, false)
          if (board.length) {
            assert.equal(g.pot, seats * 20 + facing)
            assert.equal(legal.callAmount, facing)
          }
          assert.equal(g.currentBet, Math.max(...g.players.map(p => p.bet)))
          assert.equal(g.pot, g.players.reduce((n, p) => n + p.committed, 0))
          act(g, { type: legal.canCheck ? 'check' : 'call' })
        }
      }
    }
  }
  const short = trainingState({ ...base, facing: 9, stack: 9 })
  assert.equal(legalActions(short).callAmount, 9)
  assert.equal(legalActions(short).canRaise, false)
})

test('自选牌面规范化，拦截重复、错街、牌数、位置、筹码和下注错误', () => {
  const parsed = trainingState({ ...base, cards: '10♥，AS', board: '2s3h 4♦' })
  assert.deepEqual(parsed.players[0].cards, ['Th', 'As'])
  assert.deepEqual(parsed.board, ['2s', '3h', '4d'])
  for (const changes of [
    { cards: ['As', 'As'] }, { cards: 'K♠ 3d' }, { cards: ['Tc', '10♣'] },
    { cards: ['Ad'] }, { board: ['2s','2s','3s'] }, { board: ['2s', '4s'] },
    { cards: '00 7h' }, { cards: new Array(2) }, { cards: ['Joker', '3s'] },
    { street: 'turn' }, { seats: 1 }, { seats: 9 }, { position: 'UTG' },
    { stack: 0 }, { pot: 1 }, { facing: -1 }, { facing: 13 }, { facing: 5000 }, { facing: 95.5 },
  ]) assert.throws(() => trainingState({ ...base, ...changes }), RangeError)
  assert.throws(() => trainingState({ ...exercise('early-ace'), facing: 30 }), /两个大盲/)
  assert.throws(() => trainingState({ ...exercise('early-ace'), stack: 20 }), /有效筹码/)
})

test('重试不改变场景，自定义金额未覆盖不按近邻估值，改过的预设不沿用旧解析', () => {
  const d = trainingDecision({ ...base, cards: ['Ah', '2s'] })
  assert.equal(d.id, 'custom')
  const before = structuredClone(d)
  const other = gradeTraining(d, { type: 'raise', to: 199 })
  assert.equal(other.score, null)
  assert.equal(other.actualProbability, null)
  assert.equal(other.lesson, '')
  assert.equal(gradeTraining(d, d.best).score, 100)
  assert.throws(() => gradeTraining(d, { type: 'check' }), RangeError)
  assert.deepEqual(d, before)
})

test('按街、薄弱主题和推荐列表筛选，随机轮换一遍后再出现重复题', () => {
  assert.equal(nextTraining({ street: 'flop', topic: '短筹码' }), null)
  for (const topic of trainingTopics) {
    const first = nextTraining({ topic }, () => 0)
    const second = nextTraining({ topic, exclude: first.id }, () => 0)
    assert.equal(first.topic, topic)
    assert.equal(second.topic, topic)
    assert.notEqual(first.id, second.id)
  }
  const ids = trainingPresets.filter(p => p.street === 'river').map(p => p.id)
  const visited = []
  for (let i = 0; i < ids.length; i++) visited.push(nextTraining({ ids, exclude: visited }, () => 0).id)
  assert.deepEqual(visited, ids)
  assert.notEqual(nextTraining({ ids, exclude: visited }, () => 0.9999).id, visited.at(-1))
})

test('教练使用本人实际机会数与错题标记，不读取对手或存档中的未来牌面，不修改比赛数据', () => {
  const marks = [{ street: 'river', score: 74 }, { street: 'river', score: 62 }]
  const hero = { hands: 80, vpip: 36, pfr: 11, threeBet: 0, threeBetOpp: 19, foldOpp: 50, folds: 40 }
  const s = { book: { career: { totals: [hero] } }, drills: [{ marks }] }
  Object.defineProperty(s.drills[0], 'hand', { get() { assert.fail('错题牌面') } })
  Object.defineProperty(s.book.career.totals, 1, { get() { assert.fail('对手数据') } })
  const plan = trainingPlan(s)
  const river = plan.find(row => row.topic === '诈唬捕捉')
  assert.match(river.evidence, /2 次河牌决策，平均 68 分/)
  assert.ok(plan.some(r => r.evidence.includes('19 次翻前再加注')))
  assert.ok(plan.some(r => r.evidence.includes('50 次')))
  for (const row of plan) {
    assert.ok(row.advice && row.title && row.presetIds.length)
    assert.equal(nextTraining({ ids: row.presetIds }).topic, row.topic)
  }
  assert.equal(hero.hands, 80)
  assert.equal(marks.length, 2)
  const fresh = trainingPlan({ book: { career: { totals: [{ hands: 2, vpip: 2, pfr: 0 }] } } })
  assert.ok(fresh.length >= 2 && fresh.every(row => row.evidence.includes('2 手实战')))
})

test('作答和重试只写独立训练统计，未评分单独计数，低分训练可产生专项推荐', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const store = new Map([['holdem.single.v1', '原存档']])
  const mock = { setItem: (key, v) => store.set(key, v), getItem: key => store.get(key) ?? null }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: mock })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old)
    else delete globalThis.localStorage
  })
  const p = loadTraining()
  assert.deepEqual(p, emptyTraining())
  const d = trainingDecision(exercise('odds-small'))
  for (let n = 0; n < 3; n++) recordTraining(p, gradeTraining(d, { type: 'fold' }))
  const short = trainingDecision(exercise('short-push'))
  recordTraining(p, gradeTraining(short, { type: 'call' }))
  recordTraining(p, gradeTraining(d, d.best))
  assert.equal(p.attempts, 5)
  assert.equal(p.scored, 4)
  assert.equal(p.correct, 1)
  assert.equal(p.byId['odds-small'].attempts, 4)
  assert.equal(p.byStreet.turn.scored, 4)
  assert.equal(p.byStreet.preflop.scored, 0)
  assert.ok(trainingPlan({}, p).some(r => r.evidence.includes('4 次有效作答')))
  assert.equal(saveTraining(p), true)
  assert.deepEqual(loadTraining(), p)
  assert.equal(store.get('holdem.single.v1'), '原存档')
  assert.ok(![...store.values()].some(text => text.includes('cards')))
  mock.getItem = () => '{"attempts": -1}'
  assert.deepEqual(loadTraining(), emptyTraining())
  mock.setItem = () => { throw new Error('存储已满') }
  assert.equal(saveTraining(p), false)
})
