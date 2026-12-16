// Frozen-at-deal public counters. No winnings, revealed cards or current-hand
// state need to be retained for opponent modelling.
const fields = ['hands', 'vpip', 'pfr', 'threeBet', 'threeBetOpp', 'aggressive', 'calls',
  'folds', 'foldOpp', 'cbet', 'cbetOpp', 'sawFlop', 'showdown', 'wonShowdown']
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0
const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
export function makeReads(metrics = []) {
  return metrics.map(m => Object.fromEntries(fields.map(key => [key, count(m?.[key])])))
}

// Posterior deviation from the population prior. Each statistic is shrunk
// using its own opportunity count; two three-bets are not two hundred trials.
function deviation(events, opportunities, prior, strength) {
  const n = count(opportunities)
  if (n < 5 || !Number.isSafeInteger(events) || events < 0 || events > n) return 0
  return (events - prior * n) / (strength + n)
}

const neutral = Object.freeze({ hands: 0, loose: 0, open: 0, reraise: 0, fold: 0, aggression: 0 })

export function opponentRead(m, seats, level = 'hard') {
  if (count(m?.hands) < 10 || level === 'easy') return neutral
  const k = level === 'hard' ? 1 : 0.65
  const short = seats === 2
  const loose = deviation(m.vpip, m.hands, short ? 0.58 : 0.27, 48)
  const open = deviation(m.pfr, m.hands, short ? 0.34 : 0.16, 48)
  const reraise = deviation(m.threeBet, m.threeBetOpp, 0.09, 32)
  const aggression = deviation(m.aggressive, count(m.aggressive) + count(m.calls), 0.64, 30)
  const cbet = deviation(m.cbet, m.cbetOpp, 0.58, 24)
  const fold = deviation(m.folds, m.foldOpp, 0.43, 30)
  const wtsd = deviation(m.showdown, m.sawFlop, 0.36, 36)
  const wsd = deviation(m.wonShowdown, m.showdown, 0.5, 48)
  return {
    hands: m.hands,
    loose: k * clamp(loose, -0.21, 0.36),
    open: k * clamp(open, -0.16, 0.25),
    reraise: k * clamp(reraise, -0.09, 0.16),
    fold: k * clamp(0.66 * fold - 0.27 * wtsd - 0.12 * loose, -0.25, 0.25),
    aggression: k * clamp(0.55 * aggression + 0.32 * cbet - 0.12 * wsd, -0.25, 0.25),
  }
}

export function tableReads(state, opponents, level, style) {
  const seats = state.players.filter(p => !p.out).length
  const reads = []
  let readHands = 0, fold = 0, aggression = 0
  for (const p of opponents) {
    const r = opponentRead(state.reads?.[p.id], seats, level)
    reads[p.id] = r
    readHands += r.hands
    fold += r.fold / opponents.length
    aggression += r.aggression / opponents.length
  }
  const raises = state.history.filter(a => a.street === 'preflop' && a.type === 'raise')
  const opener = reads[raises[raises.length - 1]?.player]
  const width = raises.length > 1 ? 2 * (opener?.reraise ?? 0) : (opener?.open ?? 0)
  // Fight back more against loose opens, and steal more often against a
  // table that gives up frequently. The seat's own style remains its prior.
  const adjusted = {
    ...style,
    range: style.range * clamp(1 + width + 0.38 * fold, 0.8, 1.25),
    aggression: clamp(style.aggression + 0.24 * fold + 0.15 * width, 0.22, 0.96),
    bluff: clamp(style.bluff + 0.33 * fold, 0.02, 0.36),
  }
  return { reads, readHands, fold, aggression, style: adjusted }
}

function finalOrbit(g) {
  return ['classic','squid','bomb','short','double'].includes(g.mode) && g.orbitLimit > 0 &&
    g.orbit === g.orbitLimit && Array.isArray(g.pendingDealers)
}

export function finalHand(g) {
  return finalOrbit(g) && g.pendingDealers.length === 0
}

// Approximate the next street after a check/call or a bet is called. Each
// bucket groups hidden runouts by ONLY the next exposed card. The agent can
// react to that card, not to the opponent's hole cards or the final runout.
export function nextStreetValue(ctx, buckets, pot, room, pressure = 0) {
  if (!buckets?.length || room <= 0) return 0
  const n = ctx.opponents.length
  const size = f => Math.min(room, Math.max(ctx.blind ?? 1, Math.round(pot * f)))
  const sizes = [size(0.4), size(0.85)]
  const leads = clamp(0.39 + ctx.aggression + 0.04 * (n - 1), 0.16, 0.78)
  const wager = size(0.63)
  const betValue = (share, size) => {
    const fold = clamp(0.12 + 0.64 * size / (pot + size) + ctx.fold, 0.05, 0.75)
    const allFold = fold ** n
    const called = share / (1 + (0.44 + fold / (1 - fold)) * (1 - share))
    return allFold * pot + (1 - allFold) * (called * (pot + 2 * size) - size)
  }
  let change = 0
  for (const b of buckets) {
    const q = b.equity / (1 + pressure * (1 - b.equity))
    // A bettor represents a stronger range. Preserve the total equity across
    // their betting and checking branches. Fold to a bet if calling loses EV.
    const qBet = Math.max((q + leads - 1) / leads, q / (1 + (0.9 - ctx.aggression) * (1 - q)))
    const checked = (q - leads * qBet) / (1 - leads)
    const response = Math.max(0, (pot + wager * 2) * qBet - wager)
    const check = response * leads + checked * pot * (1 - leads)
    const play = ctx.behind
      ? Math.max(check, betValue(q, sizes[0]), betValue(q, sizes[1]))
      : leads * response + (1 - leads) * Math.max(checked * pot,
        betValue(checked, sizes[0]), betValue(checked, sizes[1]))
    change += b.probability * (play - q * pot)
  }
  // Damp the one-caller abstraction, especially in a multi-way pot.
  const discount = (ctx.level === 'hard' ? 0.68 : 0.45) / Math.sqrt(n)
  return discount * clamp(change, -0.22 * pot, 0.28 * pot)
}

// Last-orbit incentives affect action frequencies, never the chip EV field.
// Compare projected ranks against the most invested remaining opponent,
// keeping other stacks fixed. This is a placement heuristic, not an ICM solve.
export function rankPolicy(ctx, strategy) {
  const { state, me, opponents, pot, legal } = ctx
  if (!finalOrbit(state) || ctx.level === 'easy' || strategy.chop) return strategy
  const rival = opponents.reduce((a, b) => b.bet > a.bet || (b.bet === a.bet && b.stack > a.stack) ? b : a)
  const others = state.players.filter(p => p !== me && !p.out)
  const standing = (us, them) => {
    let ahead = 0, tied = 0
    for (const p of others) {
      const chips = p === rival ? them : p.stack
      if (chips > us) ahead++
      else if (chips === us) tied++
    }
    return 0.55 * Number(ahead === 0) + 0.45 * (1 - (ahead + tied / 2) / others.length)
  }
  const immediate = pot - legal.callAmount
  const rivalBase = rival.stack + Math.max(0, rival.committed - ctx.cap)
  const surrendered = standing(me.stack, rival.stack + state.pot)
  const utility = ({ action, ev }) => {
    if (action.type === 'fold') return surrendered
    const raise = action.type === 'raise'
    const cost = raise ? Math.min(action.to, ctx.effective) - me.bet : legal.callAmount
    const match = raise ? clamp(action.to - rival.bet, 0, rival.stack) : 0
    const gain = immediate + match
    const win = standing(me.stack + gain, rivalBase - match)
    const lose = standing(me.stack - cost, rivalBase + immediate + cost)
    const share = !raise && strategy.equity != null ? strategy.equity :
      clamp((ev + cost) / Math.max(1, cost + gain), 0, 1)
    return share * win + (1 - share) * lose
  }
  const values = strategy.actions.map(utility)
  const span = Math.max(...values) - Math.min(...values)
  if (span < 0.001) return strategy
  const final = finalHand(state)
  const urgency = (ctx.level === 'hard' ? 1 : 0.75) * (final ? 9 : 3 / Math.sqrt(state.pendingDealers.length))
  // In the final heads-up hand a covering player can sometimes guarantee
  // first by declining a call. Do not claim the lock if a bounty may settle.
  const locked = final && opponents.length === 1 && legal.canFold && surrendered === 1 &&
    state.squid?.remaining !== 1 && strategy.actions.every((a, i) => a.action.type === 'fold' || values[i] < 0.999)
  const weights = strategy.actions.map((a, i) => locked ? Number(a.action.type === 'fold') :
    a.probability * Math.exp(urgency * values[i]))
  const sum = weights.reduce((n, w) => n + w, 0)
  const actions = strategy.actions.map((a, i) => ({
    ...a, placement: values[i], baseProbability: a.probability, probability: weights[i] / sum,
  }))
  const rankAware = actions.some(a => Math.abs(a.baseProbability - a.probability) > 1e-6)
  return { ...strategy, rankAware, protectLead: rankAware && locked, actions }
}
