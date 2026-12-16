import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { step, newSession } from '../src/session.js'
import { act, legalActions } from '../src/engine.js'
import { webPage } from './artifacts.js'

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } :
  existsSync('/Applications/Google Chrome.app') ? { channel:'chrome' } : {})
const page=await browser.newPage({viewport:{width:1280,height:820}})
const errors=[]
page.setDefaultTimeout(4800)
page.on('pageerror',e=>errors.push(String(e)))
const click=cmd=>page.locator('[data-do="'+cmd+'"]').first().click()
const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('holdem.single.v1')))
async function set(s) {
  await page.evaluate(s=>localStorage.setItem('holdem.single.v1',JSON.stringify(s)),s)
  await page.reload()
  await page.locator('#hero').waitFor()
  assert.deepEqual(await state(),s)
}
async function screen(name) {
  if(!process.env.CAPTURE)return
  mkdirSync('build',{recursive:true})
  await page.waitForTimeout(260)
  await page.screenshot({path:'build/'+name+'.png',animations:'disabled'})
}
function finish(g,shove=false) {
  while(!g.game.result){
    const l=legalActions(g.game)
    if(!l)step(g)
    else if(shove&&l.canRaise)act(g.game,{type:'raise',to:l.maxRaiseTo})
    else act(g.game,{type:l.canCall?'call':'check'})
  }
}
try {
  await page.context().setOffline(true)
  await page.goto(pathToFileURL(resolve(webPage)).href)
  await click('new')
  assert.equal(await page.locator('.mode-select button').count(),8)
  await screen('modes15')
  await page.locator('.mode-select button').filter({hasText:'短牌'}).click()
  await click('restart')
  await click('confirm')
  assert.equal((await state()).game.deck.length,20)
  await click('help')
  const ranks=await page.locator('.ranks li b').allTextContents()
  assert.ok(ranks.indexOf('同花')<ranks.indexOf('葫芦'))
  await click('close')
  await click('analysis')
  await click('range')
  assert.equal(await page.locator('.range-grid button').count(),81)
  await click('close')
  await click('settings')
  await page.locator('[data-key=felt]').last().click()
  await page.locator('[data-key=back]').last().click()
  await page.locator('[data-key=heroAvatar]').last().click()
  await click('close')
  await page.reload()
  assert.equal(await page.locator('.me .animal-7').count(),1)
  await screen('short15')
  const cash=newSession({mode:'cash',seats:2})
  act(cash.game,{type:'fold'})
  step(cash)
  await set(cash)
  await click('rebuy')
  assert.equal((await state()).game.cash.buyIns[0],2010)
  assert.equal(await page.locator('[data-do=rebuy]').isDisabled(),true)
  await page.reload()
  await click('cash-out')
  assert.ok((await state()).game.cash.closed)
  await screen('cash15')
  await click('close')
  const dual=newSession({mode:'double',seats:8})
  while (dual.game.street!=='flop'||dual.game.actor!==0){
    const l=legalActions(dual.game)
    if (!l) step(dual)
    else act(dual.game,{type:l.canCall?'call':'check'})
  }
  await set(dual)
  assert.equal(await page.locator('#board .face').count(),6)
  await screen('twin15')
  await click('analysis')
  assert.match(await page.locator('.analysis').innerText(),/两面权益/)
  await click('close')
  finish(dual)
  await set(dual)
  await screen('twin15end')
  await click('history')
  assert.match(await page.locator('.log').innerText(),/B 面/)
  await click('re-open')
  await page.locator('[data-do=re-jump]').last().click()
  assert.equal(await page.locator('.review-board .face').count(),10)
  await click('close')
  const bomb=newSession({mode:'bomb',seats:3,bombBB:2})
  assert.equal(bomb.game.street,'flop')
  while(bomb.game.actor!==0)act(bomb.game,{type:'check'})
  await set(bomb)
  assert.equal(await page.locator('#board .face').count(),3)
  const hunter=newSession({mode:'hunter',runTwice:true,seats:8})
  finish(hunter,true)
  await set(hunter)
  assert.equal(await page.locator('#board .face').count(),10)
  await click('ranking')
  assert.match(await page.locator('.ranking').innerText(),/悬赏/)
  await click('close')
  await page.setViewportSize({width:390,height:844})
  await screen('phone-hunter')
  await set(dual)
  await screen('phone-twin')
  await set(cash)
  await screen('phone-cash')
  await click('new')
  await screen('phone-modes')
  assert.deepEqual(errors,[])
  console.log('多玩法、双面分析及结算回放、现金桌、猎人赛与外观测试通过。')
} catch(e) {
  console.error(errors)
  await screen('failed15')
  throw e
} finally {await browser.close()}
