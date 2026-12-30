import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

test('render child, escape output, pair tools, switch language/theme/view, and control flow',async()=>{
 const els=new Map()
 function el(id){
  if(!els.has(id)){
   const classes=new Set()
   els.set(id,{
    id,
    value:'',
    innerHTML:'',
    textContent:'',
    dataset:{},
    style:{},
    scrollTop:0,
    scrollHeight:0,
    clientHeight:0,
    classList:{
     add:c=>classes.add(c),
     remove:c=>classes.delete(c),
     toggle:(c,force)=>force===undefined?(classes.has(c)?(classes.delete(c),false):(classes.add(c),true)):(force?(classes.add(c),true):(classes.delete(c),false)),
     contains:c=>classes.has(c)
    },
    querySelectorAll:()=>[],
    replaceChildren(){this.innerHTML=''},
    appendChild(){},
    focus(){}
   })
  }
  return els.get(id)
 }
 const calls=[]
 const data={
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:true,
  selected:'c1',
  agents:[
   {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5,pwd:'/home/demo/.pots/bots/ada/workspace',context:{used:42000,window:200000,compactAt:170000,pct:21}},
   {id:'c1',conversationId:'2',title:'Hello',model:'GPT-5',state:0,parent:'Main',pwd:'/home/demo/project',context:{used:50000,window:200000,compactAt:null,pct:25},usage:{input:20,output:5,cacheRead:10,cacheWrite:0,latest:35,total:35,cost:0.01}}
  ],
  messages:[
   {id:'1-0',role:'assistant',text:'Checking `<script>x</script>` and <img src=x onerror=alert(1)>'},
   {id:'2-0',role:'toolCall',name:'bash',text:'{"command":"npm test"}'},
   {id:'2-1',role:'toolResult',name:'bash',text:'42 passed'}
  ]
 }
 const localStorage={}
 const context=vm.createContext({
  document:{
   getElementById:el,
   querySelector:el,
   documentElement:el('html'),
   createElement:tag=>el('tmp-'+tag+'-'+Math.random()),
   addEventListener(){}
  },
  localStorage,
  AbortController,
  TextDecoderStream,
  setTimeout:fn=>{const id=globalThis.setTimeout(fn,60000);id.unref?.();return id},
  clearTimeout:id=>globalThis.clearTimeout(id),
  fetch:async(url,opts)=>{
   calls.push({url,opts})
   if(url.startsWith('/events')){
    return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(data)+'\n\n'))}}))
   }
   return new Response('"OK"',{status:200})
  }
 })

 const code=readFileSync('app.js','utf8').replace(/connect\(\)\s*;\s*\}\)\(\)\s*$/,"connect('c1');})();")
 vm.runInContext(code,context)
 await new Promise(resolve=>setImmediate(resolve))

 assert.match(el('feedInner').innerHTML,/&lt;img/)
 assert.doesNotMatch(el('feedInner').innerHTML,/<img src=x/)
 assert.match(el('feedInner').innerHTML,/npm test/)
 assert.match(el('feedInner').innerHTML,/42 passed/)
 assert.match(el('inspector').innerHTML,/35/)
 assert.match(el('agentList').innerHTML,/~\/project/)
 assert.match(el('agentList').innerHTML,/42k\/200k/)
 assert.match(el('agentList').innerHTML,/21%/)
 assert.match(el('agentList').innerHTML,/50k\/200k/)
 assert.match(el('agentList').innerHTML,/25%/)
 assert.match(el('sessionHeader').innerHTML,/~\/project/)
 assert.match(el('sessionHeader').innerHTML,/50k\/200k/)
 assert.match(el('sessionHeader').innerHTML,/25%/)
 assert.match(el('inspector').innerHTML,/~\/project/)
 assert.match(el('inspector').innerHTML,/25%/)
 assert.match(el('inspector').innerHTML,/50k/)
 assert.match(el('inspector').innerHTML,/200k/)

 // Enter control mode via session header button
 assert.match(el('composerWrap').innerHTML,/composerTakeBtn/)
 el('sessionHeader').onclick({target:{id:'takeControlBtn'}})
 assert.match(el('composerWrap').innerHTML,/composerTextarea/)
 assert.match(el('sessionHeader').innerHTML,/interruptBtn/)
 assert.match(el('sessionHeader').innerHTML,/stopBtn/)

 // Two-step stop confirmation (first click arms, second click sends POST /task)
 el('sessionHeader').onclick({target:{id:'stopBtn'}})
 assert.match(el('sessionHeader').innerHTML,/confirming/)
 assert.equal(calls.filter(c=>c.url==='/task').length,0)
 el('sessionHeader').onclick({target:{id:'stopBtn'}})
 await new Promise(resolve=>setImmediate(resolve))
 const taskCalls=calls.filter(c=>c.url==='/task')
 assert.equal(taskCalls.length,1)
 assert.equal(JSON.parse(taskCalls[0].opts.body).action,'stop')

 // Language toggle
 el('langBtn').onclick()
 assert.equal(localStorage.lang,'en')
 assert.match(el('railFooter').innerHTML,/1 children/)

 // Theme toggle
 el('themeBtn').onclick()
 assert.equal(localStorage.theme,'light')
 assert.equal(el('app').dataset.theme,'light')

 // Topology view toggle
 el('viewSwitcher').onclick({target:{closest:()=>({dataset:{view:'topology'}})}})
 assert.match(el('topologyView').innerHTML,/topo-canvas/)
 assert.match(el('topologyView').innerHTML,/c1/)
 assert.match(el('topologyView').innerHTML,/~\/project/)
 assert.match(el('topologyView').innerHTML,/42k\/200k/)
 assert.match(el('topologyView').innerHTML,/21%/)
 assert.match(el('topologyView').innerHTML,/50k\/200k/)
 assert.match(el('topologyView').innerHTML,/25%/)
})

function createMockApp(fetchImpl, initialChild = 'c1'){
 const els=new Map()
 const toasts=[]
 function el(id){
  if(!els.has(id)){
   const classes=new Set()
   const listeners=new Map()
   els.set(id,{
    id,
    value:'',
    innerHTML:'',
    textContent:'',
    dataset:{},
    style:{},
    scrollTop:0,
    scrollHeight:0,
    clientHeight:0,
    classList:{
     add:c=>classes.add(c),
     remove:c=>classes.delete(c),
     toggle:(c,force)=>force===undefined?(classes.has(c)?(classes.delete(c),false):(classes.add(c),true)):(force?(classes.add(c),true):(classes.delete(c),false)),
     contains:c=>classes.has(c)
    },
    addEventListener(type,fn){
     if(!listeners.has(type))listeners.set(type,[])
     listeners.get(type).push(fn)
    },
    dispatch(type,event){
     for(const fn of listeners.get(type)||[])fn(event)
    },
    querySelectorAll:()=>[],
    replaceChildren(){this.innerHTML=''},
    appendChild(child){if(id==='toastStack')toasts.push(child)},
    focus(){}
   })
  }
  return els.get(id)
 }
 const localStorage={}
 const context=vm.createContext({
  document:{
   getElementById:el,
   querySelector:el,
   documentElement:el('html'),
   createElement:tag=>el('tmp-'+tag+'-'+Math.random()),
   addEventListener(){}
  },
  localStorage,
  AbortController,
  TextDecoderStream,
  setTimeout:fn=>{const id=globalThis.setTimeout(fn,60000);id.unref?.();return id},
  clearTimeout:id=>globalThis.clearTimeout(id),
  fetch:fetchImpl
 })
 const code=readFileSync('app.js','utf8').replace(/connect\(\)\s*;\s*\}\)\(\)\s*;?\s*$/,`connect(${JSON.stringify(initialChild)});})();`)
 vm.runInContext(code,context)
 return {el,toasts,localStorage}
}

function sseResponse(payload){
 return new Response(new ReadableStream({
  start(c){
   c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(payload)+'\n\n'))
  }
 }))
}

const flush=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r))}

test('parallel tool calls pair by toolCallId and display isError status',async()=>{
 const data={
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:true,
  selected:'c1',
  agents:[
   {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5},
   {id:'c1',conversationId:'2',title:'Parallel',model:'GPT-5',state:0,parent:'Main'}
  ],
  messages:[
   {id:'10-0',role:'toolCall',toolCallId:'call-A',name:'bash',text:'{"command":"echo A"}'},
   {id:'10-1',role:'toolCall',toolCallId:'call-B',name:'bash',text:'{"command":"echo B"}'},
   {id:'11-0',role:'toolResult',toolCallId:'call-B',name:'bash',text:'RESULT_B_ERR',isError:true},
   {id:'12-0',role:'toolResult',toolCallId:'call-A',name:'bash',text:'RESULT_A_OK',isError:false}
  ]
 }
 const {el}=createMockApp(async()=>sseResponse(data))
 await flush()

 const html=el('feedInner').innerHTML
 const cardA=html.match(/<details id="m10-0"[\s\S]*?<\/details>/)?.[0]||''
 const cardB=html.match(/<details id="m10-1"[\s\S]*?<\/details>/)?.[0]||''
 assert.match(cardA,/echo A/)
 assert.match(cardA,/RESULT_A_OK/)
 assert.doesNotMatch(cardA,/RESULT_B_ERR/)
 assert.match(cardA,/tool-status ok/)
 assert.doesNotMatch(cardA,/is-error/)

 assert.match(cardB,/echo B/)
 assert.match(cardB,/RESULT_B_ERR/)
 assert.doesNotMatch(cardB,/RESULT_A_OK/)
 assert.match(cardB,/is-error/)
 assert.match(cardB,/tool-status err/)
})

test('topology renders true multi-level parent hierarchy even when children are reversed',async()=>{
 const data={
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:true,
  selected:'c2',
  agents:[
   {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5},
   {id:'c2',conversationId:'3',title:'Grandchild',model:'GPT-5',state:0,parent:'c1'},
   {id:'c1',conversationId:'2',title:'Child',model:'GPT-5',state:0,parent:'Main'}
  ],
  messages:[]
 }
 const {el}=createMockApp(async()=>sseResponse(data),'c2')
 await flush()

 el('viewSwitcher').onclick({target:{closest:()=>({dataset:{view:'topology'}})}})
 const topoHtml=el('topologyView').innerHTML
 assert.match(topoHtml,/data-edge-from="Main" data-edge-to="c1"/)
 assert.match(topoHtml,/data-edge-from="c1" data-edge-to="c2"/)
 assert.doesNotMatch(topoHtml,/data-edge-from="Main" data-edge-to="c2"/)

 const topOf=id=>{
  const m=topoHtml.match(new RegExp(`data-topo-id="${id}"[^>]*style="[^"]*top:([0-9.]+)%`))
  return m?Number(m[1]):NaN
 }
 assert.ok(topOf('Main')<topOf('c1'),`expected Main (${topOf('Main')}) above c1 (${topOf('c1')})`)
 assert.ok(topOf('c1')<topOf('c2'),`expected c1 (${topOf('c1')}) above c2 (${topOf('c2')})`)
})

test('switching agent via command palette while sending preserves other conversation draft',async()=>{
 const agents=[
  {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5},
  {id:'c1',conversationId:'2',title:'First',model:'GPT-5',state:0,parent:'Main'},
  {id:'c2',conversationId:'3',title:'Second',model:'GPT-5',state:0,parent:'Main'}
 ]
 let resolveTask
 const {el,toasts}=createMockApp(async(url)=>{
  if(url.startsWith('/events')){
   const child=new URL('http://localhost'+url).searchParams.get('child')||'Main'
   return sseResponse({id:'ada',version:'0.9.14',home:'/home/demo',writable:true,selected:child,agents,messages:[]})
  }
  if(url==='/task'){
   return new Promise(res=>{resolveTask=()=>res(new Response('"OK"',{status:200}))})
  }
  return new Response('"OK"',{status:200})
 },'c1')
 await flush()

 // Take control of c1 and type draft
 el('sessionHeader').onclick({target:{id:'takeControlBtn'}})
 const ta=el('composerTextarea')
 ta.value='hello c1'
 el('composerWrap').oninput({target:ta})

 // Start sending on c1 (request remains pending)
 el('composerWrap').onclick({target:{id:'sendBtn'}})
 assert.equal(ta.disabled,true)

 // Switch to c2 via command palette while c1 send is still in flight
 el('cmdTrigger').onclick()
 const c2Match=el('paletteList').innerHTML.match(/data-pidx="(\d+)"(?:(?!<\/button>)[\s\S])*?c2 · Second/)
 assert.ok(c2Match,'c2 should appear in command palette')
 el('paletteList').onclick({target:{closest:()=>({dataset:{pidx:c2Match[1]}})}})
 await flush()

 // Take control of c2 and type a draft for c2
 el('sessionHeader').onclick({target:{id:'takeControlBtn'}})
 assert.equal(ta.dataset.cid,'3')
 assert.equal(ta.disabled,false)
 ta.value='draft for c2'
 el('composerWrap').oninput({target:ta})

 // Complete c1's in-flight send request
 resolveTask()
 await flush()

 // c2's input and draft must remain intact, and toast must identify c1
 assert.equal(ta.dataset.cid,'3')
 assert.equal(ta.value,'draft for c2')
 assert.ok(toasts.some(t=>/c1/.test(t.textContent)&&/(已发送|Sent)/.test(t.textContent)),'expected send toast to mention c1')

 // Switch back to c1: c1's draft should have been cleared
 el('agentList').onclick({target:{closest:()=>({dataset:{agent:'c1'}})}})
 await flush()
 el('sessionHeader').onclick({target:{id:'takeControlBtn'}})
 assert.equal(ta.dataset.cid,'2')
 assert.equal(ta.value,'')
})

test('pausing live stream freezes view and blocks switching until resumed',async()=>{
 const agents=[
  {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5},
  {id:'c1',conversationId:'2',title:'First',model:'GPT-5',state:0,parent:'Main'},
  {id:'c2',conversationId:'3',title:'Second',model:'GPT-5',state:0,parent:'Main'}
 ]
 const eventUrls=[]
 const {el,toasts}=createMockApp(async(url)=>{
  if(url.startsWith('/events')){
   eventUrls.push(url)
   const child=new URL('http://localhost'+url).searchParams.get('child')||'Main'
   return sseResponse({id:'ada',version:'0.9.14',home:'/home/demo',writable:true,selected:child,agents,messages:[]})
  }
  return new Response('"OK"',{status:200})
 },'c1')
 await flush()
 assert.deepEqual(eventUrls,['/events?child=c1'])

 // Pause live stream
 el('liveToggle').onclick()
 assert.match(el('sessionHeader').innerHTML,/frozen-pill/)
 assert.match(el('agentList').innerHTML,/data-agent="c2"[^>]*aria-disabled="true"/)

 // Try switching via sidebar, topology, and command palette while paused
 el('agentList').onclick({target:{closest:()=>({dataset:{agent:'c2'}})}})
 el('topologyView').onclick({target:{closest:sel=>sel==='[data-topo-id]'?{dataset:{topoId:'c2'}}:null}})
 el('cmdTrigger').onclick()
 const c2Match=el('paletteList').innerHTML.match(/data-pidx="(\d+)"(?:(?!<\/button>)[\s\S])*?c2 · Second/)
 assert.ok(c2Match)
 el('paletteList').onclick({target:{closest:()=>({dataset:{pidx:c2Match[1]}})}})
 await flush()

 // Must remain on c1 with no new /events fetch and warning toasts shown
 assert.deepEqual(eventUrls,['/events?child=c1'])
 assert.match(el('sessionHeader').innerHTML,/>c1</)
 assert.ok(toasts.some(t=>/暂停|paused/i.test(t.textContent)))

 // Resume live stream: must reconnect to c1 (not silently jump to c2)
 el('liveToggle').onclick()
 await flush()
 assert.deepEqual(eventUrls,['/events?child=c1','/events?child=c1'])
 assert.doesNotMatch(el('sessionHeader').innerHTML,/frozen-pill/)

 // Switching works again once live is resumed
 el('agentList').onclick({target:{closest:()=>({dataset:{agent:'c2'}})}})
 await flush()
 assert.deepEqual(eventUrls,['/events?child=c1','/events?child=c1','/events?child=c2'])
 assert.match(el('sessionHeader').innerHTML,/>c2</)
})

test('topology lays out 3 siblings vertically in one column, pins openTimelineBtn outside scroll wrapper, and dedupes paused dblclick toast',async()=>{
 const data={
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:true,
  selected:'c1',
  agents:[
   {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5},
   {id:'c1',conversationId:'2',title:'One',model:'GPT-5',state:0,parent:'Main'},
   {id:'c2',conversationId:'3',title:'Two',model:'GPT-5',state:0,parent:'Main'},
   {id:'c3',conversationId:'4',title:'Three',model:'GPT-5',state:0,parent:'Main'}
  ],
  messages:[]
 }
 const {el,toasts}=createMockApp(async()=>sseResponse(data),'c1')
 await flush()

 el('viewSwitcher').onclick({target:{closest:()=>({dataset:{view:'topology'}})}})
 const topoHtml=el('topologyView').innerHTML
 const posOf=id=>{
  const m=topoHtml.match(new RegExp(`data-topo-id="${id}"[^>]*style="[^"]*left:([0-9.]+)%;top:([0-9.]+)%`))
  return m?{left:Number(m[1]),top:Number(m[2])}:null
 }
 const pMain=posOf('Main'),p1=posOf('c1'),p2=posOf('c2'),p3=posOf('c3')
 assert.ok(pMain&&p1&&p2&&p3)
 assert.ok(pMain.top<p1.top&&p1.top<p2.top&&p2.top<p3.top,'expected vertical DFS order Main < c1 < c2 < c3')
 assert.equal(p1.left,p2.left,'expected sibling c1 and c2 in same indented column')
 assert.equal(p2.left,p3.left,'expected sibling c2 and c3 in same indented column')
 const scrollOpen=topoHtml.indexOf('class="topo-scroll"')
 const btnIdx=topoHtml.indexOf('id="openTimelineBtn"')
 assert.ok(scrollOpen>=0&&btnIdx>scrollOpen,'expected #openTimelineBtn after .topo-scroll')
 assert.match(topoHtml,/<\/div>\s*<button id="openTimelineBtn"/)

 // Pause live stream and simulate click(detail:1) -> click(detail:2) -> dblclick on c2
 el('liveToggle').onclick()
 const before=toasts.filter(t=>/暂停|paused/i.test(t.textContent)&&/切换|switch/i.test(t.textContent)).length
 const hit={target:{closest:sel=>sel==='[data-topo-id]'?{dataset:{topoId:'c2'}}:null}}
 el('topologyView').onclick({...hit,detail:1})
 el('topologyView').onclick({...hit,detail:2})
 el('topologyView').dispatch('dblclick',hit)
 const after=toasts.filter(t=>/暂停|paused/i.test(t.textContent)&&/切换|switch/i.test(t.textContent)).length
 assert.equal(after-before,1,'expected only 1 paused-switch toast for a double-click')
})

test('local pi agent shows kind pill and PID while staying strictly read-only even when writable is true',async()=>{
 const data={
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:true,
  selected:'pi-48210',
  agents:[
   {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5,kind:'pots',controllable:false},
   {id:'pi-48210',conversationId:'pi:sess-48210',title:'Local refactor',model:'gpt-5',state:0,kind:'pi',pid:48210,controllable:false,parent:'Main',pwd:'/home/demo/app'}
  ],
  messages:[
   {id:'p1',role:'assistant',text:'Working locally'}
  ]
 }
 const {el}=createMockApp(async()=>sseResponse(data),'pi-48210')
 await flush()

 assert.match(el('agentList').innerHTML,/class="kind-pill">pi</)
 assert.match(el('sessionHeader').innerHTML,/class="kind-pill">pi</)
 assert.doesNotMatch(el('sessionHeader').innerHTML,/takeControlBtn/)
 assert.equal(el('composerWrap').classList.contains('hidden'),true)
 assert.match(el('inspector').innerHTML,/48210/)
 assert.match(el('inspector').innerHTML,/来源|Source/)
 assert.match(el('railFooter').innerHTML,/1 个外部|1 external/)

 // Command palette must not expose a control action for non-child agents
 el('cmdTrigger').onclick()
 assert.doesNotMatch(el('paletteList').innerHTML,/接管 pi-48210|Control pi-48210/)

 // Topology should also display kind-pill
 el('viewSwitcher').onclick({target:{closest:()=>({dataset:{view:'topology'}})}})
 assert.match(el('topologyView').innerHTML,/class="kind-pill">pi</)
})

test('topology respects left-rail status filters and connects nearest visible ancestor',async()=>{
 const data={
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:true,
  selected:'c1',
  agents:[
   {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5},
   {id:'c1',conversationId:'2',title:'Running parent',model:'GPT-5',state:0,parent:'Main'},
   {id:'c2',conversationId:'3',title:'Done middle',model:'GPT-5',state:1,parent:'c1'},
   {id:'pi-1',conversationId:'pi:1',title:'Running grandchild',model:'GPT-5',state:0,kind:'pi',parent:'c2'},
   {id:'c3',conversationId:'4',title:'Waiting node',model:'GPT-5',state:2,parent:'Main'}
  ],
  messages:[]
 }
 const {el}=createMockApp(async()=>sseResponse(data),'c1')
 await flush()

 el('viewSwitcher').onclick({target:{closest:()=>({dataset:{view:'topology'}})}})
 // Filter to Running only: Main (idle), c2 (done), c3 (wait) must be hidden; c1 -> pi-1 must connect directly
 el('filterChips').onclick({target:{closest:()=>({dataset:{filter:'run'}})}})
 const runHtml=el('topologyView').innerHTML
 assert.match(runHtml,/data-topo-id="c1"/)
 assert.match(runHtml,/data-topo-id="pi-1"/)
 assert.doesNotMatch(runHtml,/data-topo-id="Main"/)
 assert.doesNotMatch(runHtml,/data-topo-id="c2"/)
 assert.doesNotMatch(runHtml,/data-topo-id="c3"/)
 assert.match(runHtml,/data-edge-from="c1" data-edge-to="pi-1"/)

 // Filter to Fail when no failed nodes exist -> empty state
 el('filterChips').onclick({target:{closest:()=>({dataset:{filter:'fail'}})}})
 assert.match(el('topologyView').innerHTML,/empty-list/)
 assert.doesNotMatch(el('topologyView').innerHTML,/data-topo-id=/)
})

test('railFooter deduplicates token and cost totals across shared conversationId',async()=>{
 const data={
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:false,
  selected:'Main',
  agents:[
   {id:'Main',title:'Atlas',conversationId:'1',model:'Claude',state:5,usage:{total:1000,cost:0.10}},
   {id:'pi-100',title:'First',conversationId:'pi:shared',model:'gpt-5',state:0,kind:'pi',usage:{total:2000,cost:0.20}},
   {id:'pi-200',title:'Second',conversationId:'pi:shared',model:'gpt-5',state:1,kind:'pi',usage:{total:2000,cost:0.20}}
  ],
  messages:[]
 }
 const {el}=createMockApp(async()=>sseResponse(data),'Main')
 await flush()
 assert.match(el('railFooter').innerHTML,/>3k · \$0\.30</)
})

test('inspector displays server outputRate without ~ and guards fallback delta against input/cacheRead and initial-bind spikes',async()=>{
 const serverData={
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:false,
  selected:'pi-1',
  agents:[
   {
    id:'pi-1',
    conversationId:'pi:1',
    title:'Local Qwen',
    model:'qwen3',
    state:0,
    kind:'pi',
    usage:{input:90000,cacheRead:50000,output:362,total:140362,rateSamples:[24.5,36.2],outputRate:36.2}
   }
  ],
  messages:[]
 }
 const mockServer=createMockApp(async()=>sseResponse(serverData),'pi-1')
 await flush()
 assert.match(mockServer.el('inspector').innerHTML,/class="spark-val">36\.2 tok\/s</)
 assert.doesNotMatch(mockServer.el('inspector').innerHTML,/140362 tok\/s/)

 // Fallback path: no rateSamples -> fake Date.now() to verify baseline + output-only delta
 const els=new Map()
 function el(id){
  if(!els.has(id)){
   const classes=new Set()
   els.set(id,{
    id,
    value:'',
    innerHTML:'',
    textContent:'',
    dataset:{},
    style:{},
    scrollTop:0,
    scrollHeight:0,
    clientHeight:0,
    classList:{
     add:c=>classes.add(c),
     remove:c=>classes.delete(c),
     toggle:(c,force)=>force===undefined?(classes.has(c)?(classes.delete(c),false):(classes.add(c),true)):(force?(classes.add(c),true):(classes.delete(c),false)),
     contains:c=>classes.has(c)
    },
    addEventListener(){},
    querySelectorAll:()=>[],
    replaceChildren(){this.innerHTML=''},
    appendChild(){},
    focus(){}
   })
  }
  return els.get(id)
 }
 let nowMs=1_000_000
 let pushChunk
 const context=vm.createContext({
  Date:Object.assign(function(...args){return args.length?new Date(...args):new Date(nowMs)},{now:()=>nowMs}),
  document:{
   getElementById:el,
   querySelector:el,
   documentElement:el('html'),
   createElement:tag=>el('tmp-'+tag+'-'+Math.random()),
   addEventListener(){}
  },
  localStorage:{},
  AbortController,
  TextDecoderStream,
  setTimeout:fn=>{const id=globalThis.setTimeout(fn,60000);id.unref?.();return id},
  clearTimeout:id=>globalThis.clearTimeout(id),
  fetch:async()=>new Response(new ReadableStream({
   start(c){pushChunk=payload=>c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(payload)+'\n\n'))}
  }))
 })
 const code=readFileSync('app.js','utf8').replace(/connect\(\)\s*;\s*\}\)\(\)\s*;?\s*$/,"connect('c1');})();")
 vm.runInContext(code,context)
 const makeSnap=usage=>({
  id:'ada',
  version:'0.9.14',
  home:'/home/demo',
  writable:false,
  selected:'c1',
  agents:[{id:'c1',conversationId:'2',title:'Worker',model:'local',state:0,parent:'Main',usage}],
  messages:[]
 })

 // Tick 1: no usage yet -> shows —
 pushChunk(makeSnap(undefined))
 await flush()
 assert.match(el('inspector').innerHTML,/class="spark-val">—</)

 // Tick 2: initial session attach brings 100500 total (500 output) -> establishes baseline, no spike!
 nowMs+=1000
 pushChunk(makeSnap({input:80000,cacheRead:20000,output:500,total:100500}))
 await flush()
 assert.match(el('inspector').innerHTML,/class="spark-val">—</)

 // Tick 3: 2s later, +50000 input/cacheRead and +60 output -> ~30 tok/s (NOT ~25030 tok/s)
 nowMs+=2000
 pushChunk(makeSnap({input:110000,cacheRead:40000,output:560,total:150560}))
 await flush()
 assert.match(el('inspector').innerHTML,/class="spark-val">~30 tok\/s</)
})
