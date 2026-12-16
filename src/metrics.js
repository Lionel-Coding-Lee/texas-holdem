// Store additive counts and amounts only. Ratios are derived on demand so a
// short session and a long session can be combined without averaging rates.
export function emptyMetrics() {
  return {
    hands: 0, won: 0, net: 0, bb: 0, vpip: 0, pfr: 0,
    threeBet: 0, threeBetOpp: 0, aggressive: 0, calls: 0,
    cbet: 0, cbetOpp: 0, sawFlop: 0, showdown: 0, wonShowdown: 0, folds:0, foldOpp:0,
  }
}

const aggressive = a => a.type === 'raise' || a.type === 'bet'
const voluntary = a => aggressive(a) || (a.type === 'call' && a.amount > 0)
const decision = a => aggressive(a) || ['call', 'fold', 'check'].includes(a.type)
const ratio = (n, d) => d ? n / d : null

// Only the first response to a single open raise can be a three-bet. A limp
// before the open is allowed. A short all-in may not reopen a limper's action.
function threeBetDecision(hand, player, pre, net) {
  const id = player.id
  const open = pre.findIndex(aggressive)
  if (open < 0 || pre[open].player === id) return null
  const reply = pre.findIndex((a, i) => i > open && decision(a) && (a.player === id || aggressive(a)))
  if (reply < 0 || pre[reply].player !== id) return null
  const action = pre[reply]
  if (aggressive(action)) return action
  if (action.allIn) return null // A short call had no room for a raise.

  const target = pre[open].to
  const prior = pre.slice(0, reply)
  const limped = prior.some(a => a.player === id && a.type === 'call')
  const liveBlind = hand.straddler==null ? hand.bigBlind : 2*hand.bigBlind
  if (limped && target - liveBlind < liveBlind) return null
  const ante = prior.find(a => a.player === id && a.type === 'ante')?.amount ?? 0
  // End-of-hand game stacks already include payouts and squid transfers.
  // Legacy snapshots have neither stack field; all-in calls are still known.
  const stack = player.startingStack ?? (player.stack == null ? null : player.stack - net)
  if (stack !== null && stack - ante <= target) return null
  const inactive = new Set(prior.filter(a => a.allIn || a.type === 'fold').map(a => a.player))
  if (!hand.players.some(p => !p.out && p.id !== id && !inactive.has(p.id))) return null
  return action
}

// Add one completed hand to the supplied accumulator. Nothing in hand is
// mutated, and no hole cards, deck, burns or evaluated showdown hands are read.
export function trackHand(metrics, hand, id = 0) {
  const result = hand?.result
  const player = hand?.players?.[id]
  if (!result || !player || player.out) return metrics

  const net = result.payouts[id] - player.committed + (result.squid?.delta?.[id] ?? 0)
  // A side pot or a split pot counts as one won hand. Uncalled chips refunded
  // to a bettor affect the net, but don't count as winning a pot.
  const won = result.winners.includes(id)
  metrics.hands++
  metrics.won += Number(won)
  metrics.net += net
  metrics.bb += net / hand.bigBlind

  const pre = hand.history.filter(a => a.street === 'preflop')
  const own = pre.filter(a => a.player === id)
  metrics.vpip += Number(own.some(voluntary))
  metrics.pfr += Number(own.some(aggressive))
  const response = threeBetDecision(hand, player, pre, net)
  if (response) {
    metrics.threeBetOpp++
    metrics.threeBet += Number(aggressive(response))
  }

  if (hand.board.length < 3 || own.some(a => a.type === 'fold')) return metrics
  metrics.sawFlop++
  if (result.showdown && !player.folded) {
    metrics.showdown++
    metrics.wonShowdown += Number(won)
  }

  // A check by the preflop aggressor declines the opportunity. Facing a
  // lead or seeing an automatic all-in runout gives no opportunity at all.
  const raises = pre.filter(aggressive)
  if (raises[raises.length - 1]?.player === id) {
    const first = hand.history.find(a => a.street === 'flop' && decision(a) &&
      (a.player === id || aggressive(a)))
    if (first?.player === id) {
      metrics.cbetOpp++
      metrics.cbet += Number(aggressive(first))
    }
  }
  for (const a of hand.history) {
    if (a.street === 'preflop' || a.player !== id) continue
    if (['call','fold','raise'].includes(a.type)) {
      metrics.foldOpp = (metrics.foldOpp ?? 0) + 1
      if (a.type==='fold') metrics.folds = (metrics.folds ?? 0) + 1
    }
    if (aggressive(a)) metrics.aggressive++
    if (a.type === 'call' && a.amount > 0) metrics.calls++
  }
  return metrics
}

export function summarize(m) {
  return {
    hands: m.hands, won: m.won, net: m.net, bb: m.bb, bb100: ratio(100 * m.bb, m.hands),
    vpip: ratio(m.vpip, m.hands), pfr: ratio(m.pfr, m.hands),
    threeBet: ratio(m.threeBet, m.threeBetOpp), af: ratio(m.aggressive, m.calls),
    cbet: ratio(m.cbet, m.cbetOpp), wtsd: ratio(m.showdown, m.sawFlop),
    wsd: ratio(m.wonShowdown, m.showdown),
  }
}

const positions = {
  2: ['BTN', 'BB'],
  3: ['BTN', 'SB', 'BB'],
  4: ['BTN', 'SB', 'BB', 'CO'],
  5: ['BTN', 'SB', 'BB', 'HJ', 'CO'],
  6: ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO'],
  7: ['BTN', 'SB', 'BB', 'UTG', 'LJ', 'HJ', 'CO'],
  8: ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'LJ', 'HJ', 'CO'],
  9: ['BTN', 'SB', 'BB', 'UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO'],
}

export function position(hand, id = 0) {
  // Keep players who folded or busted this hand. They occupied seats at deal.
  const seats = hand.players.filter(p => !p.out).map(p => p.id)
  const dealer = seats.indexOf(hand.dealer), seat = seats.indexOf(id)
  if (seat < 0 || dealer < 0) return null
  return positions[seats.length]?.[(seat - dealer + seats.length) % seats.length] ?? null
}

const ranks = 'AKQJT98765432'

export function startingClass(hand, id = 0) {
  if (id !== 0 || hand.players[0]?.out) return null
  const cards = hand.players[0]?.cards
  if (!Array.isArray(cards) || cards.length !== 2 || !cards.every(c => /^[2-9TJQKA][shdc]$/.test(c))) return null
  const [a, b] = cards
  if (a === b) return null
  if (a[0] === b[0]) return a[0] + b[0]
  const pair = ranks.indexOf(a[0]) < ranks.indexOf(b[0]) ? a[0] + b[0] : b[0] + a[0]
  return pair + (a[1] === b[1] ? 's' : 'o')
}
