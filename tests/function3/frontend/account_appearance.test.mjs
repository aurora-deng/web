import test from 'node:test';
import assert from 'node:assert/strict';
import {AccountAppearance} from '../../../frontend/phase11/settings/AccountAppearance/AccountAppearance.js';

test('appearance sync sends only allowlisted fields and an observed revision',async()=>{
  const calls=[];
  const service=new AccountAppearance({async request(path,options){
    calls.push([path,options]);return options?{...options.data,revision:'2',reducedMotion:options.data.reducedMotion==='true'}:{revision:'1',theme:'dark',reducedMotion:false};
  }});
  await assert.rejects(service.save({theme:'light',reducedMotion:true}));
  await service.load();await service.save({theme:'light',reducedMotion:true,path:'not sent',key:'not sent'});
  assert.deepEqual(calls[1][1].data,{revision:'1',theme:'light',reducedMotion:'true'});
  assert.equal(service.saved.revision,'2');
});
test('uncertain saves require reconciliation rather than an automatic retry',async()=>{
  let writes=0;
  const service=new AccountAppearance({async request(path,options){
    if(options){writes++;throw Object.assign(new Error('network'),{uncertain:true});}
    return {revision:String(writes),theme:'dark',reducedMotion:false};
  }});
  await service.load();await assert.rejects(service.save({theme:'light',reducedMotion:true}));
  await assert.rejects(service.save({theme:'light',reducedMotion:true}));assert.equal(writes,1);
  await service.load();assert.equal(service.saved.revision,'1');assert.equal(service.uncertain,false);
});
test('invalid saved preferences cannot overwrite the current settings',async()=>{
  const service=new AccountAppearance({async request(){return {revision:'0',theme:'unknown',reducedMotion:false};}});
  await assert.rejects(service.load());assert.equal(service.saved,null);
});
