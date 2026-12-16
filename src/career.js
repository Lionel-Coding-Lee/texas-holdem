import { emptyMetrics, trackHand, position, startingClass } from './metrics.js'

const seats = () => Array.from({length:8},()=>emptyMetrics())
function summary(book, options, rows, game) {
  const {hands, won, net, bb} = book.table[0]
  const me = rows?.find(row => row.id === 0)
  return {
    hands, won, net:me?.net ?? net, bb, started:book.started, mode:options.mode,
    seats:options.seats, difficulty:options.difficulty,
    rank:me?.rank ?? null,
    ...(game?.cash ? { buyIn:game.cash.buyIns[0] } : {}),
    ...(game?.hunter ? { points:game.hunter.points[0] } : {}),
  }
}

// All-time aggregates are independent of the bounded, recent hand list.
// Completed and interrupted games are distinct. An unfinished hand never counts.
export function beginBook(previous=null) {
  const book = previous?.book
  const career = book ? JSON.parse(JSON.stringify(book.career)) : {
    totals:seats(), matches:[], positions:{}, starting:{}, trend:[], finished:0, titles:0,
  }
  if (book?.table[0].hands && !book.finished) {
    career.matches.unshift(summary(book,previous.options,null,previous.game))
    career.matches.length=Math.min(career.matches.length,100)
  }
  return { started:Date.now(), through:0, table:seats(), finished:false, career }
}

export function trackSettled(session, hand, rows=null) {
  const {book} = session
  if (!hand.result || hand.handNo<=book.through) return
  const {career}=book
  for (const p of hand.players) {
    if (p.out) continue
    trackHand(book.table[p.id],hand,p.id)
    trackHand(career.totals[p.id],hand,p.id)
  }
  if (!hand.players[0].out) {
    const hero=career.totals[0]
    const seat = position(hand,0)
    if (seat) trackHand(career.positions[seat] ??= emptyMetrics(),hand,0)
    const key=startingClass(hand,0)
    if (key) {
      const entry = career.starting[key] ??= {hands:0,net:0,bb:0,won:0}
      const result=hand.result
      const net=result.payouts[0]-hand.players[0].committed+(result.squid?.delta[0]??0)
      entry.hands++
      entry.net+=net
      entry.bb+=net/hand.bigBlind
      if (result.winners.includes(0)) entry.won++
    }
    career.trend.push(hero.bb)
    if (career.trend.length>200) career.trend.shift()
  }
  book.through=hand.handNo
  if (rows) finishMatch(session, rows)
}

// A cash table ends by an explicit decision between hands. Its final hand
// has already been counted, so write only the match result at that point.
export function finishMatch({book, options, game}, rows) {
  if (book.finished) return
  const item = summary(book, options, rows, game)
  const {career} = book
  career.finished++
  if (item.rank === 1) career.titles++
  book.finished = true
  career.matches.unshift(item)
  if (career.matches.length > 100) career.matches.pop()
}

export function restoreBook(session,rows) {
  const b=session.book
  if (b?.table?.length===8 && b.career?.totals?.length===8 && Array.isArray(b.career.matches)
     && Array.isArray(b.career.trend) && b.career.positions && b.career.starting) return
  session.book=beginBook()
  session.book.started=null
  for (const h of session.past.slice().reverse()) trackSettled(session,h)
  trackSettled(session,session.game,rows)
}
