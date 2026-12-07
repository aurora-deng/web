import test from 'node:test';
import assert from 'node:assert/strict';
import {combineToolCatalog,loadToolCatalog,catalogDestinations,toolHref} from '../../../frontend/phase11/shared/ToolCatalog/ToolCatalog.js';
import {validateToolParameters} from '../../../frontend/phase11/shared/ToolCatalog/ToolParameters.js';

const schema={type:'object',properties:{title:{type:'string',minLength:1,maxLength:20}},required:['title'],additionalProperties:false};
const local={tools:[{id:'same',label:'Local',effect:'read',group:'study',inputs:schema}]};
const mcp={available:true,servers:[{id:'adapter',label:'Adapter',group:'data',connected:true,
  tools:[{name:'same',title:'MCP',effect:'write',inputSchema:schema,authorized:false}]}]};
const server={skills:[{name:'same',label:'Server',effect:'external',version:1,group:'system',parameters:schema,availability:'configured'}]};

test('three registry sources keep distinct channel keys, schemas, groups and unchanged permissions',()=>{
  const items=combineToolCatalog({local,mcp,server});
  assert.deepEqual(items.map(item=>item.key),['local:same','mcp:adapter/same','server:same']);
  assert.equal(items[1].authorized,false);assert.equal(items[2].serverEffect,'external');
  assert.deepEqual(items.map(item=>item.group),['study','data','system']);
  assert.equal(items[2].inputs,schema);assert.equal(catalogDestinations(items).length,items.length);
  assert.equal(catalogDestinations(items)[1][1],toolHref(items[1].key));
  assert.throws(()=>combineToolCatalog({local:{tools:[...local.tools,...local.tools]}}),/重复/);
});

test('missing MCP dependency stays visible and disabled without claiming it is ready',()=>{
  const missing=structuredClone(mcp);missing.servers[0].tools[0].available=false;
  missing.servers[0].tools[0].unavailableReason='missing synthetic dependency';
  const [tool]=combineToolCatalog({mcp:missing});
  assert.equal(tool.available,false);assert.equal(tool.requires[0].available,false);
  assert.equal(tool.reason,'missing synthetic dependency');
  missing.servers[0].connected=false;missing.servers[0].declaredTools=[{name:'same',effect:'write'}];
  assert.equal(combineToolCatalog({mcp:missing})[0].available,false);
});

test('catalog loading reads metadata only and checks server access before reading its registry',async()=>{
  const calls=[];
  const native={async start(){calls.push('handshake');return {available:true};},async request(path,options){
    assert.equal(options.method,undefined);calls.push(path);return path==='/mcp'?mcp:local;
  }};
  const result=await loadToolCatalog({native,async getServer(path){calls.push(path);return path==='access'?{id:'synthetic'}:server;}});
  assert.equal(result.items.length,3);assert.deepEqual(result.errors,[]);
  assert.deepEqual(calls.sort(),['/mcp','/tools/capabilities','access','catalog','handshake'].sort());
});

test('unavailable native and denied control access do not trigger probes, invocation or fallback execution',async()=>{
  let nativeRequests=0;const serverRequests=[];
  const result=await loadToolCatalog({native:{async start(){return {available:false};},async request(){nativeRequests++;}},
    async getServer(path){serverRequests.push(path);throw new Error('not authorized');}});
  assert.equal(nativeRequests,0);assert.deepEqual(serverRequests,['access']);assert.equal(result.items.length,29);assert(result.items.every(item=>item.available===false));
  assert.equal(result.errors.length,1);
});

test('schema-derived parameters reject omitted, unknown, out-of-range and mistyped values',()=>{
  assert.deepEqual(validateToolParameters(schema,{title:'synthetic'}),{title:'synthetic'});
  for(const value of [{},{title:''},{title:'x',extra:'x'},{title:1}])assert.throws(()=>validateToolParameters(schema,value));
  const numbers={type:'array',items:{type:'integer',minimum:0,maximum:5},minItems:1,maxItems:2,uniqueItems:true};
  for(const value of [[],[1,1],[6],[1.2],['1']])assert.throws(()=>validateToolParameters(numbers,value));
});
