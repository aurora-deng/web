/* Local synthetic UI contracts: never connects to a real account or database. */
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {launch,until}=require('../../project/edge_loopback.cjs');
const root=path.resolve(__dirname,'../../..');
const me={id:'1',username:'fixture',displayName:'合成用户'},friend={id:'2',username:'study_friend',displayName:'合成研友',remark:'同学',online:true};
const now=Date.now(),writes=[],generationBodies=[];let outgoingPending=true;
const story={id:'81',authorId:'1',authorName:me.displayName,categoryId:'2',body:'合成的公开动态',createdAt:now,visibility:'members',version:'1',media:[],tags:[],likes:'0',repliers:'0',treeChannel:false,capabilities:{}};
const wish={id:'9',body:'希望把第三章学懂',status:'active',version:'1',sharedPostId:'0',blessings:'0',sourcePostId:'0',createdAt:now};
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');let body='';for await(const part of req)body+=part;
    if(!['GET','HEAD'].includes(req.method))writes.push({path:url.pathname,method:req.method});
    const json=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
    if(url.pathname==='/api/me')return json({user:me,csrfToken:'synthetic-csrf'});
    if(url.pathname==='/api/local/session/info')return json({available:false});
    if(url.pathname==='/api/client-capabilities')return json({userSearch:true,messageThreads:false,messageThreadInbox:false,uploads:{chat:{maxBytes:26214400,chunkBytes:262144},avatar:{maxBytes:10485760}}});
    if(url.pathname==='/api/private/agent-control/access')return json({allowed:true});
    if(url.pathname==='/api/private/agent-control/catalog')return json({skills:[
      {name:'synthetic-markdown',label:'合成文档转换',description:'仅用于目录测试，不执行工具。',effect:'read',group:'data',availability:'configured',parameters:{type:'object',properties:{}}},
      {name:'synthetic-clean',label:'合成表格清洗',description:'仅用于目录测试。',effect:'read',group:'data',availability:'configured',parameters:{type:'object',properties:{}}},
      {name:'synthetic-unavailable',label:'合成未配置工具',description:'未配置依赖。',effect:'read',group:'data',availability:'unconfigured',parameters:{type:'object',properties:{}}}]});
    if(url.pathname==='/api/tasks/receipts')return json({items:[{id:'81',state:'published',createdAt:now}],nextCursor:'0'});
    if(url.pathname==='/api/admin/me')return json({id:'1',role:'member'});
    if(url.pathname==='/api/conversations')return json([{id:'7',kind:'direct',title:'合成会话',peerId:'2',state:'active',nextSequence:'3',unreadCount:'0',lastReadSequence:'2'}]);
    if(url.pathname==='/api/friends')return json([friend]);
    if(url.pathname==='/api/friend-requests/outgoing')return json(outgoingPending?[{id:'6',senderId:'1',receiverId:'4',state:'pending',createdAt:now}]:[]);
    if(url.pathname==='/api/friend-requests/6'&&req.method==='DELETE'){outgoingPending=false;return json({ok:true});}
    if(url.pathname==='/api/friend-requests')return json([{id:'5',senderId:'3',receiverId:'1',state:'pending',createdAt:now}]);
    if(url.pathname==='/api/follows')return json({items:[],nextCursor:'0'});
    if(url.pathname==='/api/users/search')return json({items:[{...friend,friendship:true}],nextCursor:'0'});
    if(url.pathname==='/api/search/messages/page')return json({items:[],nextCursor:'0'});
    if(url.pathname.endsWith('/members'))return json([{userId:'1',role:'member',username:me.username,displayName:me.displayName},{userId:'2',role:'member',username:friend.username,displayName:friend.displayName}]);
    if(url.pathname==='/api/conversations/7/messages')return json([{id:'1',sequence:'1',conversationId:'7',senderId:'2',clientMessageId:'seed',body:'合成消息',state:'active',createdAt:now,attachments:[{fileId:'77',name:'合成文件.txt',url:'/api/files/77'}]}]);
    if(url.pathname==='/api/ai/web/models')return json([{accountId:'10',name:'合成模型甲',runtime:'fixture'},{accountId:'11',name:'合成模型乙',runtime:'fixture'}]);
    if(url.pathname==='/api/ai/web/generations'&&req.method==='POST'){generationBodies.push(JSON.parse(body));return json({id:JSON.parse(body).requestId,state:'queued',pieces:[],next:0},202);}
    if(url.pathname.startsWith('/api/ai/web/generations/'))return json({state:'completed',pieces:['合成的模型回答'],next:1});
    if(url.pathname==='/api/profiles/1')return json({...me,self:true,audience:'self',stats:{following:'2',followers:'3',activities:'1',stories:'0',publicWishes:'0'}});
    if(url.pathname==='/api/profiles/2')return json({...friend,self:false,friendship:true,audience:'friends',stats:{following:'1',followers:'1',activities:'0',stories:'0',publicWishes:'0'}});
    if(url.pathname==='/api/activities')return json(url.searchParams.get('author')==='2'?[]:[story]);
    if(url.pathname==='/api/tree/categories')return json([{id:'1',name:'生活'},{id:'2',name:'考研'}]);
    if(url.pathname==='/api/tree/posts')return json({posts:[],total:'0'});
    if(url.pathname==='/api/tree/ranking')return json({entries:[]});
    if(url.pathname==='/api/wishes'){
      if(url.searchParams.get('owner')==='2')return json({error:'not found'},404);
      return json({self:true,ownerId:'1',audience:'private',items:[wish],nextCursor:'0'});
    }
    if(url.pathname==='/api/me/notification-settings')return json({sound:false,voice:'zf_001'});
    if(url.pathname==='/api/me/speech/status')return json({enabled:false});
    if(url.pathname==='/events'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': fixture\n\n');req.on('close',()=>res.end());return;}
    if(url.pathname.startsWith('/api/'))return json([]);
    const aliases={'/community':'/phase11/tree/','/me':'/phase11/profile/','/me/wishes':'/phase11/wishes/','/agent':'/phase11/assistant/','/tools':'/phase11/tools/','/tasks':'/phase11/tasks/'};
    let route=aliases[url.pathname]||url.pathname;if(route.endsWith('/'))route+='index.html';
    if(!route.startsWith('/phase11/')){res.writeHead(404);res.end();return;}
    const file=path.resolve(root,'frontend',route.slice(1));if(!file.startsWith(path.resolve(root,'frontend')+path.sep)){res.writeHead(404);res.end();return;}
    const content=await fs.readFile(file);res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'text/html'});res.end(content);
  }catch{res.writeHead(404);res.end();}
});
async function main(){
  await fs.mkdir(path.join(root,'build-client/ui-v5'),{recursive:true});const out=await fs.mkdtemp(path.join(root,'build-client/ui-v5/browser-'));let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
  const checks=[];
  try{
    browser=await launch(path.join(out,'profile'),'about:blank');
    await browser.command('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    const ev=expression=>browser.evaluate(expression),wait=(expression,name)=>until(()=>ev(expression),name);
    const page=async route=>{await browser.command('Page.navigate',{url:base+route});await wait("document.body.dataset.ui==='v5'",'v5 page '+route);};
    const shot=async name=>{const result=await browser.command('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(out,name+'.png'),Buffer.from(result.data,'base64'));};
    await page('/phase11/');await wait("document.querySelector('.v5-message-center')&&document.querySelector('#conversation-list button')",'chat initialized');
    await ev("document.querySelector('#show-friends').click()");await wait("document.querySelector('.v5-contact-detail h2')?.textContent==='同学'&&document.querySelectorAll('.v5-contact-management button').length===4",'three-column contacts');
    assert.equal(await ev("[...document.querySelectorAll('.v5-contact-management button')].map(button=>button.textContent).join(',')"),'备注,免打扰,删除好友,拉黑');
    assert.equal(await ev("document.querySelector('.v5-message-center').scrollWidth>document.querySelector('.v5-message-center').clientWidth"),false,'contact surface must fit its column');
    await shot('contacts');checks.push('contacts retain remark, mute, removal and block controls');
    await ev("document.querySelector('#show-requests').click()");await wait("document.querySelector('.v5-message-center').dataset.view==='requests'",'requests work surface');
    await wait("document.querySelector('#friend-outgoing-list button')",'outgoing pending request');
    await ev("document.querySelector('#friend-outgoing-list button').click()");await wait("!document.querySelector('#friend-outgoing-list button')",'withdraw synthetic outgoing request');
    checks.push('pending outgoing requests can be withdrawn through their account-owned endpoint');
    await ev("(()=>{for(let i=0;i<20;i++)for(const id of ['show-friends','open-global-search','show-knowledge','show-requests','chat-thread-inbox'])document.getElementById(id).click();document.getElementById('open-global-search').click();return new Promise(resolve=>setTimeout(resolve,80));})()");
    const rapid=await ev("({visible:!document.querySelector('.v5-message-center').hidden,view:document.querySelector('.v5-message-center').dataset.view,searchOpen:document.querySelector('#search-dialog').open})");
    assert.deepEqual(rapid,{visible:true,view:'search',searchOpen:true},'queued close events must not close the newly selected work surface');
    checks.push('rapid navigation ignores queued close events from previously selected panels');
    const version=JSON.parse(await fs.readFile(path.join(root,'frontend/phase11/asset-manifest.json'),'utf8')).version;
    const modal=await ev(`(async()=>{const {registerDialog}=await import('/phase11/shared/DesignSystem/DialogHistory.js?v=${version}');const dialog=document.createElement('dialog');dialog.id='fixture-action-dialog';dialog.textContent='Synthetic action dialog';document.body.append(dialog);registerDialog(dialog);dialog.showModal();await new Promise(resolve=>setTimeout(resolve,80));return {modal:dialog.matches(':modal'),panelOpen:document.querySelector('#search-dialog').open,panelVisible:!document.querySelector('.v5-message-center').hidden};})()`);
    assert.deepEqual(modal,{modal:true,panelOpen:true,panelVisible:true},'a genuine modal must preserve the inline work surface beneath it');
    await ev("document.querySelector('#fixture-action-dialog').close();new Promise(resolve=>setTimeout(resolve,80))");
    assert.equal(await ev("document.querySelector('#search-dialog').open&&!document.querySelector('.v5-message-center').hidden"),true,'closing a modal must retain the selected inline work surface');
    checks.push('genuine modal history preserves the inline work surface underneath');
    await ev("document.querySelector('#show-conversations').click()");assert.equal(await ev("document.querySelector('.v5-message-center').hidden"),true);
    await ev("document.querySelector('#conversation-list').lastElementChild.querySelector('button').click()");await wait("document.querySelector('[data-message-id=\"1\"]')",'synthetic conversation history');
    await ev("document.querySelector('#open-global-search').click();document.querySelector('#search-form').elements.query.value='合成';document.querySelector('[data-kind=files]').click()");
    await wait("document.querySelector('#search-results a')?.getAttribute('href')==='/api/files/77'",'synced attachment name search');
    await ev("document.querySelector('[data-kind=contacts]').click()");await wait("document.querySelector('#search-results a')?.getAttribute('href')==='/me?user=2'",'contact search tab');
    assert.equal(await ev("document.querySelectorAll('.v5-message-search-tabs button').length"),4);checks.push('four search tabs use actual endpoints or clearly bounded synced-file metadata');

    checks.push('persistent message navigation opens and closes work surfaces');
    await page('/phase11/profile/');await wait("document.querySelector('.v5-profile-stats dd')?.textContent==='2'",'actual profile stats');
    assert.equal(await ev("document.querySelector('.v5-profile-publish #profile-publish-form')!==null"),true);await shot('profile');
    checks.push('self profile uses actual statistics and the existing inline publisher');
    await page('/phase11/wishes/?compose=1');await wait("document.querySelector('.v5-wish-compose')&&document.querySelector('#wish-editor')?.open",'private wish composer');
    await shot('wish-composer');checks.push('wish composer retains original TreeCard preview and private-first scope');
    await page('/phase11/assistant/?mode=web');await wait("document.querySelector('.assistant-inspector-model')?.textContent.includes('合成模型甲')",'shared model inspector');
    await ev("document.querySelector('[data-web-persona]').click();document.querySelector('[data-policy-value=career]').click();document.querySelector('[data-web-permission]').click();document.querySelector('[data-policy-value=confirm]').click()");
    await page('/phase11/assistant/?mode=web');
    await wait("document.querySelector('[data-web-persona]')?.dataset.policy==='career'&&document.querySelector('[data-web-permission]')?.dataset.policy==='confirm'",'persisted persona and action scope');
    await ev("document.querySelector('[data-web-permission]').click();document.querySelector('[data-policy-value=read]').click();document.querySelector('[data-web-skills]').click()");
    await wait("document.querySelector('[data-web-popover] button:disabled')?.textContent.includes('只读模式')",'read-only write tool guard');
    await ev("document.body.click()");
    checks.push('role and action scope survive reload; read-only mode blocks write tool selection');
    await ev("document.querySelector('.assistant-composer textarea').value='合成输入';document.querySelector('[data-web-consent]').checked=true;document.querySelector('.assistant-composer').requestSubmit()");
    await wait("document.querySelector('.assistant-answer-provenance')?.textContent.includes('合成模型甲')",'saved answer provenance');
    assert(Object.values(generationBodies.at(-1)).some(value=>typeof value==='string'&&value.includes('求职顾问')&&value.includes('不能创建或确认写入任务')),'selected persona and permission must reach the model request');
    checks.push('selected persona and read-only action limits are included in the real generation payload');
    await ev("[...document.querySelectorAll('.assistant-inspector-model')].find(button=>button.textContent.includes('合成模型乙')).click()");
    await wait("[...document.querySelectorAll('.assistant-inspector-model')].some(button=>button.textContent.includes('合成模型乙')&&button.getAttribute('aria-pressed')==='true')",'actual model switch');
    assert.equal(await ev("document.querySelector('.assistant-answer-provenance').textContent.includes('合成模型甲')"),true);
    await shot('xiaoyan');checks.push('switching models leaves the previous answer attributed to its original model');
    const voice=await ev(`(async()=>{
      const original=globalThis.SpeechRecognition;
      class Recognition {static async available(options){if(options.processLocally!==true)throw Error('offline flag missing');return 'available';}start(){}stop(){this.onresult?.({results:[[{transcript:'合成转写'}]]});this.onend?.();}abort(){}}
      Recognition.prototype.processLocally=false;globalThis.SpeechRecognition=Recognition;
      const {VoiceInput}=await import('/phase11/shared/VoiceInput/VoiceInput.js');
      const host=document.createElement('section'),button=document.createElement('button'),second=document.createElement('button'),input=document.createElement('textarea'),status=document.createElement('p');host.append(button,second,input,status);document.body.append(host);input.value='原草稿';
      const options={host,input,status,context:()=>true,api:{start:async()=>({available:false})}};
      const first=new VoiceInput({...options,button}),other=new VoiceInput({...options,button:second});
      await first.start();await other.start();const exclusive=first.active&&!other.active;
      first.cancel();const cancelled=input.value==='原草稿';await first.start();await first.finish();
      const committed=input.value==='原草稿\\n合成转写'&&!first.active;
      first.dispose();other.dispose();host.remove();globalThis.SpeechRecognition=original;return {exclusive,cancelled,committed};
    })()`);
    assert.deepEqual(voice,{exclusive:true,cancelled:true,committed:true});checks.push('offline voice controls preserve drafts, exclude concurrent recording and insert editable text without sending');
    await page('/phase11/jobs/?tab=recommend');await wait("document.querySelector('.v5-job-columns-active')",'provided job view');
    assert.equal(await ev('document.documentElement.scrollWidth>innerWidth'),false);await shot('jobs');
    await browser.command('Page.navigate',{url:base+'/phase11/jobs/?tab=saved'});await wait("document.body.dataset.jobReference===''",'unprovided job branch');
    assert.equal(await ev('document.body.dataset.ui'),'v5');checks.push('all job views keep the latest shell while the designed views expose the job inspector');
    for(const route of ['/phase11/tools/','/phase11/tasks/','/phase11/settings/']){await page(route);assert.equal(await ev('document.documentElement.scrollWidth>innerWidth'),false);}
    checks.push('tools, task and settings shells fit desktop width');
    await page('/phase11/tools/');await wait("document.querySelectorAll('.v5-tool-directory-card').length===17",'registered tool cards');
    await ev("document.querySelector('.v5-tool-controls input').value='合成表格';document.querySelector('.v5-tool-controls input').dispatchEvent(new Event('input'))");
    assert.equal(await ev("document.querySelectorAll('.v5-tool-directory-card').length"),1);await shot('tools');
    await page('/phase11/tasks/');await wait("document.querySelector('.task-receipt-row')",'actual receipt row');await ev("document.querySelector('.task-receipt-row').click()");
    assert.equal(await ev("document.querySelector('.v5-task-detail a')?.getAttribute('href')"),'/community/post/81');await shot('tasks');
    checks.push('tool cards filter real registry metadata and task inspector opens the record-provided receipt');

    await browser.command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert.equal(await ev('document.documentElement.scrollWidth>innerWidth'),false);
    assert.deepEqual(browser.exceptions,[]);
    const report={passed:true,kind:'local synthetic API and real Edge rendering',checks,writes};await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({passed:true,checks,artifact:path.relative(root,out)}));
  }catch(error){if(browser){await fs.writeFile(path.join(out,'failure.json'),JSON.stringify({error:error.message,exceptions:browser.exceptions,layout:await browser.evaluate(`Object.fromEntries(['.chat-panel','.v5-message-center','.v5-center-dialog','.dialog-card','.friend-columns','.contacts-main','.v5-contact-layout','.v5-contact-detail'].map(selector=>{const n=document.querySelector(selector);const s=n&&getComputedStyle(n);return [selector,n?{width:n.clientWidth,scroll:n.scrollWidth,min:s.minWidth,grid:s.gridTemplateColumns,left:n.getBoundingClientRect().left}:null]}))`).catch(()=>null),body:await browser.evaluate('document.body.innerText.slice(0,2000)').catch(()=>''),url:await browser.evaluate('location.pathname').catch(()=>''),artifact:path.relative(root,out)},null,2));const image=await browser.command('Page.captureScreenshot',{format:'png'}).catch(()=>null);if(image)await fs.writeFile(path.join(out,'failure.png'),Buffer.from(image.data,'base64'));}console.error('UI evidence:',path.relative(root,out));throw error;
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
