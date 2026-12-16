import {chromium} from 'playwright'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {existsSync,readFileSync,mkdirSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import {webPage} from './artifacts.js'

const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:existsSync('/Applications/Google Chrome.app')?{channel:'chrome'}:{})
const page=await browser.newPage({viewport:{width:1280,height:820}})
const issues=[]
page.on('pageerror',e=>issues.push(e.message))
page.setDefaultTimeout(6000)
const state=()=>page.evaluate(()=>localStorage.getItem('holdem.single.v1'))
const go=async(cmd)=>page.locator('[data-do="'+cmd+'"]').first().click()
const enter=async()=>{await go('settings'); await go('save-home')}
async function snap(name){
  if (!process.env.CAPTURE) return
  mkdirSync('build',{recursive:true})
  await page.screenshot({path:'build/'+name+'.png',animations:'disabled'})
}
try {
  await page.context().setOffline(true)
  await page.goto(pathToFileURL(resolve(webPage)).href)
  const original=await state()
  await enter()
  await go('save-write')
  await page.fill('#save-name','练习桌')
  await go('save-store')
  await page.getByText('练习桌',{exact:true}).waitFor()
  await snap('slots')
  const download=page.waitForEvent('download')
  await go('save-export-file')
  const data=readFileSync(await (await download).path(),'utf8')
  assert.ok(data.length>100)
  await go('close')
  await go('fold')
  await go('skip')
  const finished=await state()
  assert.notEqual(finished,original)
  await enter()
  await go('save-load')
  await go('save-home')
  assert.equal(await state(),finished)
  await go('save-load')
  await go('save-apply')
  await page.reload()
  assert.deepEqual(JSON.parse(await state()),JSON.parse(original))
  await enter()
  await go('save-remove')
  await go('save-delete')
  assert.equal(await page.locator('.save-slot').count(),3)
  assert.equal(await page.locator('[data-do=save-load]').count(),0)
  await go('save-text')
  await page.fill('#save-code','not a save')
  await go('save-preview')
  await page.locator('#save-error:not(:empty)').waitFor()
  assert.equal(await state(),original)
  await page.fill('#save-code',data)
  await go('save-preview')
  await page.locator('[data-do=save-apply]').waitFor()
  await go('save-home')
  await page.setViewportSize({width:390,height:844})
  await snap('phone-slots')
  const choose=page.waitForEvent('filechooser')
  await go('save-import-file')
  await (await choose).setFiles({name:'跨设备.txt',mimeType:'text/plain',buffer:Buffer.from(data)})
  await go('save-apply')
  await page.locator('#overlay').waitFor({state:'hidden'})
  assert.equal(await state(),original)
  assert.deepEqual(issues,[])
  console.log('存档槽、重启、文件下载与载入、文本迁移和损坏档拒绝测试通过')
} catch(e){
  console.error(issues)
  await snap('failed-saves')
  throw e
} finally {await browser.close()}
