import { act, advance } from './engine.js'
import { awardSquid } from './squid.js'
import { makeReads } from './adaptive.js'

// Input is a public snapshot, never the live engine. Index i means exactly
// history[0..i) has happened. Keep navigation metadata separate from the
// state passed to a solver so it cannot see even the next action.
export function replayEnd(hand) {
  return hand.history.length + Number(!!hand.result)
}

const decisions = new Set(['fold', 'check', 'call', 'bet', 'raise'])
export function heroDecisions(hand) {
  const indexes = []
  hand.history.forEach((action, i) => {
    if (action.player === 0 && decisions.has(action.type)) indexes.push(i)
  })
  return indexes
}

function requireValid(condition, message) {
  if (!condition) throw new RangeError('无法重放牌谱，' + message)
}

function visibleCards(cards, count, seen) {
  requireValid(Array.isArray(cards) && cards.length === count, '缺少已公开的牌')
  return cards.map(card => {
    requireValid(typeof card === 'string' && /^[2-9TJQKA][shdc]$/.test(card) && !seen.has(card), '牌面有误')
    seen.add(card)
    return card
  })
}

function opening(hand, seen) {
  const { dealer, sb, bb, smallBlind, bigBlind, ante, mode, orbit, orbitLimit, handNo } = hand
  const players = hand.players.map(({ id, name, startingStack: stack }, i) => {
    requireValid(id === i && Number.isSafeInteger(stack) && stack >= 0, '缺少手前筹码')
    return {
      id, name, stack, out: stack === 0, folded: false, allIn: false,
      cards: id === 0 && stack ? visibleCards(hand.players[0].cards, 2, seen) : [],
      committed: 0, bet: 0, lastFaced: null, lastAction: null,
    }
  })
  requireValid(sb !== bb && [dealer, sb, bb].every(id => players[id]?.stack > 0), '庄位或盲位有误')
  const state = {
    handNo, mode, orbit, orbitLimit, dealer, sb, bb, smallBlind, bigBlind, ante, players,
    actor: null, street: 'preflop', currentBet: 0, minRaise: bigBlind,
    pot: 0, board: [], history: [], result: null,
  }
  if (hand.reads) state.reads = makeReads(hand.reads)
  if (hand.startingPendingDealers) {
    state.startingPendingDealers = hand.startingPendingDealers.slice()
    state.pendingDealers = state.startingPendingDealers.slice()
  }
  if (mode === 'squid') {
    const fish = hand.startingSquid
    requireValid(fish?.counts?.length === players.length, '缺少手前鱿鱼状态')
    const { total, remaining, round, bounty, unit, counts } = fish
    state.squid = { total, remaining, round, bounty, unit, counts: counts.slice() }
  }
  return state
}

const inHand = p => !p.out && !p.folded

// Between streets nobody has acted yet. Once action starts, the live engine
// handles all subsequent turns, minimum raises and short all-ins.
function openBetting(state) {
  const live = state.players.filter(inHand)
  const active = live.filter(p => !p.allIn)
  if (active.length < 2) {
    state.currentBet = Math.max(...live.map(p => p.bet))
    state.actor = active.length && active[0].bet < state.currentBet ? active[0].id : null
    return
  }
  const pre = state.street === 'preflop'
  state.currentBet = pre ? state.bigBlind : 0
  const after = pre ? state.bb : state.dealer
  state.actor = (active.find(p => p.id > after) ?? active[0]).id
}

// Compute the posting order from opening stacks. Looking one record ahead
// to find the first voluntary action would leak the actual decision.
function forcedPosts({ players, ante, sb, bb, smallBlind, bigBlind }) {
  const posts = []
  if (ante) {
    for (const p of players) if (!p.out) posts.push(['ante', p.id, Math.min(ante, p.stack)])
  }
  for (const [type, id, blind] of [['sb', sb, smallBlind], ['bb', bb, bigBlind]]) {
    const amount = Math.min(blind, players[id].stack - ante)
    if (amount > 0) posts.push([type, id, amount])
  }
  return posts
}

function post(state, [type, player, amount]) {
  const p = state.players[player]
  p.stack -= amount
  p.committed += amount
  if (type !== 'ante') p.bet += amount
  p.allIn = p.stack === 0
  state.pot += amount
  state.currentBet = Math.max(state.currentBet, p.bet)
  const action = { street: 'preflop', type, player, amount, to: p.bet, allIn: p.allIn }
  if (type !== 'ante' || p.allIn) p.lastAction = action
  state.history.push(action)
}

function deal(state, action, seen) {
  const street = { preflop: 'flop', flop: 'turn', turn: 'river' }[state.street]
  requireValid(street && street === action.street && state.actor === null &&
    state.players.filter(inHand).length > 1, '发牌顺序有误')
  const cards = visibleCards(action.cards, street === 'flop' ? 3 : 1, seen)
  state.board.push(...cards)
  state.street = street
  state.history.push({ street, type: 'deal', cards })
  state.minRaise = state.bigBlind
  for (const p of state.players) {
    p.bet = 0
    p.lastFaced = p.lastAction = null
  }
  openBetting(state)
}

function settle(state, hand, seen) {
  const live = state.players.filter(inHand)
  const showdown = live.length > 1
  requireValid(hand.result?.showdown === showdown && state.actor === null &&
    (!showdown || state.street === 'river'), '尚未到达结算')
  if (showdown) {
    for (const p of live) {
      if (p.id !== 0) p.cards = visibleCards(hand.players[p.id].cards, 2, seen)
    }
  }
  // Only the settlement branch of advance() runs here. It needs neither a
  // shuffled deck nor guessed hole cards, even when there are side pots.
  advance(state)
  awardSquid(state)
  requireValid(state.result.payouts.every((n, i) => n === hand.result.payouts[i]), '结算金额不符')
}

export function replayAt(hand, index = 0) {
  const length = hand.history.length
  requireValid(Number.isInteger(index) && index >= 0 && index <= length + 1, '步骤超出范围')
  const seen = new Set()
  const state = opening(hand, seen)
  const posts = forcedPosts(state)
  for (let i = 0; i < index && i < length; i++) {
    const event = hand.history[i]
    if (i < posts.length) {
      post(state, posts[i])
      if (i + 1 === posts.length) openBetting(state)
    } else if (event.type === 'deal') {
      deal(state, event, seen)
      continue
    } else {
      requireValid(decisions.has(event.type) && state.actor === event.player, '行动顺序有误')
      act(state, { type: event.type === 'bet' ? 'raise' : event.type, to: event.to })
    }
    const actual = state.history[i]
    requireValid(Object.keys(actual).every(key => actual[key] === event[key]), '下注记录不符')
  }
  if (index > length) settle(state, hand, seen)
  return state
}
