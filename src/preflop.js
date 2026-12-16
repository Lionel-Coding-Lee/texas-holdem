import { classes, chartRank, handIndex } from './preflop-hands.js'
import { solvePushFold } from './pushfold.js'

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi,v))
const neutral = { range:1, aggression:.72, bluff:.15 }
// Percentile among 630 possible short-deck pockets by heads-up showdown
// equity. Generated locally with 100,000 random deals per class using the
// 36-card evaluator, xorshift32 seed 0x36a159fb, row order AKQJT9876.
const shortOrder = [
   1,  5,  6,  8, 12, 26, 32, 38, 50,
   7,  1,  9, 11, 15, 35, 51, 54, 66,
  10, 17,  2, 15, 18, 35, 53, 69, 72,
  13, 24, 23,  3, 18, 39, 52, 70, 83,
  21, 27, 29, 31,  4, 38, 53, 70, 84,
  33, 40, 44, 42, 46, 19, 51, 69, 83,
  37, 57, 65, 63, 61, 59, 49, 77, 89,
  48, 67, 82, 80, 78, 73, 87, 71, 96,
  55, 75, 85, 94, 92, 90, 97, 99, 95,
]
const shortClasses = classes.filter(h => h.low < 9)
const referenceRank = (index,mode) => mode === 'short'
  ? shortOrder[Math.floor(index/13)*9 + index%13] : chartRank(index)
export const pocketRank = (a,b,mode) => referenceRank(handIndex(a,b),mode)
const positions = {
  2:['BTN/SB','BB'],
  3:['BTN','SB','BB'],
  4:['CO','BTN','SB','BB'],
  5:['HJ','CO','BTN','SB','BB'],
  6:['UTG','HJ','CO','BTN','SB','BB'],
  7:['UTG','LJ','HJ','CO','BTN','SB','BB'],
  8:['UTG','UTG+1','LJ','HJ','CO','BTN','SB','BB'],
  9:['UTG','UTG+1','UTG+2','LJ','HJ','CO','BTN','SB','BB'],
}

// Preflop order starts after the BB. Keep folded seats in their original
// positions and skip players who did not enter the hand at all.
function describe({ state:g, me, effective, blind }) {
  const order = []
  for (let i = 1; i <= g.players.length; i++) {
    const p = g.players[(g.bb+i)%g.players.length]
    if (!p.out) order.push(p.id)
  }
  const seats = order.length
  const straddled = g.straddler != null
  const position = id => id === g.straddler ? 'STR' : positions[seats][order.indexOf(id)]
  const unopened = id => {
    const acted = (seats + order.indexOf(id) - Number(straddled)) % seats
    return seats === 2 ? 78 : [0,52,48,34,27,22,19,17,15][seats-1-acted]
  }
  const moves = g.history.filter(a => a.street === 'preflop' && !['ante','sb','bb','straddle','bomb'].includes(a.type))
  const bets = moves.filter(a => a.type === 'raise' || a.type === 'bet')
  const opener = bets[0]?.player, last = bets[bets.length-1]
  const callers = moves.slice(last ? moves.indexOf(last)+1 : 0).filter(a => a.type === 'call').length
  const raises = bets.length
  const round = !raises ? callers ? 'isolate' : 'open' : raises === 1 ? '3-bet' : raises === 2 ? '4-bet' : '5-bet+'
  const distance = id => (g.dealer - id + g.players.length) % g.players.length
  return {
    position:position(me.id), seats, active:g.players.filter(p => !p.out && !p.folded).length,
    round, raises, callers, depth:effective/blind, ante:(g.ante || 0)/blind, straddled,
    opener:raises ? position(opener) : null, lastRaiser:raises ? position(last.player) : null,
    inPosition:raises > 0 && distance(me.id) < distance(last.player),
    cold:raises >= 2 && !bets.some(a => a.player === me.id),
    width:unopened(raises ? opener : me.id), voluntary:moves.length,
  }
}

// Only cache the last public stack configuration. No dealt cards, player
// identities, or complete game states are retained by the solver.
let cached
function pushFold(ctx, spot) {
  const { state:g, me, legal, effective, blind } = ctx
  const { seats, depth, ante, voluntary } = spot
  if (seats !== 2 || ctx.level === 'easy' || g.squid || g.mode === 'short' || g.board2 ||
      g.runTwice || depth <= 1 || depth > 12 ||
      g.smallBlind >= blind) return null
  const push = me.id === g.sb && !voluntary && legal.canRaise
  const call = me.id === g.bb && voluntary === 1 && spot.raises === 1 &&
    g.currentBet >= effective && legal.canCall && !legal.canRaise
  if (!push && !call) return null
  const small = g.smallBlind/blind
  if (!cached || cached.depth !== depth || cached.ante !== ante || cached.small !== small) {
    cached = {depth, ante, small, solution:solvePushFold(depth,ante,small)}
  }
  const { solution:s } = cached
  const to = push ? clamp(effective, legal.minRaiseTo, legal.maxRaiseTo) : null
  return {
    model:'push-fold', equityModel:'sampled', gapBB:s.gapBB, iterations:s.iterations, samples:s.samples,
    spot:{ ...spot, round:push ? 'push' : 'call-push' },
    forHand(i) {
      const probability = push ? s.push[i] : s.call[i]
      const ev = blind * (push ? s.pushEV[i] : s.callEV[i])
      return { equity:push ? null : s.callEquity[i], actions:[
        { action:{type:'fold'}, ev:0, probability:1-probability },
        { action:push ? {type:'raise',to} : {type:'call'}, ev, probability },
      ] }
    },
  }
}

// The following widths and sizing rules are explicit reference heuristics.
// A flat call, an isolation raise and a cold four-bet have different priors.
// Scores are relative to folding (or checking for free), not solved chip EVs.
function chart(ctx, spot) {
  const { state:g, me, legal, level, effective, pot, odds, bonus = 0, style = neutral } = ctx
  const { raises, callers, width, seats, cold, inPosition, straddled } = spot
  // Keep displayed depths in actual BB, but size the opening action in
  // live-straddle units. Only a straddle actually posted changes the option.
  const blind = ctx.blind * (straddled ? 2 : 1)
  const depth = effective/blind, ante = (g.ante || 0)/blind
  const hu = seats === 2, sb = me.id === (straddled ? g.bb : g.sb), bb = me.id === (g.straddler ?? g.bb)
  const short = depth <= 15, deep = depth >= 60
  const loose = (hu ? (1+style.range)/2 : style.range) * (level === 'easy' ? 1.15 : 1)
  const extra = Math.min(.35, .3 * ante * seats)
  const pressure = Math.min(g.currentBet,effective)/blind
  const price = clamp(.30 / Math.max(.01,odds),.72,1.65)
  let attack, flat, size
  if (!raises) {
    if (callers) {
      // Limpers have already paid a blind. BB can check all unraised hands.
      attack = (bb ? 21 : Math.min(32,width+2)) / (1+.14*(callers-1))
      flat = bb ? 0 : sb ? 55 : width + 3*callers
      size = (sb || bb ? 3.5 : 3) + callers
    } else {
      attack = width * (short ? .91 : depth <= 30 ? .96 : 1)
      flat = hu ? 90 : sb ? 66 : 0
      size = depth <= 22 || hu ? 2 : sb ? 3 : spot.position === 'BTN' ? 2.25 : 2.5
    }
  } else if (raises === 1) {
    const tighten = clamp((2.5 / pressure)**.65, .2, 1.2)
    const steal = width >= 40
    attack = (4.35 + width*.155 + (sb || bb ? 1.4 : 0)) * tighten
    flat = (bb ? 19 + .57*width : sb ? 8 + .23*width : 7 + .26*width) * price * tighten
    if (callers) {
      attack *= .92
      flat *= deep ? 1.12 : .90
    }
    if (short && steal) attack *= 1.28
    size = pressure * ((inPosition ? 3 : 3.8) + .85*callers)
  } else {
    const tighten = clamp((8 / pressure)**.68, .24, 1.2)
    const late = width >= 31 || spot.lastRaiser === 'BB' || spot.lastRaiser === 'SB'
    attack = (cold ? 2.65 : late ? 6.5 : 4.3) * tighten
    flat = (cold ? 4.5 : late ? 14.5 : 10.2) * price * tighten
    if (raises >= 3) {
      attack = Math.max(1.35, (late ? 4.6 : 3.2)*Math.min(1,22/pressure))
      flat = Math.max(2.5, (late ? 7.2 : 5.6)*price*Math.min(1,22/pressure))
    }
    size = raises >= 3 ? depth : pressure * ((inPosition ? 2.15 : 2.45) + .65*callers)
  }
  attack *= loose * (1+extra) * (short && raises ? 1.3 : 1)
  flat *= loose * (1+extra) * (short ? .76 : deep ? 1 : .91)
  const unit = Math.max(1, Math.round(blind/4))
  const jam = depth <= (raises ? 18 : 10) || size >= depth*.42
  const target = jam ? effective : Math.round(size*blind/unit)*unit
  const to = legal.canRaise ? clamp(target,legal.minRaiseTo,legal.maxRaiseTo) : null
  const heat = level === 'easy' ? .075 : level === 'hard' ? .024 : .046
  const influence = clamp(style.aggression-.72,-.45,.25)
  const bonusRatio = Math.min(.38, .55*bonus/pot)

  function forHand(index) {
    const h = classes[index]
    const wheelAce = h.suited && !h.high && h.low >= (g.mode === 'short' ? 5 : 9)
    const connector = h.suited && h.low-h.high === 1
    const implied = connector || (h.pair && h.high >= 7)
    const rank = referenceRank(index,g.mode) * (implied ? short ? 1.23 : deep ? .87 : 1 : 1)
    const edge = cutoff => clamp(1 - rank/Math.max(.2,cutoff),-1.4,1)
    const choices = []
    if (legal.canFold) choices.push({ action:{type:'fold'}, score:0 })
    const passive = legal.canCheck ? 0 : flat ? .27*edge(flat) + .72*bonusRatio : -.32
    choices.push({ action:{type:legal.canCheck?'check':'call'}, score:passive })
    if (to !== null && effective > g.currentBet) {
      let gain = .45*edge(attack) + (raises ? .72*Math.max(0,passive) : 0)
      // Retain a polar bluff component with suited ace blockers. Do not
      // apply it to cold four-bets, multiway squeezes, or very large opens.
      const resteal = raises === 1 && width >= 32 && h.suited && h.high <= 2 && h.low <= 8
      if ((wheelAce || resteal) && !jam && !cold && !callers && raises <= 2 && pressure <= (raises === 2 ? 12 : 4)) {
        const bluff = raises ? -.105 + style.bluff*.42 : -.038
        gain = Math.max(gain, Math.max(0,passive) + bluff)
      }
      if (h.pair && h.high === 0) gain = .49
      choices.push({action:{type:'raise',to}, score:gain + .16*influence + bonusRatio})
    }
    const best = Math.max(...choices.map(x => x.score))
    const weights = choices.map(x => best-x.score > heat*9 ? 0 : Math.exp((x.score-best)/heat))
    const sum = weights.reduce((a,b) => a+b,0)
    const actions = choices.map(({action,score},i) => ({action, ev:score*pot, probability:weights[i]/sum}))
    return { equity:null, actions }
  }
  return { model:'preflop', equityModel:'chart', spot, forHand }
}

function policy(ctx) {
  if (ctx.state.street !== 'preflop' || ctx.state.actor !== ctx.me.id) return null
  const spot = describe(ctx)
  return pushFold(ctx,spot) || (ctx.terminal ? null : chart(ctx,spot))
}

// Same context as bots.js. A null strategy delegates closing all-in calls
// outside the short heads-up model to the existing showdown estimator.
export function preflopStrategy(ctx) {
  const result = policy(ctx)
  if (!result) return null
  const {forHand, ...metadata} = result
  const i = handIndex(...ctx.me.cards)
  return {...metadata, hand:classes[i].label, ...forHand(i)}
}

// Full reference grid. Summary frequencies weight 6 pairs, 4 suited, and
// 12 offsuit combinations per cell. No actual private cards enter this API.
export function preflopRange(ctx) {
  const result = policy(ctx)
  if (!result) return null
  const {forHand, ...metadata} = result
  const mix = {fold:0,check:0,call:0,raise:0}
  const shortDeck = ctx.state.mode === 'short'
  const cells = (shortDeck ? shortClasses : classes).map(({index,label,combos},position) => {
    const cell = {index:position,label,combos,fold:0,check:0,call:0,raise:0}
    for (const {action,probability} of forHand(index).actions) {
      cell[action.type] = probability
      mix[action.type] += probability * combos/(shortDeck ? 630 : 1326)
    }
    return cell
  })
  return {...metadata, cells, mix, ranks:shortDeck ? 'AKQJT9876' : 'AKQJT98765432'}
}
