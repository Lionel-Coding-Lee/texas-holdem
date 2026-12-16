import { legalActions } from './engine.js'
import { DECK, score } from './evaluator.js'
import { riverStrategy } from './river-solver.js'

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

// Approximate starting-hand order for a short-handed table. Suited hands above
// the diagonal, offsuit below it. Smaller numbers enter tighter ranges.
const startingHands = [
  //  A   K   Q   J   T   9   8   7   6   5   4   3   2
  [   1,  3,  5,  7,  9, 15, 18, 20, 23, 16, 19, 22, 24 ],
  [   4,  1,  6,  9, 12, 20, 28, 31, 35, 38, 42, 45, 48 ],
  [   8, 11,  2, 10, 14, 23, 32, 40, 45, 49, 53, 57, 61 ],
  [  12, 17, 19,  3, 13, 21, 31, 42, 50, 55, 59, 63, 66 ],
  [  16, 22, 25, 24,  6, 17, 27, 38, 49, 59, 63, 67, 70 ],
  [  26, 33, 39, 37, 32,  8, 20, 30, 42, 55, 66, 70, 73 ],
  [  29, 46, 51, 49, 45, 41, 11, 23, 33, 46, 58, 69, 76 ],
  [  33, 52, 61, 62, 57, 54, 48, 14, 26, 37, 49, 62, 74 ],
  [  37, 56, 68, 74, 70, 66, 60, 54, 18, 29, 40, 52, 65 ],
  [  34, 60, 72, 79, 82, 78, 73, 67, 58, 21, 32, 43, 55 ],
  [  40, 64, 75, 83, 87, 90, 85, 80, 71, 65, 24, 41, 54 ],
  [  44, 68, 79, 86, 91, 94, 95, 91, 84, 78, 74, 27, 60 ],
  [  48, 71, 82, 89, 93, 96, 99,100, 97, 92, 87, 83, 30 ],
]
const ranks = 'AKQJT98765432'
function handRank(a, b) {
  const x = ranks.indexOf(a[0]), y = ranks.indexOf(b[0])
  const high = Math.min(x, y), low = Math.max(x, y)
  return a[1] === b[1] ? startingHands[high][low] : startingHands[low][high]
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
    style: styleFor(seat), blind: state.bigBlind, odds: legal.callAmount / pot,
  }
}

// Marginal value of an outright main-pot win. A first token also avoids a
// payment. Discount later settlement, short debtors and uncertain eliminations.
function squidValue(state, me, pot) {
  const q = state.squid
  if (!q?.remaining) return 0
  const due = q.total * q.unit
  const protection = q.counts[me.id] ? 0 : Math.min(me.stack, due)
  const income = state.players.reduce((n, p) => n + (p !== me && !q.counts[p.id]
    ? Math.min(q.unit, p.stack / q.total) : 0), 0)
  const cap = pot * (q.counts[me.id] ? 0.35 : 0.75) / q.remaining ** 0.4
  return Math.min(0.6 * (income + protection) / q.remaining ** 0.7, cap)
}

function raiseTo(ctx, to) {
  const { legal, blind, effective } = ctx
  const unit = Math.max(1, Math.round(blind / 4))
  const target = to >= 0.55 * effective ? effective : Math.round(to / unit) * unit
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

// Positions and pressure give break-even ranges, not showdown equity. Map the
// signed distance from each boundary to an approximate fraction of the pot.
// All-in calls bypass this chart and simulate cards to showdown instead.
function preflop(ctx) {
  const { state, me, legal, style, blind, effective, odds, behind, level, pot, bonus } = ctx
  const rank = handRank(...me.cards)
  const raises = state.history.filter(isRaise)
  const headsUp = state.players.filter(p => !p.out).length === 2
  const depth = effective / blind
  const personality = headsUp ? (1 + style.range) / 2 : style.range
  const range = personality * (level === 'easy' ? 1.26 : 1)
  let cutoff, attack, size
  if (!raises.length) {
    const limpers = state.history.filter(a => a.type === 'call').length
    const opening = headsUp ? 75 : me.id === state.sb ? 48 : 45 * 0.78 ** behind
    const steal = me.id === 6 && !behind && !limpers ? 1.22 : 1
    cutoff = (opening + Math.min(3, limpers) * 3) * range * steal
    attack = (legal.canCheck ? 19 : opening / (1 + 0.18 * limpers)) * range * steal
    size = depth <= 11 ? effective : (2.5 + limpers + (behind > 1 ? 0.5 : 0)) * blind
  } else {
    const pressure = Math.min(effective, state.currentBet) / blind
    const discount = clamp(0.30 / odds, 0.8, 2.1)
    const steal = raises[0].player === state.dealer || raises[0].player === state.sb
    let position = behind === 0 ? 1.18 : 1
    if (raises.length > 1) position *= headsUp ? 1.55 : 0.82
    else if (me.id === state.bb) position = headsUp ? 2.55 : steal ? 1.8 : 1.45
    position = 1 + (position - 1) * Math.min(1, 7 / pressure)
    cutoff = (2 + 49 / pressure ** 0.8) * range * discount * position
    attack = Math.min(9, cutoff * 0.33)
    const last = state.history.indexOf(raises[raises.length - 1])
    const callers = state.history.slice(last + 1).filter(a => a.type === 'call').length
    size = state.currentBet * ((behind ? 3.25 : 2.75) + callers)
    if (depth <= 14 || size > effective * 0.38) size = effective
  }
  const fair = 1 / (ctx.opponents.length + 1)
  const share = legal.canCheck ? fair * (1.45 - rank / 100)
    : clamp(odds + 0.32 * (1 - rank / Math.max(4, cutoff)), Math.min(0.12, fair), 0.85)
  const passiveEV = (share - odds) * pot + share * bonus
  const options = []
  if (legal.canRaise && effective > state.currentBet) {
    const to = raiseTo(ctx, size)
    const blocker = raises.length === 1 && me.cards.some(c => c[0] === 'A')
    const edge = clamp(0.18 * (1 - rank / Math.max(3, attack)), blocker ? -0.12 : -0.40, 0.18)
    options.push({ to, ev: Math.max(me.bet - to, passiveEV + pot * edge + bonus * 0.05) })
  }
  return { model: 'preflop', equityModel: 'chart', equity: null, actions: mix(ctx, passiveEV, options) }
}

// Infer ranges exclusively from public action. The wide tail keeps bluffs
// possible even after a large raise.
function readRange(player, ctx) {
  if (ctx.level === 'easy') return { width: 100, force: 0 }
  let width = 100, force = 0, raises = 0
  for (const a of ctx.state.history) {
    if (a.street === 'preflop') {
      if (isRaise(a)) raises++
      if (a.player !== player.id) continue
      if (isRaise(a)) width = Math.min(raises > 1 ? 8 : 26, 6 + 105 * ctx.blind / a.to)
      if (a.type === 'call') width = Math.min(width, raises > 1 ? 15 : raises ? 33 : 57)
    } else if (a.player === player.id) {
      if (isRaise(a)) force += a.street === ctx.state.street ? 1.2 : 0.65
      if (a.type === 'call') force += 0.45
    }
  }
  return { width, force: Math.min(2.5, force) * (ctx.level === 'hard' ? 1 : 0.73) }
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
  function count(hero, values, weight) {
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
      chips += weight * (Math.floor(amount / tied) + Number(ahead < amount % tied))
    }
  }
  return { count, result: () => ({
    equity: clamp(chips / total / ctx.pot, 0, 1), mainWin: won / total, chop,
  }) }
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
    counter.count(score(own), values, weight)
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
  const fraction = extra / pot
  const live = opponents.filter(p => !p.allIn)
  const fold = clamp(0.09 + 0.72 * fraction / (1 + fraction) +
    (style.bluff - 0.15) * 0.55 - (legal.canCall ? 0.16 : 0), 0.04, 0.65)
  const allFold = fold ** live.length
  const take = live.length === opponents.length ? pot - legal.callAmount + bonus : passiveEV
  const reply = live.reduce((sum, p) => sum + Math.min(p.stack, to - p.bet), 0) / live.length
  const { equity, mainWin } = result
  const pressure = 0.33 + fold / (1 - fold) + (legal.canCall ? 0.22 : 0)
  const called = equity / (1 + pressure * (1 - equity))
  const contested = called * (pot + extra + reply) - (legal.callAmount + extra) + mainWin * bonus
  return allFold * take + (1 - allFold) * contested
}

function cardStrategy(ctx) {
  const { state, me, terminal, level, legal, bonus, pot, behind } = ctx
  const result = equity(ctx)
  const { equity: share, mainWin, equityModel, chop } = result
  const base = { equity: share, equityModel }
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
  const passiveEV = pot * share * (1 - risk) - legal.callAmount + bonus * mainWin
  const raises = []
  if (!chop && legal.canRaise && ctx.effective > state.currentBet) {
    const sizes = legal.canCall ? [0.55, 0.95] : [0.40, 0.82]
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
  const strategy = !ctx.terminal && state.street === 'preflop' ? preflop(ctx) : cardStrategy(ctx)
  const ev = strategy.actions.reduce((sum, a) => sum + a.ev * a.probability, 0)
  return { ...strategy, ev, terminal: ctx.terminal, bonus: ctx.bonus }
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
