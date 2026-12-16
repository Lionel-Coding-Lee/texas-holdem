// Each suit fits in 13 bits, from deuce (low bit) through ace (high bit).
const RANKS = '23456789TJQKA'
const SUITS = 'shdc'
const FACES = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺']

export const DECK = Object.freeze([...SUITS].flatMap(s => [...RANKS].map(r => r + s)))
export const SHORT_DECK = Object.freeze(DECK.filter(card => !'2345'.includes(card[0])))
export const deckFor = mode => mode === 'short' ? SHORT_DECK : DECK

const codes = Object.create(null)
DECK.forEach((card, i) => {
  codes[card] = (1 << (i % 13 + 2)) | Math.floor(i / 13)
})

const highest = mask => mask ? 33 - Math.clz32(mask) : 0

// Five nibbles hold the five highest distinct ranks, with zeros for missing
// kickers. These small tables also handle the ace-low straight.
const top = new Uint32Array(8192)
const run = new Uint8Array(8192)
const shortRun = new Uint8Array(8192)
for (let mask = 1; mask < top.length; mask++) {
  const hi = highest(mask)
  top[mask] = (hi << 16) | (top[mask ^ (1 << (hi - 2))] >>> 4)
  const ends = mask & (mask << 1) & (mask << 2) & (mask << 3) & (mask << 4)
  run[mask] = highest(ends) || ((mask & 0x100f) === 0x100f ? 5 : 0)
  shortRun[mask] = highest(ends) || ((mask & 0x10f0) === 0x10f0 ? 9 : 0)
}

// Higher is better. Bits 20+ are strength order, followed by rank tiebreakers.
// Short deck swaps flush/full-house strength but keeps straights above trips.
export function score(cards, mode) {
  const n = cards.length
  if (n < 2 || n > 7) throw new RangeError('请提供 2 至 7 张牌')
  let spades = 0, hearts = 0, diamonds = 0, clubs = 0
  let ranks = 0, pairs = 0, trips = 0, quads = 0
  for (let i = 0; i < n; i++) {
    const code = codes[cards[i]]
    if (code === undefined) throw new RangeError('无效的牌')
    const bit = code >>> 2
    let seen
    switch (code & 3) {
      case 0: seen = spades & bit; spades |= bit; break
      case 1: seen = hearts & bit; hearts |= bit; break
      case 2: seen = diamonds & bit; diamonds |= bit; break
      case 3: seen = clubs & bit; clubs |= bit; break
    }
    if (seen) throw new RangeError('重复的牌')
    quads |= trips & bit
    trips |= pairs & bit
    pairs |= ranks & bit
    ranks |= bit
  }
  const short = mode === 'short'
  if (short && (ranks & 15)) throw new RangeError('短牌不含 2 至 5')
  const straight = short ? shortRun : run
  // With at most seven cards, no flush can coexist with quads or a full house.
  const flush = (top[spades] & 15) ? spades : (top[hearts] & 15) ? hearts
    : (top[diamonds] & 15) ? diamonds : (top[clubs] & 15) ? clubs : 0
  if (flush) {
    return straight[flush] ? 0x800000 | (straight[flush] << 16)
      : (short ? 0x600000 : 0x500000) | top[flush]
  }
  if (quads) return 0x700000 | (highest(quads) << 16) | (highest(ranks ^ quads) << 12)
  if (trips) {
    const highTrip = highest(trips)
    const rest = pairs ^ (1 << (highTrip - 2))
    if (rest) return (short ? 0x500000 : 0x600000) | (highTrip << 16) | (highest(rest) << 12)
  }
  if (straight[ranks]) return 0x400000 | (straight[ranks] << 16)
  if (trips) return 0x300000 | (highest(trips) << 16) | ((top[ranks ^ trips] >>> 4) & 0xff00)
  if (pairs) {
    const first = highest(pairs)
    const second = highest(pairs ^ (1 << (first - 2)))
    if (second) {
      const other = ranks ^ (1 << (first - 2)) ^ (1 << (second - 2))
      return 0x200000 | (first << 16) | (second << 12) | (highest(other) << 8)
    }
    return 0x100000 | (first << 16) | ((top[ranks ^ pairs] >>> 4) & 0xfff0)
  }
  return top[ranks]
}

// Decode only when the UI needs the name and exact cards to highlight.
export function evaluate(cards, mode) {
  const value = score(cards, mode)
  const order = value >>> 20
  // Category IDs used by the UI always describe the same hand shape.
  const category = mode === 'short' && (order === 5 || order === 6) ? 11 - order : order
  const [a, b, c, d, e] = [16, 12, 8, 4, 0].map(shift => (value >>> shift) & 15)
  let ranks
  switch (category) {
    case 1: ranks = [a, a, b, c, d]; break
    case 2: ranks = [a, a, b, b, c]; break
    case 3: ranks = [a, a, a, b, c]; break
    case 4:
    case 8: ranks = [a, a - 1, a - 2, a - 3, a === (mode === 'short' ? 9 : 5) ? 14 : a - 4]; break
    case 6: ranks = [a, a, a, b, b]; break
    case 7: ranks = [a, a, a, a, b]; break
    default: ranks = [a, b, c, d, e]
  }
  let available = cards.slice()
  if (category === 5 || category === 8) {
    for (const suit of SUITS) {
      const suited = cards.filter(card => card[1] === suit)
      if (suited.length >= 5) {
        available = suited
        break
      }
    }
  }
  const best = ranks.filter(Boolean).map(rank => {
    const index = available.findIndex(card => card[0] === RANKS[rank - 2])
    return available.splice(index, 1)[0]
  })
  const name = category === 8 && a === 14 ? '皇家同花顺' : FACES[category]
  return { score: value, category, name, best }
}
