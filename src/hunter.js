// Hunter points never enter a stack, bet or pot. Initialise once per match;
// a replay supplies a copy of the points shown before the hand.
export const HUNTER_BOUNTY = 100

export function initHunter(game, points = game.players.map(() => 0)) {
  if (!Array.isArray(points) || points.length !== game.players.length ||
      !points.every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new RangeError('悬赏积分有误')
  }
  game.hunter = { points: points.slice() }
}

export function awardHunter(game) {
  const { hunter, result, dealer, players } = game
  if (!hunter || !result || result.hunter) return
  const count = players.length
  const distance = id => (id - dealer - 1 + count) % count
  const clockwise = (a, b) => distance(a) - distance(b)
  const delta = players.map(() => 0)
  const awards = []
  const bustedSeats = new Set(result.busted)
  for (const busted of bustedSeats) {
    // A short stack cannot win any higher side pot, and the main-pot
    // winner need not be the one who collected this player's last chips.
    let pot = result.pots.length - 1
    while (pot >= 0 && !result.pots[pot].eligible.includes(busted)) pot--
    if (pot < 0) throw new RangeError('出局者没有对应底池')
    const contested = result.pots[pot]
    const boards = contested.boards ?? [contested]
    const shares = new Map()
    boards.forEach(({ amount, winners }, i) => {
      // If a board holds fewer chips than tied players, only the first
      // players in odd-chip order actually got paid on that board.
      const paid = [...new Set(winners)].sort(clockwise).slice(0, amount)
        .filter(id => !bustedSeats.has(id))
      if (!paid.length) throw new RangeError('悬赏缺少实际获奖人')
      const points = Math.floor(HUNTER_BOUNTY / boards.length) + Number(i < HUNTER_BOUNTY % boards.length)
      const share = Math.floor(points / paid.length)
      const extra = points % paid.length
      paid.forEach((id, j) => {
        const amount = share + Number(j < extra)
        shares.set(id, (shares.get(id) ?? 0) + amount)
        delta[id] += amount
      })
    })
    awards.push({
      busted, pot,
      shares: [...shares.keys()].sort(clockwise).map(id => ({ id, points: shares.get(id) })),
    })
  }
  hunter.points = hunter.points.map((n, i) => n + delta[i])
  result.hunter = { delta, awards }
}
