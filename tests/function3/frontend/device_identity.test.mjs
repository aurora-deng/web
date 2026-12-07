import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {deviceIdentity} from '../../../frontend/phase11/shared/DeviceIdentity/DeviceIdentity.js';

test('one origin keeps an opaque device identity across page calls and tabs',async()=>{
  const saved=new Map();
  const before=Object.fromEntries(['location','localStorage','navigator','crypto'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  try{
    for(const [key,value] of Object.entries({location:{hostname:'example.test'},crypto:webcrypto,
      navigator:{userAgent:'Desktop'},localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}}))
      Object.defineProperty(globalThis,key,{configurable:true,value});
    const first=await deviceIdentity();assert.match(first.deviceId,/^[a-f0-9]{64}$/);
    assert.deepEqual(await deviceIdentity(),first);assert.equal(first.deviceClass,'pc');
    assert.equal(saved.size,1);
    saved.set('nebula.device.id','old-format');assert.equal((await deviceIdentity()).deviceId,first.deviceId);
    Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'Android'}});
    assert.equal((await deviceIdentity()).deviceClass,'mobile');
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem(){throw Error('disabled');},setItem(){throw Error('disabled');}}});
    assert.equal((await deviceIdentity()).deviceId,(await deviceIdentity()).deviceId);
  }finally{
    for(const [key,value] of Object.entries(before))if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];
  }
});
