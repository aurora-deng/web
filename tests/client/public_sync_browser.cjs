/* Two actual browser contexts -> separate native proxies -> restored test copy.
 * Only synthetic actors are operated. No DOM dumps or screenshots are saved. */
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {openBrowser}=require('../function3/frontend/account_navigation_browser.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function main(input){
  const report={passed:false,checks:[],capturesOriginalContent:false},opened=[];
  const checked=(value,label)=>{if(!value)throw Error(label);report.checks.push(label);};
  async function browser(who,name){const b=await openBrowser(path.join(input.output,name));opened.push(b);
    await b.send('Page.enable');await b.send('Network.enable');await b.send('Network.setBlockedURLs',{urls:['https://*','http://127.0.0.1:11434/*']});
    await b.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1.25,mobile:false});
    await b.send('Network.setCookies',{cookies:who.cookies});
    await b.send('Page.addScriptToEvaluateOnNewDocument',{source:`window.__syncSockets=[];const RealWebSocket=window.WebSocket;window.WebSocket=class extends RealWebSocket{constructor(...a){super(...a);window.__syncSockets.push(this);}};`});return b;}
  async function wait(b,expression,label){for(let i=0;i<120;i++){if(await b.evaluate(expression))return;await delay(150);}throw Error(label);}
  async function navigate(b,url,ready){await b.send('Page.navigate',{url});await wait(b,ready,'page_ready');}
  async function write(b,url,method,data,status=200){return b.evaluate(`(async()=>{const info=await fetch('/api/me').then(r=>r.json());const r=await fetch(${JSON.stringify(url)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-CSRF-Token':info.csrfToken},body:JSON.stringify(${JSON.stringify(data)})});if(r.status!==${status})throw Error('write_http_'+r.status);const result=await r.json();return {id:result.id};})()`);}
  const message=(b,text)=>b.evaluate(`(()=>{const t=document.querySelector('#message-form textarea');t.value=${JSON.stringify(text)};t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#message-form').requestSubmit();})()`);
  const contains=text=>`document.querySelector('#message-list')?.textContent.includes(${JSON.stringify(text)})`;
  try{
    const a=await browser(input.a,'browser-a'),b=await browser(input.b,'browser-b'),mirror=await browser(input.a,'browser-a-second');
    for(const [page,who] of [[a,input.a],[b,input.b],[mirror,input.a]]){
      await navigate(page,who.base+'/chat?conversation='+input.conversation,`document.querySelector('#header-ws-state')?.textContent.includes('已连接') && !document.querySelector('#message-form')?.classList.contains('hidden')`);
      checked(await page.evaluate(`Boolean(document.querySelector('#conversation-list [data-builtin-friend="xiaoyan"] button'))`),'new_account_has_permanent_ai_conversation');
      checked(await page.evaluate(`[...document.querySelectorAll('.workspace-download-card,.workspace-download')].length===2 && [...document.querySelectorAll('.workspace-download-card,.workspace-download')].every(e=>e.hidden)`),'actual_native_handshake_hides_download_entries');
    }
    const tag=randomBytes(5).toString('hex'),one='合成跨端甲 '+tag,two='合成跨端乙 '+tag,missed='合成断线补齐 '+tag;
    await a.evaluate(`(()=>{const t=document.querySelector('#message-form textarea');t.value='合成好友草稿';t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#conversation-list [data-builtin-friend="xiaoyan"] button').click();})()`);
    await wait(a,`document.querySelector('#conversation-title')?.textContent==='小研' && Boolean(document.querySelector('#ai-friend-conversation [data-ai]')?.value)`,'inline_ai_friend_ready');
    checked(await a.evaluate(`location.pathname==='/chat' && !document.querySelector('#ai-friend-conversation').hidden`),'ai_friend_opens_in_current_chat_pane');
    checked(await a.evaluate(`(()=>{const t=document.querySelector('#ai-friend-conversation .assistant-composer textarea').getBoundingClientRect(),l=document.querySelector('#conversation-list').getBoundingClientRect();return t.width>200&&t.height>=32&&t.bottom<=innerHeight+1&&l.width>120;})()`),'ai_composer_and_friend_list_fit_same_desktop_window');
    await a.evaluate(`(()=>{const t=document.querySelector('#ai-friend-conversation .assistant-composer textarea');t.value='合成小研草稿';t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-conversation-id="${input.conversation}"]').click();})()`);
    await wait(a,`!document.querySelector('#message-form').classList.contains('hidden')`,'switch_to_regular_friend');
    checked(await a.evaluate(`document.querySelector('#message-form textarea').value==='合成好友草稿'`),'regular_friend_draft_survives_ai_switch');
    await a.evaluate(`document.querySelector('#conversation-list [data-builtin-friend="xiaoyan"] button').click()`);
    await wait(a,`!document.querySelector('#ai-friend-conversation').hidden`,'switch_back_to_ai_friend');
    checked(await a.evaluate(`document.querySelector('#ai-friend-conversation .assistant-composer textarea').value==='合成小研草稿'`),'ai_draft_survives_regular_friend_switch');
    await a.evaluate(`document.querySelector('#show-friends').click()`);
    await wait(a,`document.querySelector('#friend-dialog')?.open && Boolean(document.querySelector('#friend-list [data-builtin-friend="xiaoyan"] button'))`,'ai_friend_visible_in_contacts');
    await a.evaluate(`document.querySelector('#friend-list [data-builtin-friend="xiaoyan"] button').click()`);
    await wait(a,`!document.querySelector('#friend-dialog').open && !document.querySelector('#ai-friend-conversation').hidden`,'contact_opens_inline_ai_chat');
    checked(await a.evaluate(`location.pathname==='/chat' && document.querySelector('#friend-count').textContent==='1'`),'contacts_page_ai_friend_uses_same_chat_pane');
    await a.evaluate(`(()=>{const t=document.querySelector('#ai-friend-conversation .assistant-composer textarea');t.value='Reply with exactly OK.';t.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#ai-friend-conversation .assistant-composer').requestSubmit();})()`);
    await wait(a,`document.querySelector('#ai-friend-conversation [data-send]')?.dataset.running==='true'`,'inline_ai_generating');
    await a.evaluate(`document.querySelector('[data-conversation-id="${input.conversation}"]').click()`);
    await wait(a,`document.querySelector('#ai-friend-conversation .assistant-status')?.textContent.includes('回答已保存在本机')`,'background_ai_finishes');
    checked(await a.evaluate(`document.querySelector('#ai-friend-conversation').hidden && document.querySelector('#conversation-title').textContent!=='小研'`),'switching_friend_does_not_cancel_ai_generation');
    await message(a,one);for(const page of [a,b,mirror])await wait(page,contains(one),'first_message_synced');
    checked(true,'sender_recipient_and_same_account_second_surface_receive_message');
    await message(b,two);for(const page of [a,b,mirror])await wait(page,contains(two),'second_message_synced');
    checked(true,'reverse_direction_message_synced');
    await b.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await b.evaluate('window.__syncSockets.forEach(s=>s.close())');
    await message(a,missed);await wait(a,contains(missed),'offline_peer_message_committed');
    await b.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await wait(b,contains(missed),'missed_message_recovered');
    checked(await b.evaluate(`Array.from(document.querySelectorAll('#message-list .message-bubble')).filter(n=>n.textContent===${JSON.stringify(missed)}).length===1`),'reconnect_recovers_once_without_duplicates');
    await navigate(a,input.a.base+'/community#feed',`Boolean(document.querySelector('#identity')?.textContent.includes('合成'))`);
    await navigate(b,input.b.base+'/community#feed',`Boolean(document.querySelector('#identity')?.textContent.includes('合成'))`);
    const category=await a.evaluate(`fetch('/api/tree/categories').then(r=>r.json()).then(rows=>rows[0].id)`);
    const publicText='合成公开内容 '+tag;
    const post=await write(a,'/api/tree/posts','POST',{requestId:'sync-'+tag,body:publicText,categoryId:String(category),mood:'',tags:'',fileIds:''},201);
    await wait(b,`Boolean(document.querySelector('[data-story-id="${post.id}"]'))`,'public_post_refreshes_without_reload');
    checked(true,'new_public_post_appears_on_other_account');
    await b.evaluate(`document.querySelector('[data-story-id="${post.id}"] button').click()`);
    await wait(b,`document.querySelector('#post-dialog')?.open && document.querySelector('#post-content')?.textContent.includes(${JSON.stringify(publicText)})`,'public_detail_open');
    await b.evaluate(`document.querySelector('#reply-body').value='合成未发送评论草稿'`);
    const reply='合成公开评论 '+tag;
    await write(a,'/api/tree/posts/'+post.id+'/replies','POST',{requestId:'reply-'+tag,body:reply,parentReplyId:'0'},201);
    await wait(b,`document.querySelector('#replies')?.textContent.includes(${JSON.stringify(reply)})`,'public_reply_refreshes_without_reload');
    checked(await b.evaluate(`document.querySelector('#reply-body').value==='合成未发送评论草稿'`),'cross_surface_comment_keeps_unsent_draft');
    await write(a,'/api/tree/posts/'+post.id,'DELETE',{});
    await wait(b,`!document.querySelector('#post-dialog').open && !document.querySelector('[data-story-id="${post.id}"]')`,'deleted_public_content_removed');
    checked(true,'deleted_post_and_open_detail_disappear_on_other_surface');
    const categories=await a.evaluate(`fetch('/api/tree/categories').then(r=>r.json()).then(rows=>rows.map(r=>String(r.id)))`);
    if(categories.length<2)throw Error('category_fixture_requires_two_domains');
    const first='合成领域甲 '+tag,second='合成领域乙 '+tag;
    const p1=await write(a,'/api/tree/posts','POST',{requestId:'domain-a-'+tag,body:first,categoryId:categories[0],mood:'',tags:'',fileIds:''},201);
    const p2=await write(a,'/api/tree/posts','POST',{requestId:'domain-b-'+tag,body:second,categoryId:categories[1],mood:'',tags:'',fileIds:''},201);
    await navigate(b,input.b.base+'/community/tree/all',`document.body.dataset.treeView==='tree' && document.querySelector('[data-tree-cards]')?.textContent.includes(${JSON.stringify(first)}) && document.querySelector('[data-tree-cards]')?.textContent.includes(${JSON.stringify(second)})`);
    const choose=id=>`(()=>{const s=document.querySelector('#rank-category');s.value=${JSON.stringify(id)};s.dispatchEvent(new Event('change'));})()`;
    await b.evaluate(choose(categories[0]));
    await wait(b,`document.querySelector('[data-tree-cards]')?.textContent.includes(${JSON.stringify(first)}) && !document.querySelector('[data-tree-cards]')?.textContent.includes(${JSON.stringify(second)})`,'tree_category_applies_to_plaques');
    checked(true,'tree_domain_changes_its_plaques');
    await b.evaluate(choose(categories[1])+ ';'+choose(categories[0])+';'+choose(categories[1]));
    await wait(b,`document.querySelector('[data-tree-cards]')?.textContent.includes(${JSON.stringify(second)}) && !document.querySelector('[data-tree-cards]')?.textContent.includes(${JSON.stringify(first)})`,'latest_tree_category_wins');
    checked(true,'rapid_tree_domain_changes_keep_latest_selection');
    await b.evaluate(choose(''));
    await wait(b,`document.querySelector('[data-tree-cards]')?.textContent.includes(${JSON.stringify(first)}) && document.querySelector('[data-tree-cards]')?.textContent.includes(${JSON.stringify(second)})`,'all_tree_categories_restore');
    checked(true,'switching_back_to_all_restores_both_domains');
    await write(a,'/api/tree/posts/'+p1.id,'DELETE',{});await write(a,'/api/tree/posts/'+p2.id,'DELETE',{});
    await navigate(b,input.b.base+'/phase11/profile/?user='+input.a.account,`Boolean(document.querySelector('#public-name')?.textContent)`);
    const name='合成公开资料 '+tag;
    await write(a,'/api/me','PATCH',{displayName:name,biography:''});
    await b.evaluate(`window.dispatchEvent(new Event('focus'))`);
    await wait(b,`document.querySelector('#public-name')?.textContent===${JSON.stringify(name)}`,'public_profile_focus_recovery');
    checked(true,'public_profile_updates_after_returning_to_page');
    await navigate(a,input.a.base+'/chat',`Boolean(document.querySelector('#conversation-list [data-builtin-friend="xiaoyan"]'))`);
    await a.send('Page.reload',{ignoreCache:true});
    await wait(a,`Boolean(document.querySelector('#conversation-list [data-builtin-friend="xiaoyan"]'))`,'ai_friend_survives_reload');
    checked(await a.evaluate(`document.querySelector('#conversation-list [data-builtin-friend="xiaoyan"]').querySelectorAll('button').length===1 && !document.querySelector('#conversation-list [data-builtin-friend="xiaoyan"] a[href="/agent"]')`),'permanent_ai_friend_is_not_a_removable_user_relationship');
    report.passed=true;
  }catch(error){report.failure=/^[a-z0-9_]+$/.test(error.message)?error.message:'browser_check_failed';
    report.diagnostics=[];
    for(const page of opened)report.diagnostics.push(await page.evaluate(`({path:location.pathname,loginVisible:Boolean(document.querySelector('#login-form')?.getClientRects().length),chatVisible:document.querySelector('#chat-panel')?.hidden===false,composerHidden:document.querySelector('#message-form')?.classList.contains('hidden'),wsConnected:document.querySelector('#header-ws-state')?.textContent.includes('已连接'),conversationRows:document.querySelectorAll('[data-conversation-id]').length,aiEntries:document.querySelectorAll('[data-builtin-friend]').length,failedAssets:performance.getEntriesByType('resource').filter(e=>e.responseStatus>=400&&e.name.includes('/phase11/')).map(e=>({path:new URL(e.name).pathname,status:e.responseStatus}))})`).catch(()=>({unavailable:true})));
  }
  finally{for(const b of opened)b.close();fs.writeFileSync(path.join(input.output,'browser-report.json'),JSON.stringify(report,null,2));}
  return report;
}
let raw='';process.stdin.setEncoding('utf8');process.stdin.on('data',x=>raw+=x);process.stdin.on('end',async()=>{
  try{const r=await main(JSON.parse(raw));process.exitCode=r.passed?0:1;}catch{process.exitCode=1;}
});
