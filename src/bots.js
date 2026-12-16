import { legalActions } from './engine.js'
import { deckFor, score } from './evaluator.js'
import { riverStrategy } from './river-solver.js'
import { pocketRank, preflopStrategy, preflopRange } from './preflop.js'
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
        const blind = ctx.blind * (ctx.state.straddler == null ? 1 : 2)
        width = Math.min(raises > 1 ? 8 : 26, 6 + 105 * blind / a.to) * (1 + change)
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

function lineWeight(holding, boardScore, force, mode) {
  if (!force) return 1
  const value = score(holding, mode)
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

// As at actual settlement, split each layer before sharing a tied board.
// The first board gets any odd chip, then tied seats get odd chips in order.
function equityCounter(ctx, boards) {
  const layers = potLayers(ctx)
  const dual = boards.length === 2
  for (const layer of layers) {
    layer.shares = dual ? [Math.ceil(layer.amount/2), Math.floor(layer.amount/2)] : [layer.amount]
  }
  const pots = boards.map((_, b) => layers.reduce((sum, layer) => sum+layer.shares[b], 0))
  const totals = boards.map(() => 0)
  const pos = id => (id - ctx.state.dealer + ctx.state.players.length - 1) % ctx.state.players.length
  const earlier = ctx.opponents.map(p => pos(p.id) < pos(ctx.me.id))
  let total = 0, won = 0, chips = 0, chop = true
  const turn = ctx.state.street === 'flop' || ctx.state.street === 'turn'
  const lookAhead = turn && !ctx.terminal && ctx.level !== 'easy' &&
    ctx.me.stack > ctx.legal.callAmount && !ctx.opponents.some(p => p.allIn)
  const groups = new Map()
  function count(weight) {
    let payout = 0, soleWinner = true
    total += weight
    for (let b = 0; b < boards.length; b++) {
      const { hero, values } = boards[b]
      let returned = 0
      for (let i = 0; i < layers.length; i++) {
        const { shares, eligible } = layers[i]
        let tied = 1, ahead = 0
        for (const j of eligible) {
          if (values[j] > hero) { tied = 0; break }
          if (values[j] === hero) {
            tied++
            if (earlier[j]) ahead++
          }
        }
        if (tied !== eligible.length + 1) chop = false
        if (i === 0 && tied !== 1) soleWinner = false
        if (tied) returned += Math.floor(shares[b]/tied) + Number(ahead < shares[b]%tied)
      }
      totals[b] += weight * returned
      payout += returned
    }
    if (soleWinner) won += weight
    chips += weight * payout
    if (lookAhead) {
      // Bucket by the next *visible* card on each board. Never group by
      // opponent holdings, or by river cards before a turn decision.
      const next = ctx.state.board.length+2
      const key = boards[0].own[next] + (dual ? boards[1].own[next] : '')
      let group = groups.get(key)
      if (!group) {
        group = { hands: 0, weight: 0, chips: 0 }
        groups.set(key, group)
      }
      group.hands++
      group.weight += weight
      group.chips += weight * payout
    }
  }
  function result() {
    const equity = clamp(chips / total / ctx.pot, 0, 1)
    const next = Array.from(groups.values(), g => ({
      probability: g.weight / total,
      equity: (g.hands * g.chips / (g.weight * ctx.pot) + 12 * equity) / (g.hands + 12),
    }))
    const boardEquities = dual ? totals.map((v,b) => pots[b] ? clamp(v/total/pots[b],0,1) : 0) : null
    return { equity, boardEquities, mainWin: won/total, chop, next }
  }
  return { count, result }
}

// Both boards share all private cards. Apply a single likelihood to a
// holding, averaging its fit to the two public betting contexts.
function setHolding(boards, i, a, b, range, mode) {
  let weight = 0
  for (const run of boards) {
    const hand = run.hands[i]
    hand.length = run.known
    hand[0] = a
    hand[1] = b
    weight += lineWeight(hand, run.shared, range.force, mode)
  }
  return weight / boards.length
}

// Exact two-board turn enumeration against one opponent. Each hypothetical
// river gives a loss, tie, or win on each board. Pair the two histograms,
// subtracting uses of the same physical card, before applying pot rules.
function pairedRivers(boards, deck, i, j, weight, mode, counter) {
  const [first,second] = boards
  const a = [0,0,0], b = [0,0,0], same = Array(9).fill(0)
  function outcome(run,card) {
    run.own[6] = run.hands[0][6] = card
    return 1+Math.sign(score(run.own,mode)-score(run.hands[0],mode))
  }
  for (let k = 0; k < deck.length; k++) {
    if (k === i || k === j) continue
    const x = outcome(first,deck[k]), y = outcome(second,deck[k])
    a[x]++
    b[y]++
    same[x*3+y]++
  }
  first.values[0] = second.values[0] = 1
  for (let x = 0; x < 3; x++) {
    for (let y = 0; y < 3; y++) {
      const count = a[x]*b[y]-same[x*3+y]
      if (!count) continue
      first.hero = x
      second.hero = y
      counter.count(weight*count)
    }
  }
}

function enumerate(ctx, deck, boards, range, counter) {
  const { board, mode } = ctx.state
  if (board.length === 5) for (const run of boards) run.hero = score(run.own,mode)
  for (let i = 0; i < deck.length; i++) {
    for (let j = 0; j < i; j++) {
      const pre = pocketRank(deck[i],deck[j],mode) <= range.width ? 1 : .07
      const weight = pre * setHolding(boards,0,deck[i],deck[j],range,mode)
      if (board.length === 5) {
        for (const run of boards) run.values[0] = score(run.hands[0],mode)
        counter.count(weight)
      } else if (boards.length === 2) {
        pairedRivers(boards,deck,i,j,weight,mode,counter)
      } else {
        const run = boards[0]
        for (let k = 0; k < deck.length; k++) {
          if (k === i || k === j) continue
          run.own[6] = run.hands[0][6] = deck[k]
          run.hero = score(run.own,mode)
          run.values[0] = score(run.hands[0],mode)
          counter.count(weight)
        }
      }
    }
  }
}

// Remove the larger index first so the second pick cannot repeat it.
function samplePocket(deck, n, range, rng, mode) {
  let i, j
  for (let attempt = 0; attempt < 16; attempt++) {
    i = Math.floor(rng() * n)
    j = Math.floor(rng() * (n-1))
    if (j >= i) j++
    if (pocketRank(deck[i],deck[j],mode) <= range.width || rng() < .07) break
  }
  if (i < j) [i,j] = [j,i]
  const a = deck[i], b = deck[j]
  deck[i] = deck[n-1]
  deck[n-1] = a
  deck[j] = deck[n-2]
  deck[n-2] = b
}

function equity(ctx) {
  const { me, opponents, state, level, rng, terminal } = ctx
  const { board, mode } = state
  // Run-it-twice has one shared prefix until the final all-in closes action.
  // Evaluate that call exactly as the engine will deal it, without peeking.
  const twice = state.runTwice && terminal && board.length < 5 &&
    opponents.filter(p => !p.allIn).length + Number(me.stack > ctx.legal.callAmount) < 2
  const second = state.board2 ?? (twice ? board : null)
  const known = new Set([...me.cards, ...board, ...(second || [])])
  const deck = deckFor(mode).filter(card => !known.has(card))
  const boards = (second ? [board,second] : [board]).map(cards => ({
    own:[...me.cards,...cards], known:2+cards.length, shared:cards.length ? score(cards,mode) : 0,
    hands:opponents.map(() => [null,null,...cards]), values:opponents.map(() => 0), hero:0,
  }))
  const ranges = opponents.map(p => readRange(p, ctx))
  const counter = equityCounter(ctx,boards)
  if (opponents.length === 1 && (board.length === 5 || (board.length === 4 && terminal && level === 'hard'))) {
    enumerate(ctx,deck,boards,ranges[0],counter)
    return { ...counter.result(), equityModel:'enumerated' }
  }
  const samples = (level === 'hard' ? 620 : level === 'easy' ? 85 : 270) * (terminal ? 4 : 1)
  const missing = 5-board.length
  // Pair each sampled runout with its board swap. This gives both boards
  // identical sampling effort, while retaining one shared deck on each draw.
  const assignments = second && missing ? 2 : 1
  for (let trial = 0; trial < samples; trial += assignments) {
    let n = deck.length, weight = 1
    for (let i = 0; i < opponents.length; i++) {
      samplePocket(deck,n,ranges[i],rng,mode)
      n -= 2
      weight *= setHolding(boards,i,deck[n+1],deck[n],ranges[i],mode)
    }
    for (let i = 0; i < boards.length*missing; i++) {
      const k = Math.floor(rng()*n), card = deck[k]
      deck[k] = deck[--n]
      deck[n] = card
    }
    for (let swap = 0; swap < assignments; swap++) {
      for (let b = 0; b < boards.length; b++) {
        const run = boards[b]
        const end = n + (boards.length-(b^swap))*missing
        for (let i = 0; i < missing; i++) {
          const value = deck[end-1-i]
          run.own[run.known+i] = value
          for (const hand of run.hands) hand[run.known+i] = value
        }
        run.hero = score(run.own,mode)
        for (let i = 0; i < opponents.length; i++) run.values[i] = score(run.hands[i],mode)
      }
      counter.count(weight)
    }
  }
  return { ...counter.result(), equityModel:'sampled' }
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
  if (result.boardEquities) base.boardEquities = result.boardEquities
  const ordinary = state.mode !== 'short' && state.mode !== 'bomb' && !state.board2
  if (ordinary && !chop && !state.squid && level !== 'easy' && state.street === 'river' &&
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
