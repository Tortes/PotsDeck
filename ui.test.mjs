import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

test('render child, escape output, switch language and control',async()=>{
 const els=new Map()
 function el(id){
  if(!els.has(id))els.set(id,{value:'',classList:{toggle(){}},querySelectorAll:()=>[],replaceChildren(){},focus(){}})
  return els.get(id)
 }
 const data={id:'ada',writable:true,selected:'c1',agents:[{id:'Main',state:5},{id:'c1',conversationId:'2',title:'Hello',model:'Test',state:0,usage:{total:35}}],messages:[{role:'assistant',text:'<img src=x>'}]}
 const context=vm.createContext({document:{getElementById:el,querySelector:el,documentElement:el('html')},location:{},history:{replaceState(){}},localStorage:{},sessionStorage:{},AbortController,TextDecoderStream,fetch:async()=>new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(data)+'\n\n'))}}))})
 vm.runInContext(readFileSync('app.js','utf8').replace(/connect\(\)\s*$/,"connect('c1')"),context)
 await new Promise(resolve=>setImmediate(resolve))
 assert.match(el('feed').innerHTML,/&lt;img/)
 assert.match(el('mini').innerHTML,/35/)
 assert.ok(el('send').disabled)
 el('head').onclick({target:{id:'take'}})
 assert.equal(el('send').disabled,false)
 el('lang').onclick()
 assert.match(el('totals').innerHTML,/All children/)
 el('theme').onclick()
 assert.equal(context.localStorage.theme,'dark')
})
