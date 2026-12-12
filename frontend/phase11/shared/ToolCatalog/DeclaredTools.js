import {localToolLabels} from '../../tools/LocalTools/LocalToolLabels.js?v=aaa21dfee9a5e099';
/** Checked-in companion contracts remain visible when its process is disconnected. */
export const declaredLocalTools=()=>({tools:Object.entries(localToolLabels).map(([id,label])=>({
  id,label,effect:['send_message','publish_activity','update_profile'].includes(id)?'write':'read',
  group:id==='search_authorized_documents'?'study':'system',available:false,
  description:'桌面客户端的已登记工具。连接后读取真实参数与授权状态。',
  reason:'当前未连接桌面客户端',requires:[{id:'desktop',available:false,reason:'需连接 Windows 桌面客户端'}],
}))});
export const declaredMcpTools=()=>({available:false,servers:[
  {id:'matlab',label:'MATLAB 多项式',group:'study',declaredTools:[{name:'polynomial',title:'MATLAB 多项式计算',effect:'read'}]},
  {id:'public-page',label:'合规单页采集',group:'data',declaredTools:[{name:'collect_public_page',title:'抓取公开单页正文',effect:'read'}]},
  {id:'office',label:'Office 文档生成',group:'data',declaredTools:[{name:'create_docx',title:'生成 Word 文档',effect:'write'},{name:'create_xlsx',title:'生成 Excel 表格',effect:'write'}]},
]});
