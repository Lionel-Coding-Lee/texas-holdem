import { act, advance, replayRules } from './engine.js'
import { deckFor } from './evaluator.js'
import { awardSquid } from './squid.js'
import { initHunter, awardHunter } from './hunter.js'
import { initCash, settleCash } from './cash.js'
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

function visibleCards(cards, count, available) {
  requireValid(Array.isArray(cards) && cards.length === count, '缺少已公开的牌')
  return cards.map(card => {
    requireValid(available.delete(card), '牌面有误')
    return card
  })
}

function opening(hand, available) {
  const { dealer, sb, bb, smallBlind, bigBlind, ante, mode, orbit, orbitLimit, handNo } = hand
  const { runTwice = false, straddle = false, bombBB = 5 } = hand
  const players = hand.players.map(({ id, name, startingStack: stack }, i) => {
    requireValid(id === i && Number.isSafeInteger(stack) && stack >= 0, '缺少手前筹码')
    return {
      id, name, stack, out: stack === 0, folded: false, allIn: false,
      cards: id === 0 && stack ? visibleCards(hand.players[0].cards, 2, available) : [],
      committed: 0, bet: 0, lastFaced: null, lastAction: null,
    }
  })
  requireValid(sb !== bb && [dealer, sb, bb].every(id => players[id]?.stack > 0), '庄位或盲位有误')
  const state = {
    handNo, mode, orbit, orbitLimit, dealer, sb, bb, smallBlind, bigBlind, ante, players,
    runTwice, straddle, bombBB, straddler: null, board2: mode === 'double' ? [] : null, sharedCount: 0,
    actor: null, street: 'preflop', currentBet: 0, minRaise: bigBlind,
    pot: 0, board: [], history: [], result: null,
  }
  if (hand.reads) state.reads = makeReads(hand.reads)
  if (hand.startingPendingDealers) {
    state.startingPendingDealers = hand.startingPendingDealers.slice()
    state.pendingDealers = state.startingPendingDealers.slice()
  }
  if (mode === 'hunter') {
    requireValid(hand.startingHunter?.points?.length === players.length, '缺少手前悬赏积分')
    initHunter(state, hand.startingHunter.points)
  }
  if (mode === 'cash') initCash(state, hand.startingCash?.buyIns)
  if (mode === 'squid') {
    const fish = hand.startingSquid
    requireValid(fish?.counts?.length === players.length, '缺少手前鱿鱼状态')
    const { total, remaining, round, bounty, unit, counts } = fish
    state.squid = { total, remaining, round, bounty, unit, counts: counts.slice() }
  }
  return state
}

const inHand = p => !p.out && !p.folded

// Live play and replay use the same transitions. Rebuild the split from
// previous action, never from the final board or the stored shared count.
const { forcedPosts, post, openPreflop, dealSpec, dealStreet } = replayRules

function deal(state, action, available) {
  const { street, count, twice } = dealSpec(state)
  requireValid(street && street === action.street && state.actor === null &&
    state.players.filter(inHand).length > 1, '发牌顺序有误')
  requireValid(twice === ('cards2' in action), '公共牌面数有误')
  const cards = visibleCards(action.cards, count, available)
  const cards2 = twice ? visibleCards(action.cards2, count, available) : null
  dealStreet(state, cards, cards2)
}

function settle(state, hand, available) {
  const live = state.players.filter(inHand)
  const showdown = live.length > 1
  requireValid(hand.result?.showdown === showdown && state.actor === null &&
    (!showdown || state.street === 'river'), '尚未到达结算')
  if (showdown) {
    for (const p of live) {
      if (p.id !== 0) p.cards = visibleCards(hand.players[p.id].cards, 2, available)
    }
  }
  // Only the settlement branch of advance() runs here. It needs neither a
  // shuffled deck nor guessed hole cards, even when there are side pots.
  advance(state)
  awardSquid(state)
  awardHunter(state)
  if (state.cash) settleCash(state, hand)
  requireValid(state.result.payouts.every((n, i) => n === hand.result.payouts[i]), '结算金额不符')
}

export function replayAt(hand, index = 0) {
  const length = hand.history.length
  requireValid(Number.isInteger(index) && index >= 0 && index <= length + 1, '步骤超出范围')
  const available = new Set(deckFor(hand.mode))
  const state = opening(hand, available)
  const posts = forcedPosts(state)
  for (let i = 0; i < index && i < length; i++) {
    const event = hand.history[i]
    if (i < posts.length) {
      post(state, posts[i])
      if (i + 1 === posts.length) openPreflop(state)
    } else if (event.type === 'deal') {
      deal(state, event, available)
      continue
    } else {
      requireValid(decisions.has(event.type) && state.actor === event.player, '行动顺序有误')
      act(state, { type: event.type === 'bet' ? 'raise' : event.type, to: event.to })
    }
    const actual = state.history[i]
    requireValid(Object.keys(actual).every(key => actual[key] === event[key]), '下注记录不符')
  }
  if (index > length) settle(state, hand, available)
  return state
}
