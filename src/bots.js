import { legalActions } from './engine.js'
import { DECK, score } from './evaluator.js'
import { riverStrategy } from './river-solver.js'
import { handRank } from './preflop-hands.js'
import { preflopStrategy, preflopRange } from './preflop.js'
import { finalHand, nextStreetValue, rankPolicy, tableReads } from './adaptive.js'

const styles = [
  { name: '紧凶型', range: 0.83, aggression: 0.87, bluff: 0.12 },
  { name: '松跟型', range: 1.42, aggression: 0.36, bluff: 0.05 },
  { name: '均衡型', range: 1.00, aggression: 0.72, bluff: 0.15 },
  { name: '松凶型', range: 1.27, aggression: 0.94, bluff: 0.26 },
  { name: '谨慎型', range: 0.72, aggression: 0.61, bluff: 0.04 },
  { name: '灵活型', range: 1.10, aggression: 0.78, bluff: 0.21 },
  { name: '埋伏型', range: 0.94, aggression: 0.46, bluff: 0.13 },
]

function styleFor(seat) {
  return styles[(seat - 1) % styles.length] ?? styles[2]
}

export function botStyle(seat) {
  return styleFor(seat).name
}

const clamp = (v, low, high) => Math.min(high, Math.max(low, v))
const isRaise = a => a.type === 'raise' || a.type === 'bet'

function context(state, seat, level, rng) {
  const legal = legalActions(state)
  if (!legal || state.actor !== seat) throw new Error('未轮到该玩家行动')
  const me = state.players[seat]
  const opponents = state.players.filter(p => p.id !== seat && !p.out && !p.folded)
  const distance = id => (state.dealer - id + state.players.length) % state.players.length
  const live = opponents.filter(p => !p.allIn)
  const behind = live.filter(p => distance(p.id) < distance(seat)).length
  const effective = Math.min(me.bet + me.stack, Math.max(...opponents.map(p => p.bet + p.stack)))
  const cap = me.committed + legal.callAmount
  const pot = legal.callAmount + state.players.reduce((sum, p) => sum + Math.min(p.committed, cap), 0)
  const closes = !live.some(p => p.lastFaced === null || p.bet < state.currentBet)
  const terminal = closes && (!live.length || state.street === 'river' || me.stack === legal.callAmount)
  const bonus = squidValue(state, me, pot)
  return {
    state, me, opponents, legal, level, rng, behind, effective, cap, pot, terminal, bonus,
    ...tableReads(state, opponents, level, styleFor(seat)),
    blind: state.bigBlind, odds: legal.callAmount / pot,
  }
}

// Marginal value of an outright main-pot win. A first token also avoids a
// payment. Discount later settlement, short debtors and uncertain eliminations.
function squidValue(state, me, pot) {
  const q = state.squid
  if (!q?.remaining || (q.remaining > 1 && finalHand(state))) return 0
  const due = q.total * q.unit
  const protection = q.counts[me.id] ? 0 : Math.min(me.stack, due)
  const income = state.players.reduce((n, p) => n + (p !== me && !q.counts[p.id]
    ? Math.min(q.unit, p.stack / q.total) : 0), 0)
  const cap = pot * (q.counts[me.id] ? 0.35 : 0.75) / q.remaining ** 0.4
  return Math.min(0.6 * (income + protection) / q.remaining ** 0.7, cap)
}

function raiseTo(ctx, to) {
  const { legal, effective } = ctx
  const target = Math.min(effective, Math.round(to))
  return clamp(target, legal.minRaiseTo, legal.maxRaiseTo)
}

// A quantal response over candidate chip EVs. A style is a prior, not a
// separate coin flip overriding a clear value advantage. Near-equal lines mix.
function mix(ctx, passiveEV, raises, pure = false) {
  const { legal, level, style, pot } = ctx
  const trap = ctx.me.id === 7 && ctx.me.lastAction?.type === 'check'
  const facing = legal.canCall && ctx.state.history.some(a => a.street === ctx.state.street && isRaise(a))
  const aggression = !raises.length ? 0 : trap ? 0.8 :
    (0.11 + 0.76 * style.aggression) * (facing ? 0.70 : 1)
  const choices = []
  if (legal.canFold) choices.push({ action: { type: 'fold' }, ev: 0, prior: 1 - aggression })
  choices.push({ action: { type: legal.canCheck ? 'check' : 'call' }, ev: passiveEV, prior: 1 - aggression })
  for (const { to, ev } of raises) {
    choices.push({ action: { type: 'raise', to }, ev, prior: aggression / raises.length })
  }
  const best = Math.max(...choices.map(c => c.ev))
  const temperature = pot * (level === 'hard' ? 0.022 : level === 'easy' ? 0.085 : 0.045)
  const weights = choices.map(c => {
    const gap = (best - c.ev) / temperature
    return (pure && gap > 0) || gap > 8 ? 0 : c.prior * Math.exp(-gap)
  })
  const total = weights.reduce((sum, w) => sum + w, 0)
  return choices.map(({ action, ev }, i) => ({ action, ev, probability: weights[i] / total }))
}

// Infer ranges exclusively from public action. The wide tail keeps bluffs
// possible even after a large raise.
function readRange(player, ctx) {
  if (ctx.level === 'easy') return { width: 100, force: 0 }
  const read = ctx.reads[player.id]
  let width = 100, force = 0, raises = 0
  for (const a of ctx.state.history) {
    if (a.street === 'preflop') {
      if (isRaise(a)) raises++
      if (a.player !== player.id) continue
      if (isRaise(a)) {
        const change = raises > 1 ? 3 * read.reraise : 1.6 * read.open
        width = Math.min(raises > 1 ? 8 : 26, 6 + 105 * ctx.blind / a.to) * (1 + change)
      }
      if (a.type === 'call') width = Math.min(width, (raises > 1 ? 15 : raises ? 33 : 57) * (1 + read.loose))
    } else if (a.player === player.id) {
      if (isRaise(a)) force += a.street === ctx.state.street ? 1.2 : 0.65
      if (a.type === 'call') force += 0.45
    }
  }
  // Frequent pressure is weaker evidence of a premium holding.
  force *= 1 - 1.5 * read.aggression
  return { width: clamp(width, 3, 100), force: Math.min(2.5, force) * (ctx.level === 'hard' ? 1 : 0.73) }
}

function lineWeight(holding, boardScore, force) {
  if (!force) return 1
  const value = score(holding)
  const made = value >>> 20, shared = boardScore >>> 20
  const topPair = made === 1 && (value >>> 16 & 15) >= (boardScore >>> 16 & 15)
  const strength = made <= shared ? 0.22 : made === 1 ? (topPair ? 0.84 : 0.51) : 1
  return 0.05 + 0.95 * strength ** force
}

// A short all-in only contests the lower layers. Folded chips contribute at
// their real levels. Before action closes we approximate who will continue.
function potLayers({ opponents, state, cap, me }) {
  const levels = new Set([cap])
  for (const p of opponents) if (p.allIn && p.committed < cap) levels.add(p.committed)
  let prev = 0
  return [...levels].sort((a, b) => a - b).map(limit => {
    const amount = state.players.reduce((sum, p) =>
      sum + clamp((p === me ? cap : p.committed) - prev, 0, limit - prev), 0)
    const eligible = []
    opponents.forEach((p, i) => { if (!p.allIn || p.committed >= limit) eligible.push(i) })
    prev = limit
    return { amount, eligible }
  })
}

// Count returned chips including odd chips, and outright main-pot wins
// separately. Both sampled deals and exhaustive runouts use the same payout.
function equityCounter(ctx) {
  const layers = potLayers(ctx)
  const pos = id => (id - ctx.state.dealer + ctx.state.players.length - 1) % ctx.state.players.length
  const earlier = ctx.opponents.map(p => pos(p.id) < pos(ctx.me.id))
  let total = 0, won = 0, chips = 0, chop = true
  const turn = ctx.state.street === 'flop' || ctx.state.street === 'turn'
  const lookAhead = turn && !ctx.terminal && ctx.level !== 'easy' &&
    ctx.me.stack > ctx.legal.callAmount && !ctx.opponents.some(p => p.allIn)
  const groups = new Map()
  function count(hero, values, weight, card) {
    let payout = 0
    total += weight
    for (let i = 0; i < layers.length; i++) {
      const { amount, eligible } = layers[i]
      let tied = 1, ahead = 0
      for (const j of eligible) {
        if (values[j] > hero) { tied = 0; break }
        if (values[j] === hero) {
          tied++
          if (earlier[j]) ahead++
        }
      }
      if (tied !== eligible.length + 1) chop = false
      if (!tied) continue
      if (i === 0 && tied === 1) won += weight
      payout += Math.floor(amount / tied) + Number(ahead < amount % tied)
    }
    chips += weight * payout
    if (lookAhead && card) {
      let group = groups.get(card)
      if (!group) {
        group = { hands: 0, weight: 0, chips: 0 }
        groups.set(card, group)
      }
      group.hands++
      group.weight += weight
      group.chips += weight * payout
    }
  }
  function result() {
    const equity = clamp(chips / total / ctx.pot, 0, 1)
    // Small card buckets regress toward the unconditional equity to limit
    // overfitting the same simulation used to choose the next action.
    const next = Array.from(groups.values(), g => ({
      probability: g.weight / total,
      equity: (g.hands * g.chips / (g.weight * ctx.pot) + 12 * equity) / (g.hands + 12),
    }))
    return { equity, mainWin: won / total, chop, next }
  }
  return { count, result }
}

// Exactly 45 choose 2 = 990 legal villain pockets on the river. On the turn
// against a shove, also deal every possible river at the highest difficulty.
// Enumeration is exact conditional on our *estimated* opponent range.
function enumerate(ctx, deck, own, range, counter) {
  const { board } = ctx.state
  const boardValue = score(board)
  const opponent = [null, null, ...board]
  const hero = score(own)
  const values = [0]
  for (let i = 0; i < deck.length; i++) {
    for (let j = 0; j < i; j++) {
      opponent.length = board.length + 2
      opponent[0] = deck[i]
      opponent[1] = deck[j]
      const pre = handRank(deck[i], deck[j]) <= range.width ? 1 : 0.07
      const weight = pre * lineWeight(opponent, boardValue, range.force)
      if (board.length === 5) {
        values[0] = score(opponent)
        counter.count(hero, values, weight)
      } else {
        for (let k = 0; k < deck.length; k++) {
          if (k === i || k === j) continue
          own[6] = opponent[6] = deck[k]
          values[0] = score(opponent)
          counter.count(score(own), values, weight)
        }
      }
    }
  }
}

// Sample pocket cards without replacement. Bounded rejection ensures even a
// pathological RNG cannot hang the UI. Remove the larger index first.
function samplePocket(deck, n, range, rng, holding) {
  let i, j
  for (let attempt = 0; attempt < 16; attempt++) {
    i = Math.floor(rng() * n)
    j = Math.floor(rng() * (n - 1))
    if (j >= i) j++
    if (handRank(deck[i], deck[j]) <= range.width || rng() < 0.07) break
  }
  if (i < j) [i, j] = [j, i]
  holding[0] = deck[i]
  deck[i] = deck[n - 1]
  deck[n - 1] = holding[0]
  holding[1] = deck[j]
  deck[j] = deck[n - 2]
  deck[n - 2] = holding[1]
}

function equity(ctx) {
  const { me, opponents, state: { board }, level, rng, terminal } = ctx
  const own = [...me.cards, ...board]
  const deck = DECK.filter(c => !own.includes(c))
  const ranges = opponents.map(p => readRange(p, ctx))
  const counter = equityCounter(ctx)
  if (opponents.length === 1 && (board.length === 5 || (board.length === 4 && terminal && level === 'hard'))) {
    enumerate(ctx, deck, own, ranges[0], counter)
    return { ...counter.result(), equityModel: 'enumerated' }
  }
  const samples = (level === 'hard' ? 620 : level === 'easy' ? 85 : 270) * (terminal ? 4 : 1)
  const boardScore = board.length ? score(board) : 0
  const hands = opponents.map(() => [null, null, ...board])
  const values = opponents.map(() => 0)
  for (let trial = 0; trial < samples; trial++) {
    let n = deck.length, weight = 1
    for (let i = 0; i < hands.length; i++) {
      const hand = hands[i]
      hand.length = board.length + 2
      samplePocket(deck, n, ranges[i], rng, hand)
      n -= 2
      weight *= lineWeight(hand, boardScore, ranges[i].force)
    }
    for (let card = board.length + 2; card < 7; card++) {
      const k = Math.floor(rng() * n)
      own[card] = deck[k]
      deck[k] = deck[--n]
      deck[n] = own[card]
      for (const hand of hands) hand[card] = own[card]
    }
    for (let i = 0; i < hands.length; i++) values[i] = score(hands[i])
    counter.count(score(own), values, weight, own[board.length + 2])
  }
  return { ...counter.result(), equityModel: 'sampled' }
}

// For unsolved trees model one response: everyone folds, or one caller with
// a stronger-than-average holding. No assumption that the next street is free.
function raiseEV(ctx, result, to, passiveEV) {
  const { pot, state, legal, opponents, style, bonus } = ctx
  // The minimum legal bet can exceed the last opponent's stack. The
  // unmatched chips come back, so only the effective increment is at risk.
  const extra = Math.min(to, ctx.effective) - state.currentBet
  const live = opponents.filter(p => !p.allIn)
  let allFold = 1, meanFold = 0, chips = 0, callers = 0
  for (const p of live) {
    const match = Math.min(p.stack, to - p.bet)
    const price = match / (pot + extra + match)
    const fold = clamp(0.07 + 1.05 * price + ctx.reads[p.id].fold +
      (style.bluff - 0.15) * 0.35 - (legal.canCall ? 0.14 : 0), 0.03, 0.78)
    allFold *= fold
    meanFold += fold / live.length
    chips += (1 - fold) * match
    callers += 1 - fold
  }
  const take = live.length === opponents.length ? pot - legal.callAmount + bonus : passiveEV
  const reply = chips / callers
  const { equity, mainWin } = result
  const pressure = 0.33 + meanFold / (1 - meanFold) + (legal.canCall ? 0.22 : 0)
  const called = equity / (1 + pressure * (1 - equity))
  const room = ctx.effective - to
  const later = nextStreetValue(ctx, result.next, pot + extra + reply, room, pressure)
  const contested = called * (pot + extra + reply) - (legal.callAmount + extra) + mainWin * bonus + later
  return allFold * take + (1 - allFold) * contested
}

function cardStrategy(ctx) {
  const { state, me, terminal, level, legal, bonus, pot, behind } = ctx
  const result = equity(ctx)
  const { equity: share, mainWin, equityModel, chop } = result
  const base = { equity: share, equityModel, chop, futureCards: result.next.length,
    nextStreet: result.next.length ? (state.street === 'flop' ? 'turn' : 'river') : null }
  if (!chop && !state.squid && level !== 'easy' && state.street === 'river' &&
      ctx.opponents.length === 1 && legal.canRaise) {
    const solved = riverStrategy(state, me.id, level)
    if (solved?.actions.some(a => a.probability > 0)) {
      const mass = solved.actions.reduce((total, a) => total + a.probability, 0)
      const actions = solved.actions.map(({ type, to, ev, probability }) => ({
        action: type === 'raise' ? { type, to } : { type }, ev, probability: probability / mass,
      }))
      // The solver conditions its ranges on the observed river action too.
      // A closing check/call directly reveals that posterior pot share.
      const passive = actions.find(a => a.action.type === 'check' || a.action.type === 'call')
      if (terminal && passive) base.equity = clamp((passive.ev + legal.callAmount) / pot, 0, 1)
      return { ...base, model: 'river-solver', actions, iterations: solved.iterations,
        exploitabilityPercent: solved.exploitabilityPercent }
    }
  }
  // With no decision left, exact pot odds apply to the showdown distribution.
  // Otherwise discount equity we may not realise after another bet.
  const risk = terminal ? 0 : (0.04 + behind * 0.025) * (legal.canCall ? 1 : 0.45)
  const room = Math.max(0, ctx.effective - state.currentBet)
  const later = nextStreetValue(ctx, result.next, pot, room)
  const passiveEV = pot * share * (1 - risk) - legal.callAmount + bonus * mainWin + later
  const raises = []
  if (!chop && legal.canRaise && ctx.effective > state.currentBet) {
    const sizes = level === 'easy' ? [0.5, 1] : [1 / 3, 0.5, 0.75, 1]
    if (level === 'hard' && room > pot && room <= 2 * pot) sizes.push(room / pot)
    for (const size of sizes) {
      const to = raiseTo(ctx, state.currentBet + pot * size)
      if (!raises.some(r => r.to === to)) raises.push({ to, ev: raiseEV(ctx, result, to, passiveEV) })
    }
  }
  const pure = chop || (terminal && !legal.canRaise && level === 'hard')
  return { ...base, model: terminal && !legal.canRaise ? 'showdown' : 'estimate',
    actions: mix(ctx, passiveEV, raises, pure) }
}

// EVs are incremental chips, relative to folding now. The only hidden cards
// read are the acting seat's. A fixed RNG makes simulations reproducible.
export function actionStrategy(state, seatIndex, difficulty = 'normal', rng = Math.random) {
  const ctx = context(state, seatIndex, difficulty, rng)
  const base = (state.street === 'preflop' && preflopStrategy(ctx)) || cardStrategy(ctx)
  const strategy = rankPolicy(ctx, base)
  const ev = strategy.actions.reduce((sum, a) => sum + a.ev * a.probability, 0)
  return { nextStreet: null, futureCards: 0, rankAware: false, ...strategy, ev,
    terminal: ctx.terminal, bonus: ctx.bonus, finalHand: finalHand(state), readHands: ctx.readHands }
}

// Reference chart before ranking adjustments. No hole cards are consulted.
export function rangeFor(state, seatIndex, difficulty = 'hard') {
  if (state.street !== 'preflop' || state.actor !== seatIndex || seatIndex == null) return null
  return preflopRange(context(state, seatIndex, difficulty, Math.random))
}

export function chooseAction(state, seatIndex, difficulty = 'normal', rng = Math.random) {
  const { actions } = actionStrategy(state, seatIndex, difficulty, rng)
  let draw = rng()
  for (const choice of actions) {
    draw -= choice.probability
    if (draw < 0) return choice.action
  }
  return actions[actions.length - 1].action
}
