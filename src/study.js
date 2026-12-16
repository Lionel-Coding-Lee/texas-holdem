import {reviewHand, reviewSummary} from './review.js'

// Keep compact scores for the entire match, even when an old hand leaves
// the hand-history window. Never persist a second copy of the private deck.
export function assess(session, hand) {
  if (!hand.result) return
  session.reports ??= {}
  if (Object.hasOwn(session.reports,hand.handNo)) return
  if (hand.players[0].out) {
    session.reports[hand.handNo]=[]
    return
  }
  let decisions
  try {
    decisions=reviewHand(hand)
  } catch (error) {
    // Very old archives may lack enough data to reconstruct a betting line.
    // Scoring must never prevent a settled hand from being saved.
    console.warn('无法评估第 '+hand.handNo+' 手',error)
    session.reports[hand.handNo]=null
    return
  }
  session.reports[hand.handNo]=decisions.map(d=>({
    handNo:d.handNo,index:d.index,street:d.street,score:d.score,lossBB:d.lossBB,grade:d.grade,
    actual:d.actual,best:d.best,starting:d.starting,currentBet:d.currentBet,callAmount:d.callAmount,
    rankAware:d.rankAware,protectLead:d.protectLead,
  }))
  const misses=reviewSummary(decisions).mistakes
  if (!misses.length) return
  const vault = session.drills ??= []
  vault.unshift({hand,started:session.book.started,marks:misses.map(d=>({index:d.index,score:d.score,street:d.street,lossBB:d.lossBB,starting:d.starting}))})
  if (vault.length>32) vault.pop()
}

export function matchReview(session) {
  const rows=Object.values(session.reports||{})
  const decisions=rows.filter(Boolean).flat()
  const summary=reviewSummary(decisions)
  return {...summary, decisions, skipped:rows.filter(row=>!row).length, hands:rows.filter(r=>r?.length).length}
}
