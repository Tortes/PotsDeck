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
const customWindows=new Map()
try{
 const parsed=JSON.parse(readFileSync(join(userHome,'.pi','agent','models.json'),'utf8'))
 const addModel=(provider,m)=>{
  if(!m||typeof m!=='object'||typeof m.contextWindow!=='number'||m.contextWindow<=0)return
  if(typeof m.id==='string'&&m.id){
   customWindows.set(m.id.toLowerCase(),m.contextWindow)
   if(provider)customWindows.set(`${provider}/${m.id}`.toLowerCase(),m.contextWindow)
  }
 }
 if(parsed?.providers&&typeof parsed.providers==='object'){
  for(const [provider,cfg] of Object.entries(parsed.providers)){
   if(Array.isArray(cfg?.models))for(const m of cfg.models)addModel(provider,m)
  }
 }else if(Array.isArray(parsed)){
  for(const m of parsed)addModel('',m)
 }else if(Array.isArray(parsed?.models)){
  for(const m of parsed.models)addModel('',m)
 }else if(parsed&&typeof parsed==='object'){
  for(const [k,v] of Object.entries(parsed)){
   if(typeof v==='number'&&v>0)customWindows.set(k.toLowerCase(),v)
   else if(v&&typeof v.contextWindow==='number'&&v.contextWindow>0)customWindows.set(k.toLowerCase(),v.contextWindow)
  }
 }
}catch{}
function lookupContextWindow(model){
 if(!model)return null
 const raw=String(model).trim().toLowerCase()
 if(!raw)return null
 if(customWindows.has(raw))return customWindows.get(raw)
 const short=raw.includes('/')?raw.slice(raw.lastIndexOf('/')+1):raw
 if(customWindows.has(short))return customWindows.get(short)
 if(/\b1m\b|\[1m\]/.test(raw))return 1_000_000
 if(raw.includes('gemini'))return 1_000_000
 if(raw.includes('gpt-6')||/gpt-5\.[456]/.test(raw))return 1_050_000
 if(/gpt-5\.[123]/.test(raw))return 400_000
 if(/gpt-4\.1/.test(raw))return 1_000_000
 if(raw.includes('gpt-5')||/\bo[134]\b/.test(raw)||/o[134]-/.test(raw))return 200_000
 if(raw.includes('gpt-4o')||raw.includes('gpt-4-turbo'))return 128_000
 if(raw.includes('claude'))return 200_000
 if(raw.includes('grok-4'))return 256_000
 if(raw.includes('grok'))return 131_072
 if(raw.includes('qwen'))return 131_072
 if(raw.includes('deepseek')||raw.includes('kimi')||raw.includes('glm')||raw.includes('minimax'))return 128_000
 return null
}
const usage=new Map()
const pwds=new Map()
const scan=db.prepare("SELECT id,conversation_id AS cid,record FROM pi_entries WHERE id>? ORDER BY id")
let last=0
function parseRecordMessages(record){
 if(typeof record!=='string')return []
 try{
  const parsed=JSON.parse(record)
  if(!Array.isArray(parsed?.model))return []
  return parsed.model.filter(m=>m&&typeof m==='object')
 }catch{
  return []
 }
}
function normalizeContentParts(content){
 if(Array.isArray(content))return content
 if(typeof content==='string')return [{type:'text',text:content}]
 if(content&&typeof content==='object')return [content]
 return []
}
function truncateText(text){
 return text.length>6000?text.slice(0,3000)+'\n…\n'+text.slice(-3000):text
}
function update(){
 for(const r of scan.iterate(last)){
 const k=String(r.cid)
 for(const msg of parseRecordMessages(r.record)){
  const u=msg.usage
  if(u&&typeof u==='object'){
   const a=usage.get(k)??{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}
   for(const field of ['input','output','cacheRead','cacheWrite'])a[field]+=u[field]||0
   const stepTokens=u.totalTokens??((u.input||0)+(u.output||0)+(u.cacheRead||0)+(u.cacheWrite||0))
   if(stepTokens>0)a.latest=stepTokens
   a.total+=stepTokens
   if(u.cost?.total!=null)a.cost=(a.cost||0)+u.cost.total
   usage.set(k,a)
  }
  for(const p of normalizeContentParts(msg.content)){
   if(!p||typeof p!=='object'||p.type!=='toolCall')continue
   const nextPwd=pwdFromToolCall(p.name,p.arguments,defaultWorkspace)
   if(nextPwd)pwds.set(k,nextPwd)
  }
 }
 last=r.id
 }
}
const history=db.prepare("SELECT id,record FROM pi_entries WHERE conversation_id=? ORDER BY id DESC LIMIT 80")
function messages(cid){
 return history.all(cid).reverse().flatMap(({id,record})=>{
 const msgs=parseRecordMessages(record)
 return msgs.flatMap((msg,mi)=>{
  const parts=normalizeContentParts(msg.content)
  const idPrefix=msgs.length>1?`${id}-${mi}`:String(id)
  if(msg.role==='toolResult'){
   const chunks=parts
    .map(p=>typeof p==='string'?p:(p?.type==='text'&&typeof p.text==='string'?p.text:null))
    .filter(t=>t!==null)
   const raw=chunks.join('\n')
   const partCallId=parts.find(p=>p&&typeof p==='object'&&(p.toolCallId||p.id))
   const toolCallId=msg.toolCallId||partCallId?.toolCallId||partCallId?.id||undefined
   if(!raw&&!toolCallId&&typeof msg.isError!=='boolean')return []
   const out={id:idPrefix+'-0',role:'toolResult',name:msg.toolName,text:truncateText(raw),time:msg.timestamp}
   if(toolCallId)out.toolCallId=toolCallId
   if(typeof msg.isError==='boolean')out.isError=msg.isError
   return [out]
  }
  return parts.flatMap((p,i)=>{
   if(typeof p==='string'){
    return p?[{id:idPrefix+'-'+i,role:msg.role,name:msg.toolName,text:truncateText(p),time:msg.timestamp}]:[]
   }
   if(!p||typeof p!=='object')return []
   const call=p.type==='toolCall'
   const text=call?JSON.stringify(p.arguments??{},null,2):p.type==='text'?p.text:null
   if(typeof text!=='string'||(!call&&!text))return []
   const out={id:idPrefix+'-'+i,role:call?'toolCall':msg.role,name:p.name||msg.toolName,text:truncateText(text),time:msg.timestamp}
   if(call){
    const toolCallId=p.id||p.toolCallId
    if(toolCallId)out.toolCallId=toolCallId
   }
   return [out]
  })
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
function resolveContext(c,isMain,model,u,mainModel,ctx){
 let used,win,compactAt
 if(isMain){
  used=typeof ctx?.used==='number'?ctx.used:(u?.latest??0)
  win=typeof ctx?.window==='number'?ctx.window:lookupContextWindow(model)
  compactAt=typeof ctx?.compactAt==='number'?ctx.compactAt:null
 }else{
  used=typeof c.context?.used==='number'?c.context.used:(u?.latest??0)
  win=typeof c.context?.window==='number'?c.context.window:(typeof c.contextWindow==='number'?c.contextWindow:((!c.model||c.model===mainModel)&&typeof ctx?.window==='number'?ctx.window:lookupContextWindow(model)))
  compactAt=typeof c.context?.compactAt==='number'?c.context.compactAt:null
 }
 const pct=win&&win>0?Math.min(100,Math.round((used/win)*1000)/10):null
 return {used,window:win??null,compactAt,pct}
}
async function snapshot(child){
 const [s,{children},ctx]=await Promise.all([ask('/status'),ask('/children'),ask('/context').catch(()=>null)])
 if(control&&Date.now()>checkAt){
 writable=await ask('/tools').then(r=>r.tools.some(t=>t.name==='task')).catch(()=>false)
 checkAt=Date.now()+30000
 }
 update()
 const agents=[{id:'Main',title:s.name||id,conversationId:'1',state:s.waiting?2:s.busy?0:5},...children.reverse().map(c=>({...c,state:c.stoppedAt?4:c.since?0:c.failed?3:c.endedAt?1:2}))].map(c=>{
  const isMain=c.id==='Main'
  const model=c.model||s.model
  const u=usage.get(String(c.conversationId))
  return {...c,model,usage:u,pwd:resolvePwd(c),context:resolveContext(c,isMain,model,u,s.model,ctx)}
 })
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
