// Side payments are separate from pot payouts and never change who won
// the poker hand. A batch is priced in chips when it begins.
export function initSquid(game, bounty=1) {
  const total = game.players.filter(p=>!p.out).length - 1
  game.squid = { total, remaining:total, counts:game.players.map(()=>0), round:1, bounty, unit:bounty*game.bigBlind }
}

export function prepareSquid(game) {
  const previous = game.squid
  if (previous?.remaining === 0) {
    initSquid(game,previous.bounty)
    game.squid.round = previous.round + 1
  }
}

export function awardSquid(game) {
  const {squid, result, players, dealer} = game
  if (!squid || !result || result.squid) return
  const main = result.pots[0].winners
  const winner = main.length===1 ? main[0] : null
  if (winner!==null) {
    squid.counts[winner]++
    squid.remaining--
  }
  const delta = players.map(()=>0)
  result.squid = { ...squid, counts: [...squid.counts], winner, delta }
  if (squid.remaining > 0) return

  // A player already out of chips cannot receive a bounty to re-enter.
  // Debtors pay only the available stack, so there is no borrowing.
  const alive = players.filter(p=>p.stack > 0)
  const holders = alive.filter(p=>squid.counts[p.id]>0)
  const units = holders.reduce((sum,p)=>sum+squid.counts[p.id],0)
  if (!units) return
  let pool = 0
  for (const p of alive) {
    if (squid.counts[p.id]) continue
    const due = Math.min(p.stack, squid.unit*units)
    delta[p.id] = -due
    pool += due
  }
  // Largest remainders first. Break exact ties clockwise after the button.
  const remainder = id => (pool*squid.counts[id])%units
  const distance = id => (id-dealer+players.length-1)%players.length
  const sequence = holders.map(p=>p.id).sort((a,b)=>remainder(b)-remainder(a)||distance(a)-distance(b))
  let odd = pool
  for (const id of sequence) {
    delta[id] = Math.floor(pool*squid.counts[id]/units)
    odd -= delta[id]
  }
  for (let i=0;i<odd;i++) delta[sequence[i]]++
  for (const p of players) p.stack += delta[p.id]
  result.busted = players.filter(p=>!p.out && p.stack===0).map(p=>p.id)
}
