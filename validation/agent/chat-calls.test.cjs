'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const build=process.env.ML_KERNEL_OUT||path.resolve(__dirname,'../../dist-electron')
const agent=file=>require(path.join(build,'agent',file))
const {decode}=agent('providers/streams')
const {remoteModel}=agent('providers/remote')
const {Authority,Harness}=agent('node/runtime')
const {shape}=agent('core/schema')
const call=(id,index,value='{}')=>({type:'function',id,index,function:{name:'inspect',arguments:value}})
const part=(index,args,id='')=>({index,type:'',id,function:{name:'',arguments:args}})
const batch=calls=>[{complete:true,event:'',data:JSON.stringify({choices:[{message:{tool_calls:calls},finish_reason:'tool_calls'}]})}]
const stream=(...lists)=>[...lists.map((tool_calls,i)=>({event:'',data:JSON.stringify({choices:[
  {delta:{tool_calls},finish_reason:i===lists.length-1?'tool_calls':null}
]})})),{event:'',data:'[DONE]'}]
async function parse(frames,vendor='compatible',out=[]){
  for await(const e of decode(vendor,frames,false,{call:''},new Set(['inspect'])))if(e.type==='call')out.push(e.call)
  return out
}

for(const vendor of ['deepseek','compatible']){
  test(vendor+' preserves IDs and arguments on a complete batch of placeholder indices',async()=>{
    const result=await parse(batch([call('a',0,'{"n":1}'),call('b','0',{n:2}),call('c',0,'{"n":3}')]),vendor)
    assert.deepEqual(result.map(c=>[c.id,c.input.n]),[['a',1],['b',2],['c',3]])
    for(const list of [[call('b',1),call('a',0)],[call('a'),call('b')],[call('a','0'),call('b','1')]]){
      assert.deepEqual((await parse(batch(list),vendor)).map(c=>c.id),['a','b'])
    }
  })
  test(vendor+' resolves empty type only on identifiable argument continuations',async()=>{
    const result=await parse(stream([call('a',0,'{'),call('b',1,'{')],[part(1,'"n":2}')],[part(0,'"n":1}')]),vendor)
    assert.deepEqual(result.map(c=>[c.id,c.input.n]),[['a',1],['b',2]])
    const byId=await parse(stream([call('a',0,'{'),call('b',1,'{')],[part(undefined,'}','b')],[part(undefined,'}','a')]),vendor)
    assert.deepEqual(byId.map(c=>c.id),['a','b'])
    assert.equal((await parse(stream([call('a',0,'{')],[part(undefined,'}')]),vendor)).length,1)
  })
}

const invalid=[
  ['duplicate_id',batch([call('a',0),call('a',0)])],
  ['duplicate_id',batch([call('a'),call('a')])],
  ['duplicate_id',batch([call('a',0),call('a',1)])],
  ['index_conflict',batch([call('a',0),call('b',1),call('c',1)])],
  ['invalid_index',batch([call('a',1)])],
  ['invalid_index',batch([call('a',-1)])],
  ['invalid_id',batch([call('a',0),call('',0)])],
  ['invalid_id',batch([call('a',0),call('PRIVATE_VALUE!',0)])],
  ['invalid_id',batch([call('x'.repeat(129),0)])],
  ['invalid_json',batch([call('a',0),call('b',0,'{"PRIVATE_VALUE":')])],
  ['index_conflict',stream([call('a',0)],[call('b',0)])],
  ['index_conflict',stream([call('a',0),call('b',0)])],
  ['id_conflict',stream([call('a',0)],[call('a',1)])],
  ['ambiguous_fragment',stream([part(0,'{}')])],
  ['ambiguous_fragment',stream([call('a',0,'')],[part(1,'{}')])],
  ['ambiguous_fragment',stream([call('a',0,''),call('b',1,'')],[part(undefined,'{}')])],
  ['invalid_type',stream([call('a',0,'')],[{...part(0,'{}'),type:'custom'}])],
  ['invalid_type',batch([{...call('a',0),type:''}])],
  ['invalid_type',stream([{...call('a',0),type:''}])],
  ['incomplete',stream([call('a',0)]).slice(0,-1)],
]
for(const [i,[issue,frames]] of invalid.entries()){
  test('reject batch before dispatch '+i+' '+issue,async()=>{
    const seen=[]
    await assert.rejects(parse(frames,'compatible',seen),e=>{
      assert.equal(e.provider?.stage,'decode')
      assert.equal(e.provider.frame.toolIssue??e.code,issue)
      assert.doesNotMatch(JSON.stringify(e.provider),/PRIVATE_VALUE/)
      return true
    })
    assert.deepEqual(seen,[])
  })
}

const endpoint='https://example.invalid/v1/chat/completions'
async function run(sequences){
  const sent=[],ran=[]
  const model=remoteModel({vendor:'compatible',model:'test',endpoint,credential:async()=>'',transport:async req=>{
    sent.push(JSON.parse(req.body))
    const reply=sequences.shift()
    assert.ok(reply,'unexpected additional request')
    return [Buffer.from(reply)]
  }})
  const authority=new Authority({project:'test',session:'fixture',actor:'editor'},
    {read:true,permission:'readOnly',tools:['inspect'],endpoints:[endpoint]})
  const harness=new Harness({model,authority,tools:[{name:'inspect',description:'Inspect the fixture.',version:'1',
    input:shape(),access:'read',run:(_,ctx)=>{ran.push(ctx.operation);return {ok:true}}}]})
  const report=await harness.start({mode:'react',goal:'Inspect the fixture.'})
  return {report,ran,sent,audit:harness.audit(report.id)}
}
const brokenStream=stream([part(0,'{}')]).map(f=>'data: '+f.data+'\n\n').join('')
const brokenBatch=batch([call('wrong',0),call('wrong',0)])[0].data
const validBatch=batch([call('one',0),call('two',0)])[0].data
const done=JSON.stringify({choices:[{message:{content:'Inspection complete.'},finish_reason:'stop'}]})
test('Agent recovers via non-streaming then one serial retry, preserving tool receipts',async()=>{
  const {report,ran,sent,audit}=await run([brokenStream,brokenBatch,batch([call('right',0)])[0].data,done])
  assert.equal(report.status,'succeeded')
  assert.equal(ran.length,1)
  assert.deepEqual(sent.map(r=>r.stream),[true,false,false,false])
  assert.match(sent[2].messages[0].content,/at most ONE tool call/)
  assert.doesNotMatch(sent[3].messages[0].content,/at most ONE tool call/)
  assert.deepEqual(sent[3].messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id),['right'])
  assert.equal(audit.filter(e=>e.kind==='retry').length,2)
  assert.equal(audit.filter(e=>e.kind==='send').length,4)
})
test('Agent stops after a refused serial retry without executing a batch prefix',async()=>{
  const {report,ran,sent}=await run([brokenBatch,validBatch])
  assert.equal(report.status,'paused')
  assert.equal(report.providerFailure.frame.toolIssue,'single_call_required')
  assert.equal(sent.length,2)
  assert.deepEqual(ran,[])
})
test('Agent does not retry arbitrary malformed JSON batches as serial calls',async()=>{
  const {report,ran,sent}=await run([batch([call('one',0),call('two',0,'{')])[0].data])
  assert.equal(report.reason,'invalid_json')
  assert.equal(sent.length,1)
  assert.deepEqual(ran,[])
})
test('Agent accepts blank argument deltas and returns each original tool ID without retry',async()=>{
  const sse=stream([call('one',0,'')],[part(0,'{')],[call('two',1,'')],[part(1,'{}')],[part(0,'}')])
    .map(f=>'data: '+f.data+'\n\n').join('')
  const {report,sent}=await run([sse,done])
  assert.equal(report.status,'succeeded')
  assert.equal(report.metrics.retries,0)
  assert.deepEqual(sent.map(r=>r.stream),[true,true])
  assert.deepEqual(sent[1].messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id),['one','two'])
})
test('Agent recovers a broken stream with a complete all-zero batch without serial retry',async()=>{
  const {report,sent}=await run([brokenStream,validBatch,done])
  assert.equal(report.status,'succeeded')
  assert.equal(report.metrics.retries,1)
  assert.deepEqual(sent.map(r=>r.stream),[true,false,false])
  assert.deepEqual(sent[2].messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id),['one','two'])
})

test('long dialogue carries scoped task memory across a serialized checkpoint without replay',async()=>{
  const {MemoryStore}=agent('core/store')
  const {checkpointDialogue}=agent('core/harness')
  const {rememberTurn,beginMemory}=agent('core/memory')
  const memory=beginMemory('做一套魔法物品。禁止修改已有贴图。')
  const turn=result=>({text:'',outcomes:[{call:{name:'item_create',input:{id:'demo:wand',source:'PRIVATE_SOURCE'}},result}]})
  rememberTurn(memory,turn({ok:false,error:'conflict'}),()=>true)
  assert.equal(memory.unresolved.length,1)
  rememberTurn(memory,turn({ok:true,value:{saved:true,verified:true,raw:'PRIVATE_RESULT'}}),()=>true)
  assert.equal(memory.unresolved.length,0)
  assert.match(memory.resources[0],/demo:wand.*verified/)
  assert.doesNotMatch(JSON.stringify(memory),/PRIVATE/)
  const store=new MemoryStore()
  const authority=new Authority({project:'test',session:'fixture',actor:'editor'},{read:true,permission:'readOnly'})
  const make=stream=>new Harness({authority,store,tools:[],model:{kind:'mock',id:'summary',stream},limits:{contextTokens:4096}})
  const report=await make(async function*(){
    yield {type:'text',text:'决定采用公共粒子。'+'detail '.repeat(2100)}
    yield {type:'end'}
  }).start({mode:'react',goal:'制作发光物品。禁止修改已有贴图。'})
  assert.equal(report.status,'succeeded')
  const saved=store.read(report.id).payload
  const history=checkpointDialogue(saved,()=>false).history
  assert.deepEqual(history.at(-1).memory.constraints,['禁止修改已有贴图'])
  let sent
  const next=await make(async function*(request){
    sent=request
    yield {type:'text',text:'OK'}
    yield {type:'end'}
  }).start({mode:'react',goal:'继续'}, {},history)
  assert.equal(next.status,'succeeded')
  assert.ok(next.metrics.compactions>0)
  assert.match(sent.history.at(-1).goal,/constraints 禁止修改已有贴图/)
  assert.match(sent.history.at(-1).goal,/decisions 决定采用公共粒子/)
  assert.ok(sent.history.every(e=>!e.memory&&!e.turns.some(t=>t.outcomes.length)))
})
