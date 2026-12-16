import { classes } from './preflop-hands.js'
import { samples, points } from './preflop-equity.js'

const n = classes.length
const vector = () => new Float64Array(n)
const matrix = () => new Float64Array(n*n)

// After a fixed holding there are C(50,2)=1,225 possible opponent deals.
// Count compatible suits, including double blockers and pocket pairs.
export function compatible(hand, other) {
  const high = (hand.high === other.high) + (hand.low === other.high)
  if (other.pair) return (4-high)*(3-high)/2
  const low = (hand.high === other.low) + (hand.low === other.low)
  const sameSuit = 4-high-low + Number(hand.suited && high+low === 2)
  return other.suited ? sameSuit : (4-high)*(4-low) - sameSuit
}

const probability = matrix()
const equity = matrix()
const bytes = atob(points)
let k = 0
for (let i = 0; i < n; i++) {
  equity[i*n+i] = 0.5
  for (let j = 0; j < n; j++) {
    probability[i*n+j] = compatible(classes[i], classes[j])/1225
    if (j <= i) continue
    equity[i*n+j] = (bytes.charCodeAt(k++) + 256*bytes.charCodeAt(k++)) / (2*samples)
    equity[j*n+i] = 1-equity[i*n+j]
  }
}

export function showdownShare(i,j) {
  return equity[i*n+j]
}

function player() {
  return { strategy:vector().fill(.5), take:vector(), fold:vector(), sums:vector(), average:vector() }
}

function gain(row, matrix, response, base) {
  const start = row*n
  for (let j = 0; j < n; j++) base += matrix[start+j] * response[j]
  return base
}

// Alternating CFR+ for two choices at each private hand. The opponent's
// reach is included in the matrix product. Neither seat made a prior choice.
function update(seat, other, payoffs, base, weight) {
  const { strategy, take, fold, sums } = seat
  for (let i = 0; i < n; i++) {
    const delta = gain(i, payoffs, other.strategy, base)
    take[i] = Math.max(0, take[i] + (1-strategy[i])*delta)
    fold[i] = Math.max(0, fold[i] - strategy[i]*delta)
    const sum = take[i]+fold[i]
    strategy[i] = sum > 0 ? take[i]/sum : .5
    sums[i] += weight*strategy[i]
  }
}

function average(seat, total) {
  for (let i = 0; i < n; i++) seat.average[i] = seat.sums[i]/total
}

// depth is the effective stack in BB, INCLUDING posted blinds, AFTER equal
// antes. Both may only fold or commit the effective stack. This is a small
// zero-sum game, not a solution to unrestricted preflop no-limit hold'em.
export function solvePushFold(depth, ante = 0, small = .5) {
  if (!(depth > 1 && depth <= 12 && ante >= 0 && ante <= 1 && small > 0 && small < 1)) {
    throw new RangeError('推弃求解要求有效筹码大于 1 且不超过 12 BB，并完整缴纳双方盲注及前注')
  }
  const sb = player(), bb = player()
  const dead = small + 1 + 2*ante
  const prize = 2*(depth + ante)
  const shove = matrix(), call = matrix()
  for (let i = 0; i < n*n; i++) {
    // Relative to folding, calling risks depth-1 for a share of prize.
    // Each BB call subtracts the same gain from SB's uncontested win.
    call[i] = probability[i] * (prize*equity[i] - (depth-1))
    shove[i] = -probability[i] * (prize*(1-equity[i]) - (depth-1))
  }
  const pushEV = vector(), callEV = vector(), callEquity = vector()
  let weightSum = 0, gapBB = 0, iterations = 0
  for (let t = 1; t <= 192; t++) {
    const weight = Math.max(0,t-8)
    update(sb, bb, shove, dead, weight)
    update(bb, sb, call, 0, weight)
    weightSum += weight
    if (t < 32 || t % 16) continue
    average(sb, weightSum)
    average(bb, weightSum)
    // Sum of both one-sided best-response improvements in the sampled
    // subgame. This diagnostic does not bound the Monte Carlo equity error.
    gapBB = 0
    for (let i = 0; i < n; i++) {
      const p = gain(i, shove, bb.average, dead)
      const c = gain(i, call, sb.average, 0)
      gapBB += classes[i].combos/1326 * (Math.max(p,0)-p*sb.average[i] + Math.max(c,0)-c*bb.average[i])
      pushEV[i] = p
      callEV[i] = c / gain(i, probability, sb.average, 0)
      callEquity[i] = (callEV[i] + depth-1) / prize
    }
    iterations = t
    if (gapBB <= 0.00025) break
  }
  return { push:sb.average, call:bb.average, pushEV, callEV, callEquity, gapBB, iterations, samples }
}
