// Rows and columns run from aces to deuces. Suited hands sit above
// the diagonal, offsuit hands below it. The 169 classes partition 1,326 deals.
const ranks = 'AKQJT98765432'
export const classes = Array.from({length:169}, (_, index) => {
  const row = Math.floor(index / 13), column = index % 13
  const high = Math.min(row, column), low = Math.max(row, column)
  const pair = high === low, suited = row < column
  const label = ranks[high] + ranks[low] + (pair ? '' : suited ? 's' : 'o')
  return { index, high, low, pair, suited, label, combos:pair ? 6 : suited ? 4 : 12 }
})

export function handIndex(a, b) {
  const x = ranks.indexOf(a[0]), y = ranks.indexOf(b[0])
  const high = Math.min(x,y), low = Math.max(x,y)
  return a[1] === b[1] ? 13*high + low : 13*low + high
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
].flat()

export const chartRank = index => startingHands[index]
export const handRank = (a,b) => chartRank(handIndex(a,b))
