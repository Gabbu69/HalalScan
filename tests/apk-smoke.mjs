// Browser simulation of the bundled-reader path. Run against assets from a built APK.
// This exercises packaged bytes, not an Android camera, WebView or native plugins.
import {chromium} from "playwright"
import {readFile} from "node:fs/promises"
import {resolve,sep,extname} from "node:path"
import assert from "node:assert/strict"
const root=resolve(process.argv[2]||"artifacts/apk-assets")
const browser=await chromium.launch()
try{
 const context=await browser.newContext({serviceWorkers:"block"})
 await context.addInitScript(()=>{window.androidBridge={}})
 const blocked=[]
 await context.route("**/*",async route=>{
 const url=new URL(route.request().url())
 const path=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname))
 if(url.origin!=="https://localhost"||!path.startsWith(root+sep)||route.request().method()!=="GET"){
 blocked.push(url.pathname);return route.abort()
 }
 const mime={".js":"text/javascript",".html":"text/html",".css":"text/css",".png":"image/png",".woff2":"font/woff2",".svg":"image/svg+xml",".webmanifest":"application/manifest+json"}
 try{await route.fulfill({body:await readFile(path),contentType:mime[extname(path)]||"application/octet-stream"})}catch{blocked.push(url.pathname);await route.abort()}
 })
 const p=await context.newPage()
 p.on("pageerror",e=>console.error(e))
 await p.goto("https://localhost/")
 await p.getByRole("link",{name:"Label photo",exact:true}).click()
 for(const [lang,label] of [["eng","sugar, salt"],["fil","tubig, asin"],["ceb","tubig, asukar"],["ara","سكر ملح"]]){
 await p.locator("select").selectOption(lang)
 const bytes=await p.evaluate(label=>{
 const c=document.createElement('canvas');c.width=960;c.height=240;const g=c.getContext('2d')
 g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.fillStyle='black';g.font='84px Arial';g.textAlign="center";g.fillText(label,480,145)
 return c.toDataURL().split(',')[1]
 },label)
 await p.locator("input[type=file]").setInputFiles({name:"sample.png",mimeType:"image/png",buffer:Buffer.from(bytes,"base64")})
 await p.locator("#ingredients").waitFor({timeout:65000})
 const actual=await p.locator("#ingredients").inputValue()
 console.log(lang,actual)
 assert.equal(actual.trim(),label)
 await p.locator("#ingredients").fill("")
 }
 assert.deepEqual(blocked,[])
 console.log("Packaged assets only. All four generated labels matched.")
}finally{await browser.close()}