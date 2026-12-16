import {card, icon} from './art.js'
import {fmt, signed, net, streetName, actionName, avatar} from './table.js'
import {frame} from './panels.js'
import {snapshot} from './session.js'
import {replayAt,replayEnd,heroDecisions} from './replay.js'
import {reviewDecision, gradeAction} from './review.js'
import {matchReview, assess} from './study.js'

const mini = cards => `<span class="mini">${cards.map(c=>card(c)).join('')}</span>`
const loss = n => n===null ? '—' : Number(n.toFixed(2))+' BB'
function label(d,a) {
  if (a.type==='call') return '跟注 '+fmt(d.callAmount)
  if (a.type!=='raise') return actionName[a.type]
  return (d.currentBet?'加注至 ':'下注 ')+fmt(a.to)
}
function actionText(g) {
  const a=g.history[g.history.length-1]
  if (g.result) return g.result.winners.map(i=>g.players[i].name).join('、')+' 获胜'
  if (!a) return '发出底牌'
  if (a.type==='deal') return '发出'+streetName[a.street]
  return g.players[a.player].name+' '+actionName[a.type]+(a.type==='raise'?'至':'')+(a.amount?' '+fmt(a.type==='raise'?a.to:a.amount):'')+(a.allIn?' · 全下':'')
}
function felt(g) {
  const me=g.players[0]
  const seats = g.players.slice(1).filter(p=>!p.out).map(p=>
    `<div class="review-seat ${p.folded?'folded':''} ${p.id===g.actor?'acting':''}">
      ${avatar(p.id)}<span><b>${p.name}${g.dealer===p.id?' · D':''}</b><small>${p.folded?'弃牌':p.allIn&&!g.result?'全下':fmt(p.stack)}</small></span>
      ${g.result&&p.cards.length?mini(p.cards):p.bet&&!g.result?`<i>${fmt(p.bet)}</i>`:''}
    </div>`).join('')
  const row=cards=>`<div class="review-board">${Array.from({length:5},(_,n)=>cards[n]?card(cards[n]):'<span class="card hidden-card"></span>').join('')}</div>`
  return `<div class="review-felt${g.board2?' two':''}">
    <div class="review-state"><b>${g.result?'本手结束':streetName[g.street]}</b><span>盲注 ${g.smallBlind} / ${g.bigBlind}${g.ante?' · 前注 '+g.ante:''}</span><strong>底池 ${fmt(g.pot)}</strong></div>
    ${row(g.board)}${g.board2?row(g.board2):''}
    <div class="review-hero">${me.out?'观战':mini(me.cards)}<div>${me.out?'':`<b>你 · ${fmt(me.stack)}${me.id===g.dealer?' · D':''}</b><small>${g.result?'本手净额 '+signed(net(g)):me.folded?'已弃牌':'本轮已下 '+fmt(me.bet)}</small>`}</div>
    <span>${actionText(g)}</span></div>
  </div><div class="review-seats">${seats}</div>`
}
function advice(d, trial=null) {
  const p=trial||d
  const value=p.score===null?'—':p.score
  return `<div class="judgement">
    <div class="rating ${p.score!==null&&p.score<95?'poor':''}">${value}</div>
    <div><b>${trial?'本次选择':'当时选择'} · ${label(p,p.actual)}　${p.grade}</b>
    <small>${p.lossBB===null?(p.score===null?'该行动未评分':p.rankAware?'按名次评分':'翻前经验评分'):'估计 EV 差 '+loss(p.lossBB)}${trial?' · 原评分 '+(d.score??'—'):''}</small></div>
    <button data-do="re-try" class="soft">${icon('refresh')}重试</button>
  </div>
  <p class="explain">${p.reason}</p>
  <div class="lines"><div><span>行动</span><span>建议频率</span><span>${p.model==='preflop'?'相对分值':'估计 EV'}</span></div>
  ${p.actions.map(a=>`<div><b>${label(p,a.action)}</b>
    <span><i><i style="width:${100*a.probability}%"></i></i>${+(a.probability*100).toFixed(1)}%</span>
    <strong>${+(a.ev??a.points).toFixed(1)}</strong></div>`).join('')}</div>`
}

function records(s) {
  return s.game.result?[snapshot(s.game),...s.past]:s.past
}

function report(s) {
  const sum=matchReview(s)
  const rows=Object.entries(sum.byStreet)
  const worst=rows.filter(([,v])=>v.scored).sort((a,b)=>a[1].score-b[1].score)[0]
  const available=new Set(records(s).map(h=>h.handNo))
  const misses=sum.mistakes.filter(d=>available.has(d.handNo))
  const trials=sum.decisions.filter(d=>d.score!=null)
  const high=trials.filter(d=>d.lossBB>0).sort((a,b)=>b.lossBB-a.lossBB)[0]
  return `<div class="scroll report">
    <div class="totals"><span>决策均分<b>${sum.score??'—'}</b></span><span>决策数<b>${sum.total}</b></span><span>需复习<b>${sum.mistakes.length}</b></span><span>EV 差 / BB<b>${sum.lossBB==null?'—':+sum.lossBB.toFixed(2)}</b></span></div>
    <p class="report-hint">${worst?`本场已分析 ${sum.hands} 手。${sum.mistakes.length?'优先回看'+streetName[worst[0]]+'，该阶段均分 '+worst[1].score+'。':'已评分的行动都达到 95 分。'}${high?'第 '+high.handNo+' 手的估计 EV 差最大，为 '+loss(high.lossBB)+'。':''}`:'完成一手含自主行动的牌局后，这里会显示决策统计。'}</p>
    <table class="stat-table"><thead><tr><th>阶段</th><th>已评 / 总数</th><th>均分</th><th>估计 EV 差</th></tr></thead><tbody>
    ${rows.map(([key,m])=>`<tr><th>${streetName[key]}</th><td>${m.scored} / ${m.total}</td><td>${m.score??'—'}</td><td>${loss(m.lossBB)}</td></tr>`).join('')}
    </tbody></table>
    <h3>本场复习清单</h3>
    ${misses.length?misses.map(d=>`<button class="review-item" data-do="re-open" data-hand="${d.handNo}" data-at="${d.index}">
      <span><b>第 ${d.handNo} 手 · ${streetName[d.street]} · ${d.starting}</b><small>${label(d,d.actual)} → ${label(d,d.best)}</small></span>
      <strong>${d.score} 分</strong>${icon('arrow')}</button>`).join(''):'<p class="note">暂无可回放的低分决策。</p>'}
    <p class="note">估值相差跟注后可争夺底池的 1%，约扣 1 分。低于 95 分列入复习。EV 差只合计可估值的 ${sum.evCount} 次决策，不等于实际输赢。翻前经验分、${sum.rankCount} 次名次调整和 ${sum.uncovered} 次未覆盖的行动不计入 EV 差。${sum.skipped?'无法还原 '+sum.skipped+' 手牌谱。':''}</p>
  </div>`
}
function vault(s) {
  const hands=s.drills||[]
  return `<div class="scroll"><p class="note">自动保存最近 32 手出现低分决策的牌局。重试只评估这一步，不改变正式战绩和筹码。</p>
    ${hands.length?hands.map((h,i)=>h.marks.map(m=>`<button data-do="re-exercise" data-id="${i}" data-at="${m.index}" class="review-item"><span><b>${m.starting} · ${streetName[m.street]} · 第 ${h.hand.handNo} 手</b>
      <small>${h.started?new Date(h.started).toLocaleDateString('zh-CN'):'旧存档'} · ${h.hand.players.length} 人桌</small></span>
      <strong>重试</strong>${icon('arrow')}</button>`).join('')).join(''):'<p class="empty-stat">暂时没有低于 95 分的决策。</p>'}
  </div>`
}

export function reviewController(open, getSession) {
  let hand, index, decision, redoing, tried, playTimer, running=false
  let reportId=0
  function cancel() { clearTimeout(playTimer); running=false; reportId++ }

  function showReport(exercises) {
    cancel()
    const s=getSession(), id=reportId
    const backlog=records(s).filter(h=>!Object.hasOwn(s.reports||{},h.handNo)).reverse()
    function chunk() {
      if (id!==reportId) return
      const start=performance.now()
      while (backlog.length && performance.now()-start<40) assess(s,backlog.shift())
      if (backlog.length) {
        open(frame('复盘中心',`<div class="scroll">正在分析，还剩 ${backlog.length} 手…</div>`,'study','graph'),true)
        setTimeout(chunk,10)
        return
      }
      const tabs=`<div class="tabs"><button data-do="history">牌局记录</button><button class="${exercises?'':'chosen'}" data-do="re-report">本场报告</button><button data-do="re-book" class="${exercises?'chosen':''}">错题本</button></div>`
      open(frame('复盘中心',tabs+(exercises?vault(s):report(s)),'study','graph'))
    }
    chunk()
  }

  function show(at, practice=false, trial=null, keep=false) {
    if (!hand) return
    const last=replayEnd(hand), indexes=heroDecisions(hand)
    index=Math.max(0,Math.min(last,at))
    redoing=practice
    tried=trial
    let g
    try {
      g=replayAt(hand,index)
      decision=indexes.includes(index)?reviewDecision(hand,index):null
    } catch {
      cancel()
      open(frame('复盘中心','<div class="scroll">这份牌谱信息不足，无法准确还原。可返回牌局记录查看原始行动。</div>','study','history'))
      return
    }
    if (index===last || decision) running=false
    const controls=`<div class="stepper">
      <button class="square" data-do="re-back" title="上一步" ${index?'':'disabled'}>${icon('back')}</button>
      <button class="soft play-replay" data-do="re-play" ${index===last?'disabled':''}>${running?'暂停':'播放'}</button>
      <input type="range" min="0" max="${last}" value="${index}" aria-label="回放进度" id="replay-step">
      <span>${index} / ${last}</span>
      <button class="square" data-do="re-next" title="下一步" ${index<last?'':'disabled'}>${icon('arrow')}</button></div>
      <div class="review-jumps"><button data-do="re-jump" data-at="0">发牌</button>${indexes.map((at,i)=>`<button class="${at===index?'current':''}" data-do="re-jump" data-at="${at}">${i+1} · ${streetName[hand.history[at].street]}</button>`).join('')}<button data-do="re-jump" data-at="${last}">结算</button></div>`
    const tryRow=practice&&decision?`<p class="question">轮到你行动。你会怎么打？</p>
      <div class="trial-actions">${decision.actions.map((v,i)=>`<button class="soft" data-do="re-pick" data-id="${i}">${label(decision,v.action)}</button>`).join('')}</div>`:''
    const inner=`<div class="scroll">${felt(g)}${practice?'':controls}${tryRow||
      (decision?advice(decision,trial):`<p class="note">${g.result?'本手已结算，点击上方的决策节点重试。':g.actor===null?'下一步将继续发牌、收取盲注或结算。':'轮到'+g.players[g.actor].name+'行动。'} </p>`)}
      </div><div class="panel-actions"><button class="soft" data-do="${practice?'re-jump':'history'}" data-at="${index}">${practice?'查看原操作':'牌局记录'}</button><button class="action gold" data-do="${practice||trial?'re-book':'re-report'}">${practice||trial?'错题本':'本场报告'}</button></div>`
    open(frame('第 '+hand.handNo+' 手 · '+(practice?'重新挑战':'逐步复盘'),inner,'study','history'),keep)
    if (running) playTimer=setTimeout(()=>show(index+1,false,null,true),640)
  }
  function command(cmd,data) {
    if (cmd==='re-book'||cmd==='re-report') return showReport(cmd==='re-book')
    if(cmd==='re-play' && !running) {
      running=true
      return show(index+1,false,null,true)
    }
    cancel()
    switch(cmd) {
      case 're-play': return show(index,false,null,true)
      case 're-open':
        hand=records(getSession()).find(h=>h.handNo===+data.hand)
        return show(data.at===undefined?(heroDecisions(hand)[0]??0):+data.at)
      case 're-exercise':
        hand=getSession().drills[+data.id].hand
        return show(+data.at,true)
      case 're-back': return show(index-1,false,null,true)
      case 're-next': return show(index+1,false,null,true)
      case 're-jump': return show(+data.at,false,null,true)
      case 're-try': return show(index,true)
      case 're-pick': if (redoing && decision && !tried) return show(index,false,gradeAction(decision,decision.actions[+data.id].action))
    }
  }
  return {command,cancel}
}
