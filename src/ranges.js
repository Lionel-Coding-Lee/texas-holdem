import {startingClass} from './metrics.js'
const pct = n => Number((n*100).toFixed(1))+'%'
const rounds={open:'开池',isolate:'隔离加注','3-bet':'3-Bet','4-bet':'4-Bet','5-bet+':'5-Bet 及以上',push:'主动推牌','call-push':'面对推牌'}
export function rangeBody(g,grid,selected) {
  const {model,cells,spot,mix} = grid
  const chosen=selected||startingClass(g)
  const current=cells.find(c=>c.label===chosen)
  const push=model==='push-fold'
  const caption=push?'单挑短码推弃模型':'当前局面的翻前参考范围'
  const size=Math.sqrt(cells.length)
  const passive=mix.check>0?'过牌':'跟注'
  const labels=[push?'推牌':'加注',passive,'弃牌']
  const amounts=c=>[c.raise,c.call+c.check,c.fold]
  const summary=c=>amounts(c).map((f,i)=>amounts(mix)[i]>0 ?
    `<span class="frequency-${i}">${labels[i]} ${pct(f)}</span>`:'').join('')
  return `<div class="scroll stat-content">
    <div class="range-heading"><b>${spot.position} · ${rounds[spot.round]||spot.round}</b><span>有效筹码 ${Number(spot.depth.toFixed(2))} BB</span></div>
    <div class="map-key chart-key">${summary(mix)}</div>
    <div class="hand-map range-grid" style="grid-template-columns:repeat(${size},1fr)">
    ${cells.map(c=>`<button data-do="range" data-id="${c.label}" aria-pressed="${current===c}" style="--r:${c.raise*100}%;--c:${(1-c.fold)*100}%">${c.label}</button>`).join('')}
    </div>
    <div class="map-info range-detail"><b>${chosen}</b>${summary(current)}</div>
    <p class="note">${caption}。点选格子可查看每组底牌的参考频率。总比例按组合数加权，未叠加末圈名次偏好。${push?'此处只求解推牌与弃牌、跟注与弃牌的简化博弈。':'多人范围按位置、深度、价格和行动历史估算。'}</p>
  </div><div class="panel-actions"><button class="soft" data-do="analysis">返回分析</button><button class="action gold" data-do="close">返回牌桌</button></div>`
}
