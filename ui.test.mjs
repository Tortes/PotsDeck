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
 const sessionStorage={}
 const context=vm.createContext({
  document:{
   getElementById:el,
   querySelector:el,
   documentElement:el('html'),
   createElement:tag=>el('tmp-'+tag+'-'+Math.random()),
   addEventListener(){}
  },
  location:{hash:'#secret-key'},
  history:{replaceState(){}},
  localStorage,
  sessionStorage,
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

 assert.equal(sessionStorage.key,'secret-key')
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
