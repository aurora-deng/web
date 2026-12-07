import test from 'node:test';
import assert from 'node:assert/strict';
import {storageSessionAvailable,mountLocalStorage} from '../../../frontend/phase11/settings/LocalStorage/LocalStorage.js';

test('ordinary web and unbound local sessions do not expose a native storage group',async()=>{
  assert.equal(storageSessionAvailable({available:false}),false);
  assert.equal(storageSessionAvailable({available:true,authenticated:false,accountId:'42'}),false);
  assert.equal(storageSessionAvailable({available:true,authenticated:true}),false);
  assert.equal(storageSessionAvailable({available:true,authenticated:true,accountId:'42'}),true);
  const before=Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{hostname:'example.test'}});
  try{
    let rendered=false;await mountLocalStorage({replaceChildren(){rendered=true;}});
    assert.equal(rendered,false);
  }finally{if(before)Object.defineProperty(globalThis,'location',before);else delete globalThis.location;}
});
