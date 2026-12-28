import { createHash } from "node:crypto";
import { request } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const windows = process.platform === "win32";

function controlSocket(botFolder) {
  const socket = join(botFolder, "control.sock");
  const name = `pots-${createHash("sha256").update(windows ? botFolder.toLowerCase() : botFolder).digest("hex").slice(0, 16)}`;
  if (windows) return `\\\\.\\pipe\\${name}`;
  return Buffer.byteLength(socket) < 100 ? socket : join(tmpdir(), `${name}.sock`);
}
import {randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {parseArgs} from 'node:util'

const {values:{control,bot,port}}=parseArgs({options:{control:{type:'boolean'},bot:{type:'string'},port:{type:'string',default:'0'}}})
const userHome=homedir()
const root=resolve(process.env.POTS_HOME || join(userHome,'.pots'),'bots')
const ids=readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>d.name)
const id=bot??(ids.length===1?ids[0]:null)
if(!ids.includes(id)) throw Error('Choose --bot <id> from '+ids.join(', '))
const folder=join(root,id)
const defaultWorkspace=join(folder,'workspace')
const db=new DatabaseSync(join(folder,'bot.sqlite'),{readOnly:true})
const key=randomBytes(32).toString('hex')
function ask(path,body){
 return new Promise((done,fail)=>{
 const req=request({socketPath:controlSocket(folder),path,method:body?'POST':'GET',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(body?30000:5000)},async res=>{
 try{
 res.setEncoding('utf8')
 let s=''
 for await(const chunk of res)s+=chunk
 const r=JSON.parse(s)
 if(!r.ok)throw Error(r.error||'Pots error')
 done(r.result)
 }catch(e){fail(e)}
 })
 req.on('error',fail).end(JSON.stringify(body))
 })
}
const expandHome=p=>p==='~'?userHome:p.startsWith('~/')?join(userHome,p.slice(2)):p
function pwdFromCommand(cmd,base){
 let cur=base,found=false
 for(const seg of cmd.split(/&&|\|\||;|\n/)){
  const m=seg.match(/^\s*cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))/)
  if(!m)continue
  const raw=(m[1]??m[2]??m[3]).trim()
  if(!raw||raw==='-'||raw.includes('$'))continue
  cur=resolve(cur,expandHome(raw))
  found=true
 }
 if(found)return cur
 const gm=cmd.match(/\bgit\s+-C\s+(?:"([^"]+)"|'([^']+)'|(\S+))/)
 if(gm){
  const raw=(gm[1]??gm[2]??gm[3]).trim()
  if(raw&&!raw.includes('$'))return resolve(base,expandHome(raw))
 }
 return null
}
function pwdFromToolCall(name,args,base){
 if(!args||typeof args!=='object')return null
 if(typeof args.cwd==='string'&&args.cwd.trim())return resolve(base,expandHome(args.cwd.trim()))
 if((name==='bash'||name==='shell')&&typeof args.command==='string')return pwdFromCommand(args.command,base)
 if((name==='grep'||name==='find')&&typeof args.path==='string'&&args.path.trim())return resolve(base,expandHome(args.path.trim()))
 if((name==='read'||name==='write'||name==='edit')&&typeof args.path==='string'&&args.path.trim())return dirname(resolve(base,expandHome(args.path.trim())))
 return null
}
const usage=new Map()
const pwds=new Map()
const scan=db.prepare("SELECT id,conversation_id AS cid,json_extract(record,'$.model[0].usage') AS u,json_extract(record,'$.model[0].content') AS c FROM pi_entries WHERE id>? ORDER BY id")
let last=0
function update(){
 for(const r of scan.iterate(last)){
 const k=String(r.cid)
 if(r.u){
 const u=JSON.parse(r.u)
 const a=usage.get(k)??{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}
 for(const field of ['input','output','cacheRead','cacheWrite'])a[field]+=u[field]||0
 a.latest=u.totalTokens??((u.input||0)+(u.output||0)+(u.cacheRead||0)+(u.cacheWrite||0))
 a.total+=a.latest
 if(u.cost?.total!=null)a.cost=(a.cost||0)+u.cost.total
 usage.set(k,a)
 }
 if(r.c){
 const content=JSON.parse(r.c)
 if(Array.isArray(content)){
  for(const p of content){
   if(p?.type!=='toolCall')continue
   const nextPwd=pwdFromToolCall(p.name,p.arguments,defaultWorkspace)
   if(nextPwd)pwds.set(k,nextPwd)
  }
 }
 }
 last=r.id
 }
}
const history=db.prepare("SELECT id,json_extract(record,'$.model[0]') AS m FROM pi_entries WHERE conversation_id=? ORDER BY id DESC LIMIT 80")
function messages(cid){
 return history.all(cid).reverse().flatMap(({id,m})=>{
 const msg=JSON.parse(m)
 if(!msg)return []
 const parts=Array.isArray(msg.content)?msg.content:[{type:'text',text:msg.content}]
 return parts.flatMap((p,i)=>{
 const call=p?.type==='toolCall'
 const text=call?JSON.stringify(p.arguments,null,2):p?.type==='text'?p.text:null
 return typeof text==='string'&&text?[{id:id+'-'+i,role:call?'toolCall':msg.role,name:p.name||msg.toolName,text:text.length>6000?text.slice(0,3000)+'\n…\n'+text.slice(-3000):text,time:msg.timestamp}]:[]
 })
 })
}
let writable=false,checkAt=0
function resolvePwd(c){
 if(c.pwd||c.cwd)return c.pwd||c.cwd
 const calls=c.activity?.calls
 if(Array.isArray(calls)){
  for(let i=calls.length-1;i>=0;i--){
   const cmd=calls[i]?.command
   if(typeof cmd==='string'){
    const livePwd=pwdFromCommand(cmd,defaultWorkspace)
    if(livePwd)return livePwd
   }
  }
 }
 return pwds.get(String(c.conversationId))||defaultWorkspace
}
async function snapshot(child){
 const [s,{children}]=await Promise.all([ask('/status'),ask('/children')])
 if(control&&Date.now()>checkAt){
 writable=await ask('/tools').then(r=>r.tools.some(t=>t.name==='task')).catch(()=>false)
 checkAt=Date.now()+30000
 }
 update()
 const agents=[{id:'Main',title:s.name||id,conversationId:'1',state:s.waiting?2:s.busy?0:5},...children.reverse().map(c=>({...c,state:c.stoppedAt?4:c.since?0:c.failed?3:c.endedAt?1:2}))].map(c=>({...c,model:c.model||s.model,usage:usage.get(String(c.conversationId)),pwd:resolvePwd(c)}))
 const a=agents.find(c=>c.id===child)||agents[0]
 return {id,version:s.version,home:userHome,writable,agents,selected:a.id,messages:messages(a.conversationId)}
}
const assets=new Map(['index.html','app.js'].map(f=>['/'+f,readFileSync(new URL(f,import.meta.url))]))
const server=createServer(async(req,res)=>{
 const host='127.0.0.1:'+server.address().port
 const reject=(code,msg='Denied')=>{res.writeHead(code);res.end(msg)}
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
 res.setHeader('Referrer-Policy','no-referrer')
 if(req.headers.host!==host)return reject(403)
 const url=new URL(req.url,'http://'+host)
 const path=url.pathname==='/'?'/index.html':url.pathname
 if(assets.has(path)){
 res.writeHead(200,{'Content-Type':(path.endsWith('js')?'text/javascript':'text/html')+'; charset=utf-8'})
 return res.end(assets.get(path))
 }
 if(req.headers.authorization!=='Bearer '+key)return reject(401)
 if(path==='/events'&&req.method==='GET'){
 res.writeHead(200,{'Content-Type':'text/event-stream'})
 let prev='',timer
 res.on('close',()=>clearTimeout(timer))
 async function tick(){
 let data
 try{data=JSON.stringify(await snapshot(url.searchParams.get('child')))}
 catch(e){data=JSON.stringify({error:e.message})}
 if(res.destroyed)return
 const ok=res.write(data===prev?': ping\n\n':'data: '+data+'\n\n')
 prev=data
 const schedule=()=>{timer=setTimeout(tick,1500)}
 if(ok)schedule();else res.once('drain',schedule)
 }
 return tick()
 }
 if(path!=='/task'||req.method!=='POST'||!control||!writable||req.headers.origin!=='http://'+host)return reject(403)
 try{
 let body=''
 req.setEncoding('utf8')
 for await(const part of req){body+=part;if(body.length>32000)return reject(413)}
 const {child,action,message,cid}=JSON.parse(body)
 if(!['send','interrupt','stop'].includes(action))return reject(400)
 const c=(await ask('/children')).children.find(x=>x.id===child&&x.conversationId===cid)
 if(!c||c.stoppedAt||(action==='interrupt'&&!c.since))return reject(409,'Child changed')
 const args={action,child}
 if(action==='send'){
 if(typeof message!=='string'||!message.trim())return reject(400)
 args.message=message
 }
 const result=await ask('/tools/call',{name:'task',arguments:args})
 res.end(JSON.stringify(result))
 }catch(e){reject(502,e.message)}
})
server.listen(Number(port),'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+'/#'+key))
