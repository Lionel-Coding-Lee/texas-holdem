import {
  ActionKind, COMBO_CARDS, comboIndex, createRun, defineSpot, formatCard, parseCard, parseRange,
} from 'poker-flopsolve'
import { score } from './evaluator.js'
import { legalActions } from './engine.js'

// These are priors, not charts of solved preflop play. Keep a tail for bluffs
// and unusual lines so every one of the 1,081 legal river combos can be queried.
const ranges = {
  blind: parseRange('random:0.85,TT+:0.25,AQs+:0.3,AKo:0.3'),
  wide: parseRange('random:0.18,22+,A2+,K5+,Q8+,J8+,T8+,98,97s,87,76s,65s,54s'),
  open: parseRange('random:0.055,22+,A2s+,K8s+,Q9s+,J9s+,T9s,98s,87s,76s,ATo+,KTo+,QJo'),
  tight: parseRange('random:0.01,55+:0.4,A7s+:0.45,KTs+:0.45,AJo+:0.45,KQo:0.5,99+,AQs+,AKo'),
}
const cards = Array.from(COMBO_CARDS, formatCard)
const aggressive = a => a.type === 'raise' || a.type === 'bet'

function prior(state, id) {
  const pre = state.history.filter(a => a.street === 'preflop')
  const raises = pre.filter(aggressive).length
  if (raises >= 2) return ranges.tight
  if (!raises && id === state.bb) return ranges.blind
  const headsUp = state.players.filter(p => !p.out).length === 2
  return !raises || headsUp || id === state.bb ? ranges.wide : ranges.open
}

// Weight each range from public flop and turn play, using only cards that
// were on the board at that point. Missed flush draws can still reach river.
function riverRange(state, id) {
  const weights = prior(state, id).slice()
  for (const [street, count] of [['flop', 3], ['turn', 4]]) {
    const line = state.history.filter(a => a.street === street && a.player === id)
    if (!line.length) continue
    const board = state.board.slice(0, count)
    const shared = score(board) >>> 20
    const attacking = line.some(aggressive), passive = !attacking && line.every(a => a.type === 'check')
    const holding = [...board, '', '']
    const suits = {s:0, h:0, d:0, c:0}
    for (const c of board) suits[c[1]]++
    for (let i = 0; i < weights.length; i++) {
      const a = cards[2*i], b = cards[2*i+1]
      if (state.board.includes(a) || state.board.includes(b)) continue
      holding[count] = a
      holding[count+1] = b
      const made = score(holding) >>> 20
      const draw = suits[a[1]] + (a[1] === b[1] ? 2 : 1) === 4 || suits[b[1]] === 3
      if (passive) weights[i] *= made > Math.max(1, shared) ? 0.53 : 1
      else if (made <= shared) weights[i] *= draw ? 0.72 : attacking ? 0.22 : 0.14
      else if (made === 1) weights[i] *= attacking ? 0.62 : 0.92
    }
  }
  return weights
}

// Recover the betting line of the two surviving players. Folded players'
// contributions stay in the dead pot. For long re-raise wars, move the
// matched money to the pot and re-solve the outstanding wager as a new bet.
function model(state, me, other, hard) {
  const blind = state.bigBlind
  const deep = other.bet < 2 * me.bet || state.history.filter(a => a.street === 'river' && aggressive(a)).length > 2
  const offset = deep ? me.bet : 0
  const pot = state.pot - me.bet - other.bet + 2 * offset
  const stack = Math.min(me.stack + me.bet, other.stack + other.bet) - offset
  const wagers = [me.bet - offset, other.bet - offset].filter(n => n > 0)
  const first = wagers.length === 1 ? other : me
  const checked = !deep && state.history.some(a => a.street === 'river' && a.type === 'check' &&
    a.player === (first === me ? other : me).id)
  const line = checked ? [0, ...wagers] : wagers
  const hero = line.length % 2
  const own = riverRange(state, me.id), opponent = riverRange(state, other.id)
  // The library's minimum opening wager is one unit. Use BB units and
  // preserve half-chips internally even when a folded player's bet was odd.
  const sizes = wagers.length ? [{chips: wagers[0]/blind}] : hard ? [0.45, 1.1] : [0.68]
  const raise = wagers.length === 2 ? [{chips:(wagers[1] - wagers[0])/blind}] : [0.75]
  const spot = defineSpot({
    board:state.board.join(''), pot:pot/blind, stack:stack/blind, chipScale:2*blind,
    oop:hero === 0 ? own : opponent, ip:hero === 1 ? own : opponent,
    betSizes:[sizes], raiseSizes:raise, maxRaises:wagers.length === 2 ? 3 : 2,
  })
  const { tree } = spot
  let node = 0
  for (const target of line) {
    const base = tree.firstEdge[node]
    let edge = base
    while (edge < base + tree.numEdges[node] && (target === 0
      ? tree.edgeAction[edge] !== ActionKind.Check
      : tree.edgeAction[edge] < ActionKind.Bet || tree.edgeTarget[edge] !== 2*target)) edge++
    if (edge === base + tree.numEdges[node]) return null
    node = tree.edgeChild[edge]
  }
  if (tree.player[node] !== hero) return null
  return {spot, node, hero, offset, invested:pot/2 + me.bet - offset}
}

function extract(solution, model, me, legal, blind) {
  const {spot, node, hero, offset, invested} = model
  const {tree} = spot
  const {solver} = solution
  const [a,b] = me.cards.map(parseCard)
  const combo = comboIndex(a,b)
  const strategy = solution.strategyAt(node, 0)
  const row = strategy.combos.indexOf(combo)
  if (row < 0) return null
  const mine = solution.reachAt(node, 0, hero)
  const theirs = solution.reachAt(node, 0, 1-hero)
  // Counterfactual values are summed over compatible opponent reaches.
  // Divide by that mass, then convert the solver's zero-sum payoffs to
  // expected additional chips from this decision (fold = 0).
  let mass = 0
  for (let c = 0; c < theirs.length; c++) {
    const x = COMBO_CARDS[2*c], y = COMBO_CARDS[2*c+1]
    if (x !== a && x !== b && y !== a && y !== b) mass += theirs[c]
  }
  if (!(mass > 0)) return null
  const actions = []
  let ev = 0
  for (let i = 0; i < tree.numEdges[node]; i++) {
    const edge = tree.firstEdge[node] + i
    const kind = tree.edgeAction[edge]
    const type = kind === ActionKind.Fold ? 'fold' : kind === ActionKind.Check ? 'check' :
      kind === ActionKind.Call ? 'call' : 'raise'
    if ((type === 'check') !== legal.canCheck && type !== 'raise') return null
    const probability = strategy.probs[row * tree.numEdges[node] + i]
    const value = type === 'fold' ? 0 : solver.valuesAt(tree.edgeChild[edge], 0, hero, mine, theirs,
      solver.rootLive, solver.rootCount)[combo] * blind / mass + invested
    if (!Number.isFinite(value) || !(probability >= 0 && probability <= 1)) return null
    const action = {type, probability, ev:value}
    if (type === 'raise') {
      const to = offset + Math.round(tree.edgeTarget[edge]/2)
      action.to = Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, to))
    }
    ev += value * probability
    actions.push(action)
  }
  return {actions, ev, iterations:solution.iterations, exploitabilityPercent:solution.exploitabilityPercent()}
}

// A limited-size, single-street, two-range DCFR solve. A null result selects
// the regular policy, including its exact equity calculation facing all-in.
export function riverStrategy(state, seatIndex, difficulty='normal') {
  if (state.street !== 'river' || state.board.length !== 5 || state.actor !== seatIndex ||
      state.squid || difficulty === 'easy') return null
  const live = state.players.filter(p => !p.folded && !p.out)
  const legal = legalActions(state)
  if (live.length !== 2 || !legal?.canRaise) return null
  const me = state.players[seatIndex]
  const other = live.find(p => p.id !== seatIndex)
  const hard = difficulty === 'hard'
  let run
  try {
    const spot = model(state, me, other, hard)
    if (!spot) return null
    run = createRun(spot.spot, {workers:1, algorithm:'dcfr'})
    run.step(run.engine === 'wasm' ? hard ? 64 : 32 : hard ? 32 : 16)
    return extract(run.snapshot(), spot, me, legal, state.bigBlind)
  } catch {
    return null
  } finally {
    run?.close()
  }
}
