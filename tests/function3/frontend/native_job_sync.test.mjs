import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

const source=await readFile(new URL('../../../frontend/phase11/jobs/NativeJobSync.js',import.meta.url),'utf8');
const {mountNativeJobSync}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));

test('web backup import can enter manual mode without a desktop bridge',()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'chrome');
  let accepted=0;const messages=[];
  Object.defineProperty(globalThis,'chrome',{value:undefined,configurable:true});
  try{
    const sync=mountNativeJobSync({accept(){accepted++;},status(message){messages.push(message);}});
    assert.equal(typeof sync.manual,'function');
    assert.equal(typeof sync.sync,'function');
    assert.doesNotThrow(()=>sync.manual());
    assert.doesNotThrow(()=>sync.sync());
    assert.equal(accepted,0);
    assert.deepEqual(messages,['桌面版可直接同步插件岗位；网页版可导入备份。']);
  }finally{
    if(previous)Object.defineProperty(globalThis,'chrome',previous);
    else delete globalThis.chrome;
  }
});
