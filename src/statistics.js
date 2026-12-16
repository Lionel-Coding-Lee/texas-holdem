import { icon } from './art.js'
import { summarize } from './metrics.js'
import { fmt, signed, modeName } from './table.js'

const pct = n=>n==null?'—':(100*n).toFixed(1)+'%'
const decimal = n => n==null?'—':(n>0?'+':'')+Number(n.toFixed(1)).toLocaleString('zh-CN')
const tone = n => n>0?'profit':n<0?'loss':''
const definitions=[
  ['vpip','VPIP','主动入池率','翻牌前自愿跟注或加注的手数占比。盲注、前注不算主动投入。'],
  ['pfr','PFR','翻前加注率','翻牌前至少加注一次的手数占比。'],
  ['threeBet','3-Bet','再加注率','翻牌前有机会对首次加注再加注时，实际再加注的比例。'],
  ['af','AF','激进系数','翻后下注及加注次数除以跟注次数。没有跟注时显示横线。'],
  ['cbet','C-Bet','持续下注率','翻牌前最后加注者在翻牌圈有机会继续下注时，实际下注的比例。'],
  ['wtsd','WTSD','摊牌率','看到翻牌的手牌中进入摊牌的比例。'],
  ['wsd','W$SD','摊牌获胜率','进入摊牌后赢得任一底池的比例，平分也计入。'],
  ['bb100','BB/100','每百手净赢','每手净额除以当手大盲再折算到每百手。包含鱿鱼赏金。'],
]

export function metricGrid(metrics) {
  const values=summarize(metrics)
  return `<div class="metric-grid">${definitions.map(([key,name,label,desc])=>{
    const n=values[key]
    const value=key==='bb100'?decimal(n):key==='af'?n==null?'—':n.toFixed(2):pct(n)
    return `<div title="${desc}"><small>${name}</small><b class="${key==='bb100'?tone(n):''}">${value}</b><span>${label}</span></div>`
  }).join('')}</div>`
}
function graph(career) {
  const points=career.trend, hands=career.totals[0].hands
  if (!points.length) return '<p class="empty-stat">完成第一手后，这里会显示你的净赢曲线。</p>'
  const values=hands===points.length?[0,...points]:points
  const min=Math.min(0,...values), max=Math.max(0,...values)
  const y = n=>max===min?57:101-88*(n-min)/(max-min)
  const line = values.map((v,i)=>`${(6+516*i/(values.length-1)).toFixed(2)} ${y(v).toFixed(2)}`).join(' L')
  const end=values[values.length-1]
  return `<div class="career-chart">
    <div><strong>累计净赢</strong><b class="${tone(end)}">${decimal(end)} BB</b></div>
    <svg viewBox="0 0 528 115" aria-label="最近 ${points.length} 手净赢走势">
      <defs><linearGradient id="series" x1="0" x2="0" y2="1"><stop stop-color="#48d3ad" stop-opacity=".29"/><stop offset="1" stop-color="#48d3ad" stop-opacity="0"/></linearGradient></defs>
      <path d="M6 13H522 M6 57H522 M6 101H522" stroke="#a1c5bd21" stroke-dasharray="4 5"/>
      <path d="M6 ${y(0)}H522" stroke="#d7c08c7a"/>
      <path d="M${line}V111H6Z" fill="url(#series)"/>
      <path d="M${line}" stroke-linejoin="round" fill="none" stroke="#64dfbd" stroke-width="2.3"/>
      <circle cx="522" cy="${y(end)}" r="4.2" fill="#b0ffdf"/>
    </svg>
    <div><small>最近 ${points.length} 手</small><small>最低 ${decimal(min)}　最高 ${decimal(max)} BB</small></div>
  </div>`
}

function positions(career) {
  const rows=['UTG','UTG+1','LJ','HJ','CO','BTN','SB','BB']
  return `<p class="note">按当手的实际位置归类。单挑时，庄家兼小盲记在 BTN。</p>
    <table class="stat-table"><thead><tr><th>位置</th><th>手数</th><th>VPIP</th><th>PFR</th><th>净赢 BB</th><th>BB/100</th></tr></thead>
    <tbody>${rows.map(pos=>{
      const m=career.positions[pos], v=m?summarize(m):{}
      return `<tr><th>${pos}</th><td>${v.hands||0}</td><td>${pct(v.vpip)}</td><td>${pct(v.pfr)}</td><td class="${tone(v.bb)}">${decimal(v.bb)}</td><td class="${tone(v.bb100)}">${decimal(v.bb100)}</td></tr>`
    }).join('')}</tbody></table><p class="note">UTG 是大盲后的第一个位置。LJ 和 HJ 在 CO 之前，CO 在庄家 BTN 之前，SB、BB 为小盲和大盲。</p>`
}

function handMap(career,selection) {
  const ranks=[...'AKQJT98765432'], entries=Object.entries(career.starting)
  const peak=Math.max(1,...entries.map(([,m])=>Math.abs(m.bb)))
  const cells=ranks.flatMap((a,i)=>ranks.map((b,j)=>{
    const key=i===j?a+b:i<j?a+b+'s':b+a+'o'
    const data=career.starting[key]
    const alpha=data?.bb ? .21+.62*Math.sqrt(Math.abs(data.bb)/peak) : 0
    const color=data?.bb>0?'24,154,124':'194,81,84'
    return `<button data-do="starting" data-id="${key}" aria-pressed="${key===selection}" class="${data?'sampled':''} ${i===j?'diagonal':''}" style="--heat:rgba(${color},${alpha})">${key}</button>`
  })).join('')
  const m=career.starting[selection]
  return `<div class="map-key"><b>起手牌净赢</b><span class="profit">盈利</span><span class="loss">亏损</span><span>深灰为无样本</span></div>
    <div class="hand-map">${cells}</div>
    <div class="map-info" aria-live="polite">${selection?`<b>${selection}</b>${m?`<span>${fmt(m.hands)} 手 · 获胜 ${fmt(m.won)} 手</span><strong class="${tone(m.bb)}">${decimal(m.bb)} BB</strong>`:'<span>还没拿到过这组起手牌</span>'}`:'点选任意格子，查看手数与净赢。'}</div>
    <p class="note">上三角 s 表示同花色，下三角 o 表示不同花色，对角线为口袋对子。颜色深浅按累计净赢的绝对值变化。</p>`
}

function pastMatches(book) {
  const entries=book.career.matches
  const names={easy:'休闲',normal:'标准',hard:'挑战'}
  return `<p class="note">保留最近 100 场。提前重开时，只记录已结算的手牌，不计作完赛。</p>
    ${entries.length?entries.map(item=>{
      const time=item.started?new Date(item.started).toLocaleDateString('zh-CN'):'旧存档'
      return `<div class="past-match"><span><b>${modeName[item.mode]} · ${item.seats} 人</b><small>${time} · ${names[item.difficulty]} · ${item.hands} 手${item.points!=null?' · 悬赏 '+item.points:''}${item.buyIn?' · 买入 '+fmt(item.buyIn):''}</small></span><span>${item.rank?'第 '+item.rank+' 名':'已中止'}</span>
        <strong class="${tone(item.bb)}">${decimal(item.bb)} BB</strong></div>`
    }).join(''):'<p class="empty-stat">尚无已结束的牌局</p>'}`
}

export function statsBody(session,tab='overall',selection='') {
  const {book,prefs}=session
  const career=book.career
  const hero=career.totals[0]
  const tabs=[['overall','总览'],['positions','位置'],['starting','起手牌'],['matches','历史场次']]
  return `<div class="tabs">${tabs.map(([id,name])=>`<button class="${tab===id?'chosen':''}" data-do="stats-tab" data-id="${id}">${name}</button>`).join('')}</div>
  <div class="scroll stat-content">${tab==='starting'?handMap(career,selection):tab==='positions'?positions(career):
    tab==='matches'?pastMatches(book):`
    <div class="totals"><span>累计手数<b>${fmt(hero.hands)}</b></span><span>胜手数<b>${fmt(hero.won)}</b></span><span>完赛<b>${fmt(career.finished)}</b></span><span>夺冠<b>${fmt(career.titles)}</b></span></div>
    ${graph(career)}
    ${metricGrid(hero)}
    <details class="dictionary"><summary>指标说明与样本数 ${icon('down')}</summary>
     ${definitions.map(([key,n,l,d])=>`<p><b>${n}　${l}</b>${d}</p>`).join('')}
     <p>3-Bet 机会 ${hero.threeBetOpp} 次 · C-Bet 机会 ${hero.cbetOpp} 次 · 看到翻牌 ${hero.sawFlop} 次 · 摊牌 ${hero.showdown} 次</p>
    </details>
    <p class="note">各场数据仅保存在本机。横线表示暂无样本，少量手牌的结果容易波动。</p>`}
  </div>
  <div class="panel-actions"><button class="soft" data-do="hud" aria-pressed="${!!prefs.hud}">${icon('graph')}牌桌 HUD · ${prefs.hud?'开':'关'}</button><button class="action gold" data-do="close">返回牌桌</button></div>`
}
