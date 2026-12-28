    const face = (i) =>
      '<span class="face" style="--bg:' +
      ["#a6ded1", "#c5cafa", "#ffdeb0", "#d5eab1", "#ffc9cf", "#c9e5ff", "#e0d2f9"][i] +
      '"><svg width="26" height="26" viewBox="0 0 26 26"><path fill="currentColor" d="M5 8h16v3h3v10H2V11h3zM' +
      (i % 2 ? "5 4h3v4H5zM18 4h3v4h-3" : "11 3h4v5h-4") +
      'z"/><path fill="white" d="M7 13h3v4H7zM16 13h3v4h-3z"/></svg></span>';
const $=id=>document.getElementById(id)
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fmt=x=>x==null?'—':x.toLocaleString('en-US')
const avatar=id=>face([...id].reduce((n,c)=>(n*31+c.charCodeAt(0))%7,0))
const colors=['#16a679','#8493b3','#e6ab42','#e16969','#adb5bb','#8493b3']
const drafts=new Map(), nav=document.querySelector('nav')
let en=localStorage.lang==='en',dark=localStorage.theme==='dark',data,stream,busy=false,manual=false,lastFeed=''
const t=(zh,english)=>en?english:zh
const status=i=>t(['进行中','已完成','等待中','失败','已停止','空闲'],['Running','Done','Waiting','Failed','Stopped','Idle'])[i]
const current=()=>data.agents.find(a=>a.id===data.selected)
const row=(name,value)=>`<div class="row"><small>${name}</small><b>${esc(value)}</b></div>`
if(location.hash)sessionStorage.key=location.hash.slice(1)
history.replaceState(null,'','/')
const headers={Authorization:'Bearer '+sessionStorage.key}
function list(){
 if(!data)return
 const children=data.agents.slice(1)
 $('totals').innerHTML=row(t('全部子任务','All children'),children.length)+colors.slice(0,5).map((color,i)=>row(`<em style="background:${color}"></em>${status(i)}`,children.filter(a=>a.state===i).length)).join('')
 $('list').innerHTML=data.agents.map((a,i)=>{
 if(![a.title,a.id,a.model].join(' ').toLowerCase().includes($('q').value.toLowerCase()))return ''
 return `<button data-i="${i}" class="${a.id===data.selected?'active':''}">${avatar(a.id)}<span><b>${esc(a.id)}</b><br><small>${esc(a.title)}</small><span class="usage"><span>${esc(a.model)}</span><b>${fmt(a.usage?.total)} tokens</b></span></span><i title="${status(a.state)}" class="push dot" style="background:${colors[a.state]}"></i></button>`
 }).join('')
}
function draw(){
 document.documentElement.lang=en?'en':'zh'
 document.documentElement.classList.toggle('dark',dark)
 $('lang').textContent=t('EN','中文')
 $('theme').textContent=dark?t('☀ 浅色','☀ Light'):t('☾ 深色','☾ Dark')
 $('info').textContent=t('详情','Details')
 document.querySelector('.crumb').textContent=t('　Agent 控制台','　Agent console')
 $('q').placeholder=t('搜索 Agent 或任务…','Search agents…')
 $('send').textContent=t('发送 ↑','Send ↑')
 $('txt').disabled=$('send').disabled=true
 if(!data){$('head').replaceChildren();return}
 list()
 const a=current(),u=a.usage||{},id=esc(a.id)
 const can=data.writable&&a.id!=='Main'&&a.state!==4
 if(!can)manual=false
 $('live').textContent=data.id+' · '+(data.writable?t('在线','Live'):t('只读','Read only'))
 $('head').innerHTML=`<div><strong>${id} · ${esc(a.title)}</strong><br><small>${status(a.state)} · ${esc(a.model)}</small></div><div class="push"></div>`+(can?`<button class="green" id="take">${manual?t('退出','Exit'):t('接管','Control')}</button>`+(manual?(a.state===0?`<button id="interrupt">${t('中断','Interrupt')}</button>`:'')+`<button id="stop">${t('停止','Stop')}</button>`:''):'')
 $('txt').disabled=$('send').disabled=!manual||busy
 $('txt').placeholder=manual?t('给当前 Child 插话…','Message this child…'):can?t('点击接管后发送指令','Select Control to send instructions'):t('只读会话','Read-only session')
 $('hint').textContent=manual?t('Main 仍可派单 · Ctrl+Enter','Main can still send tasks · Ctrl+Enter'):t('最近 80 条记录','Latest 80 entries')
 const summary=`<div class="summary"><b>${id} · ${status(a.state)}</b><p>${esc(a.model)}</p><strong>${fmt(u.total)}</strong> tokens<div class="split"><i style="width:${100*(u.input||0)/((u.input+u.output)||1)}%"></i></div>`+
 row(t('输入','Input'),fmt(u.input))+row(t('输出','Output'),fmt(u.output))+row(t('缓存读','Cache read'),fmt(u.cacheRead))+row(t('缓存写','Cache write'),fmt(u.cacheWrite))+row(t('最近调用','Last call'),fmt(u.latest))+row(t('记录费用','Reported cost'),u.cost==null?'—':'$'+u.cost.toFixed(4))+'</div>'
 $('mini').innerHTML=summary
 $('side').innerHTML=`<button id="close">×</button><div class="mobileSummary">${summary}</div><h3>${esc(a.title)}</h3>`+row('Pots',data.version)+row('Bot',data.id)+row('ID',a.conversationId)+row(t('上级','Parent'),a.parent||(a.id==='Main'?'—':'Main'))+row(t('开始','Started'),a.startedAt?new Date(a.startedAt).toLocaleString():'—')+esc(a.failed)
 const html=data.messages.map(m=>{
 const text=esc(m.text)
 if(m.role==='user')return `<div class="bubble">${text}</div>`
 if(m.role==='assistant')return `<div class="row">${avatar(a.id)}<b>${id}</b><time>${m.time?new Date(m.time).toLocaleTimeString():''}</time></div><div class="msg">${text}</div>`
 return `<details id="m${esc(m.id)}"><summary>${m.role==='toolCall'?'→':'←'} ${esc(m.name||m.role)} · ${esc(m.text.slice(0,80))}</summary><pre>${text}</pre></details>`
 }).join('')+(a.activity?.calls||[]).map(c=>`<pre>● ${esc(c.tool)} ${esc(c.command)}\n${esc(c.output?.line)}</pre>`).join('')+(a.failed?`<pre>${esc(a.failed)}</pre>`:'')
 const feed=$('feed')
 if(html!==lastFeed){
 const follow=!lastFeed||feed.scrollHeight-feed.scrollTop-feed.clientHeight<64
 const opened=[...feed.querySelectorAll('details[open]')].map(d=>d.id)
 feed.innerHTML=html||t('暂无可显示的消息','No visible messages yet')
 for(const key of opened)if($(key))$(key).open=true
 if(follow)feed.scrollTop=feed.scrollHeight
 lastFeed=html
 }
}
async function connect(child='Main'){
 stream?.abort()
 const controller=stream=new AbortController()
 data=null;manual=false;lastFeed=null
 $("txt").value=""
 for(const el of ['feed','mini','side','list','totals'])$(el).replaceChildren()
 $('live').textContent='…'
 draw()
 try{
 const r=await fetch('/events?child='+encodeURIComponent(child),{headers,signal:controller.signal})
 if(r.status===401){$('feed').textContent=t('请打开终端中的完整链接','Open the full URL from your terminal');return}
 if(!r.ok)throw Error(r.status)
 let buffer=''
 for await(const chunk of r.body.pipeThrough(new TextDecoderStream())){
 if(controller.signal.aborted)return
 buffer+=chunk
 const parts=buffer.split('\n\n')
 buffer=parts.pop()
 for(const line of parts){
 if(!line.startsWith('data: '))continue
 const next=JSON.parse(line.slice(6))
 if(next.error)throw Error(next.error)
 if(next.selected!==child)return connect()
 if(!data||current().conversationId!==next.agents.find(a=>a.id===child).conversationId){manual=false;$('txt').value=drafts.get(child)||''}
 data=next;draw()
 }
 }
 throw Error('EOF')
 }catch(e){
 if(controller.signal.aborted)return
 data=null;draw()
 $('live').textContent=t('重连中','Retrying')
 $('feed').textContent=e.message
 setTimeout(()=>{if(!controller.signal.aborted)connect(child)},3000)
 }
}
async function task(action){
 if(!manual||busy||!data)return
 const a=current(),message=$('txt').value
 if(action==='send'&&!message.trim())return
 if(action!=='send'&&!confirm(a.id+' · '+(action==='stop'?t('永久停止该任务及其子任务？','Permanently stop this child and descendants?'):t('中断当前工具？','Interrupt active tools?'))))return
 busy=true;draw()
 try{
 const r=await fetch('/task',{method:'POST',headers,body:JSON.stringify({child:a.id,cid:a.conversationId,action,message})})
 const result=await r.text()
 if(!r.ok)throw Error(result)
 if(action==='send'){drafts.delete(a.id);if(data?.selected===a.id)$('txt').value=''}
 alert(a.id+' · '+JSON.parse(result))
 }catch(e){alert(t('请先核对执行状态，勿重复提交。','Verify status before retrying. ')+e.message)}
 finally{busy=false;draw()}
}
$('txt').oninput=()=>drafts.set(data.selected,$('txt').value)
$('txt').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter')task('send')}
$('send').onclick=()=>task('send')
$('head').onclick=e=>{
 const k=e.target.id
 if(k==='take'){manual=!manual;draw();$('txt').focus()}
 if(['interrupt','stop'].includes(k))task(k)
}
$('list').onclick=e=>{
 const b=e.target.closest('button')
 if(!b||busy)return
 nav.classList.remove('show')
 connect(data.agents[b.dataset.i].id)
}
$('q').oninput=list
$('lang').onclick=()=>{en=!en;localStorage.lang=en?'en':'zh';lastFeed=null;draw()}
$('theme').onclick=()=>{dark=!dark;localStorage.theme=dark?'dark':'light';draw()}
$('menu').onclick=()=>{$('side').classList.remove('show');nav.classList.toggle('show')}
$('info').onclick=()=>{nav.classList.remove('show');$('side').classList.toggle('show')}
$('side').onclick=e=>{if(e.target.id==='close')$('side').classList.remove('show')}
connect()
