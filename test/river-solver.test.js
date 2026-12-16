import assert from 'node:assert/strict'
import test from 'node:test'
import { act, advance, createGame, legalActions } from '../src/engine.js'
import { riverStrategy } from '../src/river-solver.js'

function river(stacks = [2000, 2000]) {
  const state = createGame({ names: stacks.map((_, i) => String(i)), stacks }, () => 0.2)
  while (state.street !== 'river') {
    if (state.actor === null) advance(state)
    else act(state, {type: legalActions(state).canCheck ? 'check' : 'call'})
  }
  state.board = ['As','Ks','Qs','Js','3h']
  state.players[0].cards = ['Kc','6h']
  state.players[1].cards = ['Ts','9h']
  return state
}

function verify(state, difficulty = 'normal') {
  const policy = riverStrategy(state, state.actor, difficulty)
  assert.ok(policy)
  assert.ok(policy.iterations > 0)
  assert.ok(Number.isFinite(policy.exploitabilityPercent))
  assert.ok(Math.abs(policy.actions.reduce((p, a) => p + a.probability, 0) - 1) < 1e-6)
  assert.equal(policy.ev, policy.actions.reduce((v, a) => v + a.ev * a.probability, 0))
  for (const action of policy.actions) {
    assert.ok(action.probability >= 0 && action.probability <= 1)
    assert.ok(Number.isFinite(action.ev))
    if (action.type === 'fold') assert.equal(action.ev, 0)
    act(structuredClone(state), action)
  }
  return policy
}

test('限制在普通、挑战难度的可加注双人河牌，额外全下者和鱿鱼奖金不纳入求解', () => {
  for (const s of [createGame({}), river([2000,2000,2000]), river([2000,2000,20])]) {
    assert.equal(riverStrategy(s, s.actor), null)
  }
  const s = river()
  assert.equal(riverStrategy(s, s.actor, 'easy'), null)
  assert.equal(riverStrategy(s, 0), null)
  assert.equal(riverStrategy({...s, squid:{}}, s.actor), null)
  act(s, {type:'raise', to:legalActions(s).maxRaiseTo})
  assert.equal(riverStrategy(s, s.actor), null)
})

test('按组合计算的策略有真实混合频率，挑战难度扩充下注树和迭代次数', () => {
  const s = river()
  const normal = verify(s), hard = verify(s, 'hard')
  assert.equal(normal.actions.length, 2)
  assert.equal(hard.actions.length, 3)
  assert.ok(normal.actions.every(a => a.probability > 0.05))
  assert.ok(hard.iterations > normal.iterations)
  assert.ok(hard.exploitabilityPercent < 2)
})

test('不读取或篡改对手、弃牌玩家、牌堆及烧牌的私有信息', () => {
  const s = river([2000,2000,2000])
  act(s, {type:'raise', to:67})
  act(s, {type:'fold'})
  const before = structuredClone(s)
  const policy = verify(s)
  assert.deepEqual(s, before)
  const deny = (obj, key) => Object.defineProperty(obj, key, {
    get() { assert.fail('试图读取私有数据 ' + key) },
  })
  for (const p of s.players) if (p.id !== s.actor) deny(p, 'cards')
  deny(s, 'deck')
  deny(s, 'burns')
  assert.deepEqual(riverStrategy(s, s.actor), policy)
})

test('跟注 EV 从当前决策计算，含过牌后奇数下注、再加注及多次反加', () => {
  const s = river()
  act(s, {type:'check'})
  for (const to of [73, 150, 250]) {
    act(s, {type:'raise', to})
    // Put the sole possible royal flush in the acting player's hand.
    s.players[s.actor].cards = ['Ts','9h']
    s.players[1 - s.actor].cards = ['Kc','6h']
    const {actions} = verify(s)
    const call = actions.find(a => a.type === 'call')
    assert.ok(Math.abs(call.ev - s.pot) < 1e-5)
    assert.ok(actions.find(a => a.type === 'fold').probability < 0.01)
  }
})

test('公共牌同为皇家同花顺时跟注只取回新增筹码与原底池的一半', () => {
  const s = river()
  s.board[4] = 'Ts'
  s.players[1].cards = ['6c','9h']
  const half = s.pot / 2
  act(s, {type:'raise', to:75})
  const {actions} = verify(s)
  assert.ok(Math.abs(actions.find(a => a.type === 'call').ev - half) < 1e-6)
})

test('有效筹码小于最小下注时映射回合法的短码全下或最小下注', () => {
  for (const stacks of [[25,2000],[2000,25]]) {
    const s = river(stacks)
    const {actions} = verify(s, 'hard')
    assert.equal(actions.find(a => a.type === 'raise').to, legalActions(s).minRaiseTo)
  }
})
