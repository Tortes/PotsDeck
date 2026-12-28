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
 const add=()=>db.prepare('INSERT INTO pi_entries VALUES(NULL,2,?)').run(JSON.stringify({model:[{role:'assistant',content:[{type:'text',text:'Testing <img src=x> · 中文'},{type:'toolCall',name:'bash',arguments:{command:'cd /tmp/demo-repo && npm test'}}],usage:{input:20,output:5,cacheRead:10,cost:{total:0.01}}}]}))
 add()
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
 const proc=spawn(process.execPath,['monitor.mjs',...(control?['--control']:[])],{env:{...process.env,POTS_HOME:home},stdio:['ignore','pipe','inherit']})
 try{
 const url=new URL(String((await once(proc.stdout,'data'))[0]).trim())
 const origin=url.origin,headers={Authorization:'Bearer '+url.hash.slice(1),Origin:origin}
 assert.equal((await fetch(origin+'/events')).status,401)
 const r=await fetch(origin+'/events?child=c1',{headers})
 const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
 const read=async()=>JSON.parse((await reader.read()).value.slice(6))
 const data=await read()
 assert.equal(data.writable,control)
 assert.equal(data.agents[1].usage.total,control?70:35)
 assert.equal(data.agents[0].pwd,join(dir,'workspace'))
 assert.equal(data.agents[1].pwd,'/tmp/demo-repo')
 assert.deepEqual(data.agents[0].context,{used:42000,window:200000,compactAt:170000,pct:21})
 assert.deepEqual(data.agents[1].context,{used:35,window:200000,compactAt:null,pct:Math.round(35/200000*1000)/10})
 assert.match(data.messages[0].text,/中文/)
 if(!control){add();assert.equal((await read()).agents[1].usage.total,70)}
 await reader.cancel()
 const post=async(action,cid='2')=>(await fetch(origin+'/task',{method:'POST',headers,body:JSON.stringify({action,child:'c1',message:'你好',cid})})).status
 assert.equal(await post('send'),control?200:403)
 if(control){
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
