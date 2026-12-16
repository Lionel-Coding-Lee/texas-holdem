import { MAX_SAVE_CHARS, deleteSlot, exportSave, importSave, listSlots, readSlot, saveSlot } from './saves.js'
import { frame } from './panels.js'
import { modeName,fmt } from './table.js'
import { icon } from './art.js'

const escape = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const time = n=>n==null?'旧版存档未记录时间':new Date(n).toLocaleString('zh-CN',{hour12:false})
const line = meta=>`${modeName[meta.mode]} · ${meta.seats} 人 · 第 ${meta.handNo} 手 · 筹码 ${fmt(meta.stack)}`
const action=(cmd,label,slot='',style='soft')=>`<button class="${style}" data-do="save-${cmd}" data-slot="${slot}">${label}</button>`
function savePage(s){
  const game=s.game
  const slots=listSlots().map(meta=>{
    const {slot}=meta
    const content=meta.unavailable?'无法访问本机存储':meta.invalid?'备份无法读取':meta.empty?'空槽位':escape(meta.name)
    return `<section class="save-slot">
      <div class="slot-label"><em>0${slot}</em><span><b>${content}</b>
        ${!meta.empty&&!meta.invalid&&!meta.unavailable?`<small>${line(meta)}<br>${time(meta.savedAt)}</small>`:''}</span>
      </div><div class="slot-actions">${meta.unavailable?'':action('write',meta.empty?'存入':'覆盖',slot)}
        ${!meta.empty&&!meta.unavailable?(meta.invalid?'':action('load','载入',slot))+action('remove','删除',slot,'remove-save'):''}</div>
    </section>`
  }).join('')
  return `<div class="tabs"><button data-do="new-tab">新牌局</button><button data-do="prefs-tab">游戏偏好</button><button class="chosen" data-do="save-home">存档管理</button></div>
    <div class="scroll"><div class="live-save"><b>当前进度</b><span>${modeName[game.mode]} · 第 ${game.handNo} 手 · ${fmt(game.players[0].stack)} 筹码</span></div>
    <h3>手动备份</h3>${slots}
    <h3>跨设备迁移</h3>
    <div class="save-file">${action('export-file','导出文件')+action('import-file','导入文件')+action('text','复制或粘贴')}</div>
    <input type="file" id="save-file" accept=".txt,text/plain" hidden>
    <p class="note">备份包括牌局、战绩、错题、训练进度和偏好，不包含其他槽位。存档含未发牌堆，请自行保管。</p>
    </div><div class="panel-actions"><button class="action gold" data-do="close">返回牌桌</button></div>`
}
function dialog(title,inner,buttons) {
  return frame(title,`<div class="scroll">${inner}</div>
    <div class="panel-actions">${action('home','返回')}${buttons}</div>`,'save-panel','history')
}

export function saveController(open,getSession,apply,toast,getTraining=()=>null) {
  let pending=null
  function error(text){
    const node=document.querySelector('#save-error')
    if (node) node.textContent=text
    else toast(text)
  }
  function home(message) {
    pending=null
    open(frame('游戏设置',savePage(getSession()),'save-panel settings','settings'))
    if (message) toast(message)
  }
  function preview(transfer) {
    const {meta}=transfer
    pending=transfer
    open(dialog('确认载入',`<h3>${escape(meta.name||'外部存档')}</h3>
      <p>${line(meta)}<br>${time(meta.savedAt)}</p>
      <p class="note">确认后将替换当前自动存档，包括牌局、统计和偏好。${transfer.training?'训练历史也会替换，共 '+transfer.training.attempts+' 次练习。':'此存档没有训练数据，本机练习进度将保留。'}三个手动槽位保持原样。要保留当前进度，请先返回存入空槽。</p>
      <p id="save-error" role="alert"></p>`,action('apply','确认载入','','action gold')))
  }
  function fromText(text) {
    if (!text?.trim()) throw Error('请选择文件或粘贴存档文本')
    preview(importSave(text.trim()))
  }
  async function command(cmd,data) {
    const slot=+data.slot
    const node=document.querySelector('.panel')
    const api=window.webkit?.messageHandlers
    try {
      switch(cmd) {
        case 'save-home':return home()
        case 'save-write': {
          const meta=listSlots()[slot-1]
          const name=meta.name||'牌局 '+slot
          open(dialog('备份到槽位 '+slot,`<label>备份名称<input id="save-name" type="text" maxlength="24" value="${escape(name)}" autocomplete="off"></label>
            <p class="note">${meta.empty?'将保存当前的牌桌状态与累计战绩。':'确认后将替换这个槽位中的旧备份。'}</p>
            <p id="save-error" role="alert"></p>`,action('store',meta.empty?'保存':'确认覆盖',slot,'action gold')))
          document.querySelector('#save-name').select()
          return
        }
        case 'save-store':
          saveSlot(slot,document.querySelector('#save-name').value.trim(),getSession(),getTraining())
          return home('已保存到槽位 '+slot)
        case 'save-load':return preview(readSlot(slot))
        case 'save-apply':
          if (pending) {
            apply(pending)
            pending=null
          }
          return
        case 'save-remove':
          open(dialog('删除备份',`<p>确定删除槽位 ${slot} 中的备份吗？不会改动当前牌局。</p>`,action('delete','确认删除',slot,'action fold')))
          return
        case 'save-delete':deleteSlot(slot);return home('已删除备份')
        case 'save-import-file': {
          if (api?.importSave) {
            const input=await api.importSave.postMessage(null)
            if (node?.isConnected && input!=null) fromText(input)
          } else document.querySelector('#save-file').click()
          return
        }
        case 'save-export-file': {
          const text=exportSave(getSession(),getTraining())
          if(api?.exportSave) {
            const ok=await api.exportSave.postMessage(text)
            if(ok) toast('存档已导出')
          } else {
            const link=document.createElement('a')
            link.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
            link.download='德州扑克存档-'+new Date().toISOString().slice(0,10)+'.txt'
            document.body.append(link)
            link.click()
            link.remove()
            setTimeout(()=>URL.revokeObjectURL(link.href),30000)
          }
          return
        }
        case 'save-text':
          open(dialog('复制或粘贴存档',`<p>下方是当前进度。可复制到其他设备，也可以选中全部内容后粘贴另一份存档，先预览再载入。</p>
            <textarea id="save-code" aria-label="存档文本" maxlength="${MAX_SAVE_CHARS}" spellcheck="false" autocomplete="off"></textarea><p id="save-error" role="alert"></p>`,action('copy','复制')+action('preview','预览','','action gold')))
          document.querySelector('#save-code').value=exportSave(getSession(),getTraining())
          return
        case 'save-copy': {
          const box=document.querySelector('#save-code')
          box.select()
          if (!document.execCommand('copy')) {
            try { await navigator.clipboard.writeText(box.value) }
            catch { return error('已选中全部内容，请使用系统复制快捷键。') }
          }
          return toast('已复制存档')
        }
        case 'save-preview':return fromText(document.querySelector('#save-code').value)
      }
    } catch(err) {
      error(err.message||'存档操作失败，请使用文本迁移')
    }
  }
  async function file(input) {
    const f=input.files[0]
    if (!f) return
    input.value=''
    try {
      if (f.size>MAX_SAVE_CHARS+4) throw Error('存档文件过大')
      const text=await f.text()
      if (input.isConnected) fromText(text)
    } catch(err) { error(err.message||'无法读取文件') }
  }
  return {command,file}
}
