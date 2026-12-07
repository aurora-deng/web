/** Explicit, append-only preview records. No existing records or settings are replaced. */
const prefix='v5-demo-';
export function demoOperations(state,day){
  const rows=[];
  const add=(collection,id,fields)=>rows.push({collection,id:prefix+id,fields:{...fields,demo:true}});
  const subjectId=prefix+'math',chapterId=prefix+'chapter';
  add('subjects','math',{name:'【演示】数学',maximum:150,target:125,archived:false});
  add('chapters','chapter',{subjectId,title:'【演示】第三章：特征值与特征向量',book:'演示学习资料',order:3,goal:'能够分解特征多项式，并验证计算结果。',evidence:[]});
  for(const [id,name]of [['eigen','特征值求解'],['poly','特征多项式'],['diag','可对角化']])add('knowledgeTopics',id,{name:'【演示】'+name,aliases:[],chapterId});
  const content=[
    ['特征值与特征向量','先计算 f(λ)=det(λI−A)，再求 f(λ)=0。\n例如 λ³−6λ²+11λ−6=(λ−1)(λ−2)(λ−3)，特征值为 1、2、3。'],
    ['行列式展开时的符号','按列展开时，代数余子式中的符号是 (−1)^(i+j)。\n完成展开后把因式乘回去，核验常数项和二次项。'],
    ['可对角化的判断','找到 n 个线性无关的特征向量时，矩阵才可对角化。\n不同特征值对应的特征向量线性无关。'],
  ];
  content.forEach(([title,body],index)=>add('notes','note-'+index,{title:'【演示】'+title,content:body,date:day,path:'数学/线性代数',subjectId,chapterId,knowledgeIds:[prefix+['eigen','poly','diag'][index]],files:[],tags:['演示数据'],updatedAt:day+'T09:00:00+08:00'}));
  for(const [index,title,front,back]of [
    [0,'特征多项式','特征多项式如何定义？','f(λ)=det(λI−A)，其根就是矩阵 A 的特征值。'],
    [1,'因式分解核验','将 (λ−1)(λ−2)(λ−3) 展开，常数项是多少？','−6。不要重复乘负号。'],
    [2,'可对角化','什么条件保证 n 阶矩阵可对角化？','存在 n 个线性无关的特征向量。'],
  ])add('flashcards','card-'+index,{title:'【演示】'+title,type:'qa',front,back,paused:false,knowledgeIds:[prefix+['poly','eigen','diag'][index]],sourceId:prefix+'note-'+index});
  ['重做特征值专题 6 题','复习行列式展开符号','整理第三章笔记','核对可对角化的判定'].forEach((title,index)=>add('tasks','task-'+index,{title:'【演示】'+title,date:day,subjectId,chapterId,estimatedMinutes:25+index*10,taskStatus:index===0?'done':index===1?'in_progress':'todo',done:index===0,activityType:'exam',...(index===0?{completedDate:day}:{})}));
  add('mistakes','mistake-0',{title:'【演示】特征多项式因式分解',content:'f(λ)=λ³−6λ²+11λ−6，求特征值。',cause:'展开时重复计算负号',solution:'分解为 (λ−1)(λ−2)(λ−3)，再乘回核验。',mastery:'new',nextReview:day,date:day,path:'数学/线性代数',knowledgeIds:[prefix+'eigen'],files:[],tags:['演示数据']});
  add('mistakes','mistake-1',{title:'【演示】相似矩阵与相同的秩',content:'相同的秩是否足以说明两个矩阵相似？',cause:'混淆必要条件与充分条件',solution:'不足以。相同的秩只是相似矩阵具有的性质之一。',mastery:'reviewing',nextReview:day,date:day,path:'数学/线性代数',knowledgeIds:[prefix+'diag'],files:[],tags:['演示数据']});
  for(let i=0;i<4;i++)add('focusSessions','focus-'+i,{title:'【演示】专注记录',subject:'【演示】数学',subjectId,activityType:'exam',seconds:1500,startedAt:day+'T'+String(8+i).padStart(2,'0')+':00:00+08:00',endedAt:day+'T'+String(8+i).padStart(2,'0')+':25:00+08:00',selfReported:true});
  add('boards','board',{title:'【演示】特征值解题路径',nodes:[{id:'p',label:'特征多项式',text:'先列出行列式。',x:80,y:70,recordId:prefix+'note-0'},{id:'r',label:'特征值',text:'因式分解后验算。',x:280,y:220,recordId:prefix+'note-1'},{id:'v',label:'特征向量',text:'求解零空间。',x:500,y:70}],edges:[{id:'e1',source:'p',target:'r',label:'求根'},{id:'e2',source:'r',target:'v',label:'代入'}]});
  add('resources','resource',{title:'【演示】线性代数学习提纲',content:'1. 行列式\n2. 矩阵的秩\n3. 特征值与特征向量\n此条仅用于界面展示。',date:day,path:'数学/线性代数',files:[],tags:['演示数据']});
  return rows.filter(row=>!(state[row.collection]||[]).some(record=>record.id===row.id)).map(row=>({
    opId:row.id+'-'+row.collection,kind:'upsert',...row,unset:[],base:{},baseExists:false,baseRecord:{},
  }));
}
export async function importStudyDemo(){
  const read=async(path,options)=>{const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});if(!response.ok)throw new Error('演示数据请求失败（'+response.status+'）');return response.json();};
  const session=await read('/api/study/session');
  if(!/^\/api\/study\/[a-f0-9]{32}\/$/.test(session.url))throw new Error('学习工作区地址无效。');
  const snapshot=await read(session.url+'api/state');
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
  const operations=demoOperations(snapshot.state,day);
  if(!operations.length)return {added:0};
  const current=await read('/api/study/session');if(current.accountId!==session.accountId||current.url!==session.url)throw new Error('账号已改变，请重新打开当前工作区后导入。');
  const result=await read(session.url+'api/sync',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':current.csrfToken},body:JSON.stringify({clientId:'v5-demo-preview',operations})});
  if(result.conflicts?.length)throw new Error('部分演示记录发生冲突，请保留当前内容并检查同步状态。');
  return {added:operations.length};
}
