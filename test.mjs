import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createHash} from 'node:crypto'

test('socket, stream and control boundaries',{timeout:30000},async t=>{
 const home=mkdtempSync(join(tmpdir(),'pots-'))
 const dir=join(home,'bots','ada')
 mkdirSync(dir,{recursive:true})
 const db=new DatabaseSync(join(dir,'bot.sqlite'))
 db.exec('CREATE TABLE pi_entries(id INTEGER PRIMARY KEY,conversation_id INTEGER,record TEXT)')
 const insert=db.prepare('INSERT INTO pi_entries VALUES(NULL,?,?)')
 // Include plain-string content, null/empty/malformed records, and parallel tool calls with toolCallId & isError
 insert.run(2,JSON.stringify({model:[{role:'user',content:'Plain string user prompt'}]}))
 insert.run(2,JSON.stringify({model:[{role:'system',content:null}]}))
 insert.run(2,'{broken json')
 const add=()=>insert.run(2,JSON.stringify({model:[{role:'assistant',content:[{type:'text',text:'Testing <img src=x> · 中文'},{type:'toolCall',id:'tc-a',name:'bash',arguments:{command:'cd /tmp/demo-repo && npm test'}},{type:'toolCall',id:'tc-b',name:'bash',arguments:{command:'echo second'}}],usage:{input:20,output:5,cacheRead:10,cost:{total:0.01}}}]}))
 add()
 insert.run(2,JSON.stringify({model:[{role:'toolResult',toolCallId:'tc-b',toolName:'bash',isError:true,content:[{type:'text',text:'B failed'}]}]}))
 insert.run(2,JSON.stringify({model:[{role:'toolResult',toolCallId:'tc-a',toolName:'bash',isError:false,content:[{type:'text',text:'A ok'}]}]}))
 const calls=[]
 const bot=createServer(async(req,res)=>{
 let result
 if(req.url==='/status')result={name:'Ada',version:'test',model:'pi-test'}
 if(req.url==='/context')result={used:42000,window:200000,compactAt:170000}
 if(req.url==='/children')result={children:[{id:'c1',conversationId:'2',title:'调度优化',since:123,activity:{calls:[{tool:'bash',command:'npm test',output:{line:'Running…'}}]}}]}
 if(req.url==='/tools')result={tools:[{name:'task'}]}
 if(req.url==='/tools/call'){
 let s=''
 for await(const c of req)s+=c
 calls.push(JSON.parse(s))
 result='OK'
 }
 res.end(JSON.stringify({ok:true,result}))
 })
 const win=process.platform==='win32'
 const name='pots-'+createHash('sha256').update(win?dir.toLowerCase():dir).digest('hex').slice(0,16)
 const sock=join(dir,'control.sock')
 bot.listen(win?'\\\\.\\pipe\\'+name:Buffer.byteLength(sock)<100?sock:join(tmpdir(),name+'.sock'))
 await once(bot,'listening')
 t.after(()=>{bot.close();db.close();rmSync(home,{recursive:true,force:true})})
 for(const control of [false,true]){
 const proc=spawn(process.execPath,['monitor.mjs','--no-pi',...(control?['--control']:[])],{env:{...process.env,POTS_HOME:home},stdio:['ignore','pipe','inherit']})
 try{
 const url=new URL(String((await once(proc.stdout,'data'))[0]).trim())
 assert.equal(url.hash,'')
 const origin=url.origin,headers={Origin:origin}
 assert.equal((await fetch(origin+'/events',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403)
 const r=await fetch(origin+'/events?child=c1')
 const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
 const read=async()=>JSON.parse((await reader.read()).value.slice(6))
 const data=await read()
 assert.equal(data.writable,control)
 assert.equal(data.agents[1].usage.total,control?70:35)
 assert.equal(data.agents[0].pwd,join(dir,'workspace'))
 assert.equal(data.agents[1].pwd,'/tmp/demo-repo')
 assert.deepEqual(data.agents[0].context,{used:42000,window:200000,compactAt:170000,pct:21})
 assert.deepEqual(data.agents[1].context,{used:35,window:200000,compactAt:null,pct:Math.round(35/200000*1000)/10})
 assert.equal(data.messages[0].text,'Plain string user prompt')
 assert.match(data.messages[1].text,/中文/)
 const callA=data.messages.find(m=>m.role==='toolCall'&&m.toolCallId==='tc-a')
 const callB=data.messages.find(m=>m.role==='toolCall'&&m.toolCallId==='tc-b')
 const resA=data.messages.find(m=>m.role==='toolResult'&&m.toolCallId==='tc-a')
 const resB=data.messages.find(m=>m.role==='toolResult'&&m.toolCallId==='tc-b')
 assert.ok(callA&&callB&&resA&&resB)
 assert.equal(resA.isError,false)
 assert.equal(resA.text,'A ok')
 assert.equal(resB.isError,true)
 assert.equal(resB.text,'B failed')
 if(!control){add();assert.equal((await read()).agents[1].usage.total,70)}
 await reader.cancel()
 const post=async(action,cid='2',hdrs=headers)=>(await fetch(origin+'/task',{method:'POST',headers:hdrs,body:JSON.stringify({action,child:'c1',message:'你好',cid})})).status
 assert.equal(await post('send'),control?200:403)
 if(control){
 assert.equal(await post('send','2',{Origin:'https://evil.example'}),403)
 assert.equal(await post('start'),400)
 assert.equal(await post('stop','3'),409)
 assert.equal(await post('interrupt'),200)
 assert.equal(await post('stop'),200)
 assert.deepEqual(calls.map(c=>c.arguments.action),['send','interrupt','stop'])
 assert.equal(calls[0].arguments.message,'你好')
 }
 }finally{proc.kill();await once(proc,'exit')}
 }
})

test('external agents are streamed read-only and blocked from POST /task',{timeout:30000},async t=>{
 const home=mkdtempSync(join(tmpdir(),'pots-ext-'))
 const dir=join(home,'bots','ada')
 const extDir=join(home,'external')
 mkdirSync(dir,{recursive:true})
 mkdirSync(extDir,{recursive:true})
 const db=new DatabaseSync(join(dir,'bot.sqlite'))
 db.exec('CREATE TABLE pi_entries(id INTEGER PRIMARY KEY,conversation_id INTEGER,record TEXT)')
 const {writeFileSync}=await import('node:fs')
 writeFileSync(join(extDir,'codex.json'),JSON.stringify({
  id:'ext-codex-1',
  kind:'codex',
  title:'External codex',
  state:'running',
  pid:process.pid,
  controllable:true,
  pwd:'/tmp/ext-repo',
  messages:[{id:'e1',role:'assistant',text:'hello from external agent'}]
 }))
 const calls=[]
 const hangFile=join(home,'hang-provider.mjs')
 writeFileSync(hangFile,`export default { name: 'hang', discover() { return new Promise(() => {}); } };\n`)
 const bot=createServer(async(req,res)=>{
  let result
  if(req.url==='/status')result={name:'Ada',version:'test',model:'pi-test'}
  if(req.url==='/context')result={used:1000,window:200000}
  if(req.url==='/children')result={children:[{id:'c1',conversationId:'2',title:'Child',since:123}]}
  if(req.url==='/tools')result={tools:[{name:'task'}]}
  if(req.url==='/tools/call'){let s='';for await(const c of req)s+=c;calls.push(JSON.parse(s));result='OK'}
  res.end(JSON.stringify({ok:true,result}))
 })
 const win=process.platform==='win32'
 const name='pots-'+createHash('sha256').update(win?dir.toLowerCase():dir).digest('hex').slice(0,16)
 const sock=join(dir,'control.sock')
 bot.listen(win?'\\\\.\\pipe\\'+name:Buffer.byteLength(sock)<100?sock:join(tmpdir(),name+'.sock'))
 await once(bot,'listening')
 t.after(()=>{bot.close();db.close();rmSync(home,{recursive:true,force:true})})

 const proc=spawn(process.execPath,['monitor.mjs','--control','--no-pi','--external-dir',extDir,'--provider',hangFile],{env:{...process.env,POTS_HOME:home},stdio:['ignore','pipe','inherit']})
 try{
  const url=new URL(String((await once(proc.stdout,'data'))[0]).trim())
  assert.equal(url.hash,'')
  const origin=url.origin,headers={Origin:origin}
  const r=await fetch(origin+'/events?child=ext-codex-1')
  const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
  const data=JSON.parse((await reader.read()).value.slice(6))
  await reader.cancel()
  assert.equal(data.writable,true)
  assert.equal(data.selected,'ext-codex-1')
  const c1=data.agents.find(a=>a.id==='c1')
  const ext=data.agents.find(a=>a.id==='ext-codex-1')
  assert.equal(c1.controllable,true)
  assert.equal(ext.controllable,false)
  assert.equal(ext.kind,'codex')
  assert.equal(ext.pwd,'/tmp/ext-repo')
  assert.equal(data.messages[0].text,'hello from external agent')
  const res=await fetch(origin+'/task',{method:'POST',headers,body:JSON.stringify({action:'send',child:'ext-codex-1',cid:ext.conversationId,message:'hijack'})})
  assert.ok(res.status===409||res.status===403)
  assert.equal(calls.length,0)
 }finally{proc.kill();await once(proc,'exit')}
})

test('monitor computes per-turn outputRate and rateSamples from pi_entries timestamps',{timeout:30000},async t=>{
 const home=mkdtempSync(join(tmpdir(),'pots-rate-'))
 const dir=join(home,'bots','ada')
 mkdirSync(dir,{recursive:true})
 const db=new DatabaseSync(join(dir,'bot.sqlite'))
 db.exec('CREATE TABLE pi_entries(id INTEGER PRIMARY KEY,conversation_id INTEGER,record TEXT)')
 const insert=db.prepare('INSERT INTO pi_entries VALUES(NULL,?,?)')
 const t0=Date.parse('2026-12-29T10:00:00.000Z')
 // Turn 1: user -> assistant in 2s with 60 output tokens (30 tok/s) and huge input/cacheRead
 insert.run(2,JSON.stringify({timestamp:t0,model:[{role:'user',content:'Start'}]}))
 insert.run(2,JSON.stringify({timestamp:t0+2000,model:[{role:'assistant',content:[{type:'toolCall',id:'tc1',name:'bash',arguments:{command:'sleep 10'}}],usage:{input:50000,cacheRead:20000,output:60}}]}))
 // Tool execution takes 20s (must be excluded from next turn's LLM time)
 insert.run(2,JSON.stringify({timestamp:t0+22000,model:[{role:'toolResult',toolCallId:'tc1',toolName:'bash',content:[{type:'text',text:'done'}]}]}))
 // Parallel second toolResult arrives 1s later; Turn 2 should measure from this last toolResult
 insert.run(2,JSON.stringify({timestamp:t0+23000,model:[{role:'toolResult',toolCallId:'tc2',toolName:'bash',content:[{type:'text',text:'done2'}]}]}))
 // Turn 2: assistant completes 4s after last toolResult with 100 output tokens (25 tok/s)
 insert.run(2,JSON.stringify({timestamp:t0+27000,model:[{role:'assistant',content:[{type:'text',text:'All good'}],usage:{input:60000,cacheRead:30000,output:100}}]}))
 const bot=createServer(async(req,res)=>{
  let result
  if(req.url==='/status')result={name:'Ada',version:'test',model:'pi-test'}
  if(req.url==='/context')result={used:1000,window:200000}
  if(req.url==='/children')result={children:[{id:'c1',conversationId:'2',title:'Rate test',since:t0}]}
  if(req.url==='/tools')result={tools:[]}
  res.end(JSON.stringify({ok:true,result}))
 })
 const win=process.platform==='win32'
 const name='pots-'+createHash('sha256').update(win?dir.toLowerCase():dir).digest('hex').slice(0,16)
 const sock=join(dir,'control.sock')
 bot.listen(win?'\\\\.\\pipe\\'+name:Buffer.byteLength(sock)<100?sock:join(tmpdir(),name+'.sock'))
 await once(bot,'listening')
 t.after(()=>{bot.close();db.close();rmSync(home,{recursive:true,force:true})})

 const proc=spawn(process.execPath,['monitor.mjs','--no-pi'],{env:{...process.env,POTS_HOME:home},stdio:['ignore','pipe','inherit']})
 try{
  const url=new URL(String((await once(proc.stdout,'data'))[0]).trim())
  const r=await fetch(url.origin+'/events?child=c1')
  const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
  const data=JSON.parse((await reader.read()).value.slice(6))
  await reader.cancel()
  const c1=data.agents.find(a=>a.id==='c1')
  assert.deepEqual(c1.usage.rateSamples,[30,25])
  assert.equal(c1.usage.outputRate,25)
  assert.equal(c1.usage.output,160)
 }finally{proc.kill();await once(proc,'exit')}
})
