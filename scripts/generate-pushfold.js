// Run from the repository root. Only the generated equity module goes into
// the game. All simulations use the existing evaluator and a fixed RNG seed.
import { pathToFileURL } from 'node:url'
import { classes, handIndex } from '../src/preflop-hands.js'
const { DECK, score } = await import(pathToFileURL('src/evaluator.js'))
const samples = 32256
const seed = 0x51c293eb
const combos = classes.map(() => [])
for (let i = 0; i < DECK.length; i++) {
  for (let j = 0; j < i; j++) {
    const a = DECK[i], b = DECK[j]
    combos[handIndex(a,b)].push([a,b])
  }
}

function simulate(i,j) {
  // Fix one suit representative for the first hand. The second hand cycles
  // through EVERY compatible combination equally often, including flush blockers.
  const [a,b] = combos[i][0]
  const possible = combos[j].filter(([c,d]) => a!==c && b!==c && a!==d && b!==d)
  const rounds = samples / possible.length
  if (!Number.isInteger(rounds)) throw new Error('Unbalanced suit coverage')
  const left = [a,b,0,0,0,0,0]
  let state = (seed ^ Math.imul(i*169+j,0x9e3779b1)) >>> 0
  let points = 0
  for (const [c,d] of possible) {
    const right = [c,d,0,0,0,0,0]
    const deck = DECK.filter(card => card!==a && card!==b && card!==c && card!==d)
    for (let t = 0; t < rounds; t++) {
      // A new partial Fisher-Yates shuffle is uniform from any prior ordering.
      for (let k = 0; k < 5; k++) {
        state ^= state << 13
        state ^= state >>> 17
        state ^= state << 5
        const pick = Math.floor((state >>> 0) * (48-k) / 2**32)
        const next = deck[pick]
        deck[pick] = deck[47-k]
        deck[47-k] = left[2+k] = right[2+k] = next
      }
      const diff = score(left) - score(right)
      points += diff > 0 ? 2 : diff < 0 ? 0 : 1
    }
  }
  return points
}

// Diagonal equity is exactly 1/2. Store the upper triangle in half-wins.
const bytes = Buffer.alloc(classes.length * (classes.length - 1))
let offset = 0
for (let i = 0; i < classes.length; i++) {
  for (let j = i+1; j < classes.length; j++) {
    bytes.writeUInt16LE(simulate(i,j),offset)
    offset += 2
  }
  if (i % 20 === 0) console.error(i+1, 'of', classes.length)
}
console.log('// Generated locally by generate-pushfold.js. Upper triangle, uint16 LE.')
console.log('export const samples = '+samples)
console.log("export const points = '"+bytes.toString('base64')+"'")
