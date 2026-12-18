'use strict';
const $=s=>document.querySelector(s);
const esc=(s='')=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roles={admin:'管理员',ceo:'CEO',sales:'销售',purchasing:'采购',engineering:'工程',warehouse:'仓库',installation:'安装',aftersales:'售后',finance:'财务',supplier:'供应商'};
const modules={quote:{name:'报价中心',port:8991},procurement:{name:'采购中心',port:8992},aftersales:{name:'售后中心',port:8993}};
const labels={connections:'连接资料',dashboard:'CEO 总看板',home:'关联业务档案',customers:'客户档案','quote-entry':'选择报价业务',orders:'订单与变更',inventory:'共用库存',releases:'特殊放行',finance:'财务中心',masters:'共用档案',employees:'账号与权限','account-permissions':'角色与授权',audit:'操作记录',migration:'数据核对',account:'个人账号',technical:'工程下单'};
const statuses={pending:'待处理',approved:'已批准',rejected:'已拒绝',draft:'待销售确认',confirmed:'待采购执行',applied:'已执行',active:'使用中',disabled:'已停用',ordered:'已下采购单',original:'原订单',addition:'增项单'};
Object.assign(labels,OPS_LABELS);
Object.assign(labels,Object.fromEntries(Object.entries(CENTER_NAMES).map(([id,name])=>['center-'+id,name+'看板'])),{'center-marketing-spend':'平台投入登记','center-marketing-leads':'来源线索','center-design-records':'设计任务与交接','center-aftersales-issues':'售后问题统计'});
let session=null,state=null,view='tasks',project='',dialogSave=null,lastFocus=null,renderGeneration=0,moduleLink='',nextDialog=null;
const can=(...r)=>r.includes(session?.user.role);
const amount=(minor,currency='CNY')=>minor==null?'待确认':`${currency==='USD'?'US$':'¥'} ${(minor/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const stamp=s=>s?new Date(s).toLocaleString('zh-CN',{hour12:false}):'—';
const tag=s=>`<span class="tag ${['pending','draft','confirmed'].includes(s)?'pending':['approved','applied','active'].includes(s)?'done':''}">${esc(statuses[s]||s)}</span>`;
const button=(action,label,id='',kind='quiet')=>`<button class="${kind}" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
const empty=(title,detail='')=>`<div class="empty"><strong>${esc(title)}</strong>${esc(detail)}</div>`;
const table=(headers,rows)=>{const render=items=>`<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${items.join('')}</tbody></table></div>`;return rows.length>5?`<div class="compact-records"><div class="records-caption">共 ${rows.length} 条 · 先显示前 5 条</div>${render(rows.slice(0,5))}<details class="records-expand"><summary>展开其余 ${rows.length-5} 条记录</summary>${render(rows.slice(5))}</details></div>`:render(rows);};
const panel=(title,body,action='',desc='')=>`<section class="panel"><div class="panel-head"><div><h2>${title}</h2>${desc?`<p>${desc}</p>`:''}</div>${action}</div>${body}</section>`;
const head=(title,description,actions='')=>`<div class="page-head"><div><h1>${title}</h1><p>${description}</p></div><div class="actions">${actions}</div></div>`;
const input=(name,label,type='text',value='',required=true,extra='')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${required?'required':''} ${extra}></label>`;
const select=(name,label,items,value='',required=true)=>`<label>${label}<select name="${name}" ${required?'required':''}><option value="">请选择</option>${items.map(i=>`<option value="${esc(i.id)}" ${i.id===value?'selected':''}>${esc(i.label||i.name)}</option>`).join('')}</select></label>`;
const textarea=(name,label,required=true)=>`<label class="full">${label}<textarea name="${name}" ${required?'required':''} maxlength="4000"></textarea></label>`;
const products=()=>state.products.map(p=>({id:p.id,label:`${p.sku} · ${p.name}`}));
const lines=()=>state.baselines.flatMap(b=>b.lines.map(l=>({...l,label:`${b.number} · ${l.sku} · ${l.name}`})));
const projectName=id=>state.projects.find(p=>p.id===id)?.name||id;
const baselineName=id=>state.baselines.find(b=>b.id===id)?.number||id;
const readCache=new YifunReadCache();
const nativeFrames=new Map();
function clearPageCache(){readCache.clear();reminderSnapshots.clear();}
function pageLoading(el,title,description='',paths=[]){
 if(paths.length&&paths.every(path=>readCache.has((session?.user?.id||'anonymous')+':'+path)))return;
 el.innerHTML=head(title,description)+`<div class="page-skeleton" role="status" aria-label="正在加载数据"><div></div><div></div><div></div><span class="muted">加载数据中…</span></div>`;
}
async function api(path,p){
 const write=p!==undefined;
 const invalidate=write&&path!=='/api/context';
 if(invalidate)clearPageCache();
 const load=async()=>{
  const r=await fetch(path,{method:write?'POST':'GET',headers:{'Content-Type':'application/json',...(session?.csrf?{'X-Yifun-Token':session.csrf}:{})},body:write?JSON.stringify(p):undefined});
  const result=await r.json();
  if(!r.ok){
   // Invalid credentials belong to the current form. Background requests must
   // never recreate that form and erase its error or the user's input.
   if(r.status===401&&!path.startsWith('/api/auth/')&&session?.authenticated){
    session={...session,authenticated:false,user:null};clearPageCache();
    ++renderGeneration;++reminderRequest;nativeFrames.clear();login();
    $('#login-error').textContent='登录已过期，请重新登录。';
   }
   const error=new Error(result.error||'操作失败，请重试');error.status=r.status;throw error;
  }
  if(write){if(invalidate)clearPageCache();queueMicrotask(()=>refreshWorkReminders());if(invalidate)broadcastWorkChange();}return result;
 };
 const cacheable=!write&&/^\/api\/(centers\/(dashboard|records)|ops\/view|dashboard(?:\?|$)|view\/overview|connections(?:\?|$))/.test(path);
 if(!cacheable)return load();
 const generation=renderGeneration,currentView=view,scope=session?.user?.id||'anonymous';
 return readCache.read(scope+':'+path,load,{onUpdate:()=>{if(generation===renderGeneration&&view===currentView&&!$('#dialog').open&&!document.activeElement?.matches('input,select,textarea,[contenteditable]'))render().catch(error=>notify(error.message));},onError:error=>{if(generation!==renderGeneration)return;if([401,403,404].includes(error.status)){clearPageCache();if($('#dialog').open)closeModal();$('#content').innerHTML=empty('当前页面无法访问',error.message);}else notify('后台更新失败，当前显示上次数据，请点击刷新重试。');}});
}
const act=(name,p)=>api(`/api/action/${name}`,p);
function notify(message){$('#notice').textContent=message;$('#notice').classList.add('show');clearTimeout(notify.timer);notify.timer=setTimeout(()=>$('#notice').classList.remove('show'),6500);}
async function start(){
 clearPageCache();nativeFrames.clear();
 state=null;dashboardData=null;dashboardList='';moduleLink='';view='tasks';routeRecord='';
 if($('#dialog').open)closeModal();session=await api('/api/auth/session');if(!session.authenticated){login();return;}
 project=session.project_id||'';if(can('admin','ceo'))view='dashboard';if(can('supplier'))view='procurement';
 const params=new URLSearchParams(location.search),requested=params.get('view');
 if(!params.has('project')&&!params.has('salesClient')&&!can('supplier')&&session.project_id){await api('/api/context',{project_id:null});project='';}
 const allowed=new Set(['account',...workReminderRoutes().map(r=>r[0]),...workplaceCenters().flatMap(c=>c.pages.map(p=>p[0])),...(can('admin','ceo','sales','engineering')?['connections']:[]),...(can('supplier')?[]:['tasks','masters']),...(can('admin','ceo')?['dashboard','audit']:[]),...(can('admin')?['employees','migration']:[])]);
 if(requested&&allowed.has(requested))view=requested;if(can('admin','ceo')&&view==='tasks'&&!requested)view='dashboard';
 if(params.has('salesClient')){const linked=await api('/api/connections/sales-project?id='+encodeURIComponent(params.get('salesClient')));if(linked.project_id)params.set('project',linked.project_id);view='connections';}
 if(params.has('project')&&view!=='dashboard'){
  try{await api('/api/context',{project_id:params.get('project')||null});project=params.get('project')||'';}
  catch(err){await api('/api/context',{project_id:null});project='';notify(err.message);}
 }
 if(view==='dashboard'){
  dashboardTab=params.get('tab')==='finance'?'finance':'overview';dashboardProject=params.get('scope')||'';dashboardPeriod={};
  for(const key of ['from','to'])if(params.get(key))dashboardPeriod[key]=params.get(key);
  dashboardList=params.get('detail')||'';dashboardCurrency=['CNY','USD'].includes(params.get('currency'))?params.get('currency'):'CNY';
 }
 routeRecord=params.get('record')||'';
 if(routeRecord&&view==='procurement')moduleLink=`&view=orders&order=${encodeURIComponent(routeRecord)}`;
 if(routeRecord&&view==='aftersales')moduleLink=`#ticket-detail/${encodeURIComponent(routeRecord)}`;
 shell();await refresh();
 if(routeRecord&&view==='orders'){const detail=[...document.querySelectorAll('[data-baseline]')].find(e=>e.dataset.baseline===routeRecord);if(detail){detail.open=true;detail.scrollIntoView({block:'start'});}}
 if(routeRecord&&OPS_LABELS[view]&&opsData?.items.some(r=>r.id===routeRecord))await operationsAction('ops-detail',routeRecord);
 if(routeRecord&&view==='center-design-records'&&centerRecords?.items.some(r=>r.id===routeRecord))designForm(centerRecords.items.find(r=>r.id===routeRecord));
}
let routeRecord='';
function workplacePageUrl(){
 if(view==='dashboard'){dashboardUrl();return;}
 const params=new URLSearchParams({view});if(project)params.set('project',project);if(routeRecord)params.set('record',routeRecord);if(typeof aftercareSharedTaskId!=='undefined'&&aftercareSharedTaskId===routeRecord&&routeRecord)params.set('sharedTask','1');
 history.replaceState(null,'','/?'+params.toString());
}
function login(){const setup=session.needsSetup;$('#app').innerHTML=`<main class="login"><section class="login-brand"><img src="/workplace-logo.png" width="1431" height="340" alt="YIFUN LIFE 亦玩集团"><div><h1>同一个项目，<br>每一步都有记录。</h1><p>报价 · 采购 · 仓库 · 售后</p></div><small>Workplace · 完整页面版</small></section><form class="login-form" id="login-form"><h2>${setup?(session.cloud?'设置我的账号':'建立管理员账号'):'登录工作平台'}</h2><p>${session.cloud?(setup?'设置你自己的姓名和密码。':'使用邮箱或工号和密码登录。'):(setup?'首次使用先建立你的管理账号，再为各岗位创建员工账号。':'使用邮箱或工号和密码进入所属工作中心。')}</p>${setup?input('name',session.cloud?'姓名':'管理员姓名'):''}${setup?input('email','绑定邮箱','email',session.verified_email||'',true,'autocomplete="email"'+(session.verified_email?' readonly':'')):''}${input('username',setup?'工号（选填）':'邮箱或工号','text','',!setup,'autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="254"')}${input('password','密码','password','',true,`minlength="10" maxlength="256" autocomplete="${setup?'new-password':'current-password'}"`)}<p class="error" id="login-error" role="alert"></p><button>${setup?'建立账号并进入':'登录'}</button>${session.cloud?'<p><a href="/password-recovery">找回账号／密码</a></p>':''}<small>${session.cloud?'云端工作平台':'原有三个系统继续独立运行。此版本使用自己的数据。'}</small></form></main>`;$('#login-form').addEventListener('submit',async e=>{e.preventDefault();const b=e.target.querySelector('button');b.disabled=true;try{await api(`/api/auth/${setup?'setup':'login'}`,Object.fromEntries(new FormData(e.target)));await start();}catch(err){$('#login-error').textContent=err.message;}finally{b.disabled=false;}});}
function shell(){
 const nav=can('admin','ceo')?[['dashboard','CEO 总看板']]:[];
 $('#app').innerHTML=`<div class="shell"><aside class="rail"><div class="brand"><img src="/workplace-logo.png" width="1431" height="340" alt="YIFUN LIFE"><span>WORKPLACE</span></div><nav aria-label="工作平台导航">${nav.map(([id,n])=>`<button data-view="${id}"${id==='tasks'?' data-center="tasks"':''}>${n}</button>`).join('')}${navigationCenters().map(c=>`<button data-view="${c.pages[0][0]}" data-center="${c.id}">${c.name}</button>`).join('')}<span class="nav-label">管理</span>${!can('supplier')?'<button data-view="masters">共用档案</button>':''}${can('admin','ceo','sales','engineering')?'<button data-view="connections">连接资料</button>':''}${can('admin')?'<button data-view="employees">账号与权限</button><button data-view="migration">数据导入与核对</button>':''}${can('admin','ceo')?'<button data-view="audit">操作记录</button>':''}<button data-view="account">个人账号</button></nav><div class="account"><strong>${esc(session.user.name)}</strong><p>${session.read_only?'只读查看':roles[session.user.role]} · 完整页面版</p><span>${session.cloud?'云端工作平台':'本机管理员 · 免登录'}</span></div></aside><div class="workspace"><header class="center-topbar"><button class="quiet" id="center-back" data-view="${can('supplier')?'account':can('admin','ceo')?'dashboard':'tasks'}">${can('supplier')?'返回工作台':can('admin','ceo')?'返回 CEO 总看板':'返回我的待办'}</button><strong id="center-title"></strong>${!can("supplier")?`<label>切换中心<select id="center-switch">${navigationCenters().map(c=>`<option value="${c.pages[0][0]}">${c.name}</option>`).join("")}</select></label>`:""}<span id="center-project"></span></header><strong id="sales-center-label" hidden>销售看板</strong><div id="center-sections" class="center-sections" hidden></div><section id="work-reminders" class="work-reminders" aria-label="今日工作提醒" aria-live="polite"></section><main id="content" tabindex="-1"></main></div></div>`;
}
async function refresh(){session=await api('/api/auth/session');if(!session.authenticated){login();return;}project=session.project_id||'';if(!can('supplier','finance'))state=await api('/api/view/overview'+(project?`?project=${encodeURIComponent(project)}`:''));else state={projects:[],products:[],baselines:[],customers:[]};await render();}
async function chooseProject(id){await api('/api/context',{project_id:id||null});project=id;await refresh();}
function navigationCenters(){
 const centers = workplaceCenters();
 const ids = ['product_rd', 'software', 'brand_visual'];
 const members = ids.map(id => centers.find(center => center.id === id)).filter(Boolean);
 if (members.length < 2) return centers;

 const merged = {
  id: 'rd_brand',
  name: '研发与品牌中心',
  pages: members.flatMap(center => center.pages.map(([page, label]) => [
   page, page === 'center-' + center.id ? center.name.replace(/中心$/, '') : label
  ]))
 };
 const first = centers.find(center => ids.includes(center.id));
 return centers.filter(center => center === first || !ids.includes(center.id))
  .map(center => center === first ? merged : center);
}

async function render(){
 if(view==='aftersales')view='center-aftersales';
 if(!columnAccess(view)){++renderGeneration;const el=$('#content');el.innerHTML=head('没有此栏目的查看权限','请联系管理员在账号与权限中调整授权。');return;}
 try{await renderAuthorizedPage();}finally{applyColumnReadOnly();}
}
async function renderAuthorizedPage(){
 document.querySelectorAll('.rail [data-view]').forEach(b=>{b.hidden=!columnAccess(b.dataset.view);});if(view==='aftersales')view='center-aftersales';workplacePageUrl();const current=++renderGeneration;refreshWorkReminders();const section = navigationCenters().find(center => center.pages.some(([page]) => page === view)) || sectionForView(view);
 const center=(Boolean(modules[view])&&view!=='aftersales')||section?.id==='finance';const wasCenter=$('.shell').classList.contains('center-view');$('.shell').classList.toggle('center-view',center);$('.shell').classList.toggle('dashboard-view',view==='dashboard');$('.shell').classList.toggle('aftersales-original-view',view==='center-aftersales-workflow');$('#center-title').textContent=section?.name||modules[view]?.name||labels[view]||'';$('#center-project').textContent=project?projectName(project):'全部项目';
 if($('#center-switch')&&section)$('#center-switch').value=section.pages[0][0];
 $('#sales-center-label').hidden=section?.id!=='crm';
 const sections=$('#center-sections'),group=section?.groups?.find(g=>g.pages.some(([page])=>page===view));
 sections.hidden=!section||section.pages.length<2||section.id==='crm';sections.classList.toggle('center-sections-grouped',Boolean(group));
 sections.innerHTML=sections.hidden?'':group?`<nav class="center-group-tabs" aria-label="${esc(section.name)}分区">${section.groups.map(g=>`<button data-view="${g.pages[0][0]}" data-center-group="${g.pages[0][0]}">${esc(g.name)}</button>`).join('')}</nav><nav class="center-page-tabs" aria-label="${esc(group.name)}页面">${group.pages.map(([id,name])=>`<button data-view="${id}">${esc(name)}</button>`).join('')}</nav>`:`${section.id==='marketing'?'':`<strong>${esc(section.name)}</strong>`}<nav aria-label="${esc(section.name)}页面">${section.pages.filter(([id])=>section.id!=='marketing'||id==='center-marketing').map(([id,name])=>`<button data-view="${id}">${esc(name)}</button>`).join('')}</nav>`;
 if(center&&!wasCenter)$('#center-back').focus();document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-current',(b.dataset.center?b.dataset.center===section?.id:b.dataset.centerGroup?b.dataset.centerGroup===group?.pages[0][0]:b.dataset.view===view)?'page':'false'));const el=$('#content');el.className='';el.hidden=false;if([...nativeFrames.values()].some(frame=>frame.style.display==='block'))readCache.markStale();nativeFrames.forEach(frame=>frame.style.display='none');if(wasCenter&&!center)el.focus();
 if(view==='quote-entry'){el.style.padding='';el.innerHTML=quoteEntry();return;}
 if(view==='quote'&&state?.online_quote){el.style.padding='';await renderOnlineQuote(el,current);return;}
 if(modules[view]){
  const src=(session?.module_urls?.[view]||`http://127.0.0.1:${modules[view].port}/`)+`?workspace=1${moduleLink}`;
  const key=JSON.stringify([session.user.id,project,src]);let frame=nativeFrames.get(view);
  if(!frame||frame.dataset.context!==key){frame?.remove();frame=document.createElement('iframe');frame.title=modules[view].name;frame.src=src;frame.dataset.context=key;frame.className='retained-module-frame';el.after(frame);nativeFrames.set(view,frame);}
  el.hidden=true;frame.style.display='block';return;
 }
 el.style.padding='';
 if(['production-wood','production-upholstery','production-paint','production-metal'].includes(view)){await renderProductionWorkshop(el,view.slice(11),current);return;}
 if(view==='center-aftersales-workflow'){renderAftersalesWorkflow(el);return;}
 if(view==='center-aftersales-issues'){await renderAftersalesAnalysis(el,current);return;}
 if(view==='center-marketing-spend'||view==='center-design-records'){await renderCenterRecords(el,view,current);return;}
 if(view==='center-marketing-leads'){await renderOperations(el,'leads',current);return;}
 if(view.startsWith('center-')&&CENTER_NAMES[view.slice(7)]){await renderCenter(el,view.slice(7),current);return;}
 if(OPS_LABELS[view]){await renderOperations(el,view,current);return;}
 if(view==='connections'){await renderConnections(el,current);}
 else if(view==='dashboard'){await companyDashboard(el,current);}
 else if(view==='customers')el.innerHTML=customerPage();
 else if(view==='home')el.innerHTML=home();
 else if(view==='orders')el.innerHTML=orders();
 else if(view==='inventory')el.innerHTML=stockPage();
 else if(view==='releases')el.innerHTML=releases();
 else if(view==='masters')el.innerHTML=masters();
 else if(view==='finance'){
  el.innerHTML=head('财务中心','功能已纳入此版本，目前不开放业务操作。')+panel('客户款项与供应商结算',`<div class="finance-plan"><p>开放后按项目查看原单、增项、收款和变更差额。</p><ul><li>分期收款：逐笔保留到账日期、金额与凭证。</li><li>Credit 与补差价：关联销售确认的变更，保留原成交金额。</li><li>尾款核对：原单 + 增项 + 补价 − Credit − 已收款。</li><li>更正记录：追加冲销，保留原记录与操作人。</li><li>供应商结算：保留采购中心付款、发票和成本功能。</li></ul><p class="form-help">财务权限与操作接口均未开放。订金确认岗位尚待确定，当前可由 CEO 审核特殊放行申请。</p></div>`);
  if(state.finance_enabled){const f=await api('/api/view/finance'+(project?`?project=${project}`:''));if(current!==renderGeneration)return;el.innerHTML=head('财务中心','分期收款与变更差额，按订单分别核对。',button('finance-entry','登记款项','','secondary'))+panel('订单账款',table(['订单','成交金额','已收款','Credit','补价','待核对余额'],f.items.map(b=>`<tr><td>${esc(b.number)}</td><td>${amount(b.agreed_minor,b.currency)}</td><td>${amount(b.receipt,b.currency)}</td><td>${amount(b.credit,b.currency)}</td><td>${amount(b.surcharge,b.currency)}</td><td>${amount(b.remaining_minor,b.currency)}</td></tr>`)))+panel('收款与差额记录',table(['日期','类型','金额','凭证','操作'],f.items.flatMap(b=>b.entries.map(e=>`<tr><td>${esc(e.record_date)}</td><td>${esc({receipt:'收款',credit:'Credit',surcharge:'补价'}[e.kind])}</td><td>${amount(e.amount_minor,e.currency)}</td><td>${esc(e.reference)}</td><td>${!e.reversal_of?button('finance-reverse','追加冲销',e.id):tag('冲销记录')}</td></tr>`))));state.finance=f.items;}
 }
 else if(view==='technical'){const r=await api('/api/view/technical'+(project?'?project='+project:''));if(current!==renderGeneration)return;state.technical=r;el.innerHTML=head('工程核对','核对采购规格、验收要求与异常意见。首期不包含工厂执行。')+panel('采购产品规格',r.items.length?table(['采购单／产品','规格与安装','验收意见','操作'],r.items.map(i=>`<tr><td>${esc(i.po_number)}<small>${esc(i.product_name)} · ${esc(i.model)}</small></td><td>${esc(i.specification)}<small>${esc(i.material_process)} ${esc(i.installation_method)}</small></td><td>${r.notes.filter(n=>n.entity_id===i.id).map(n=>`<p>${esc(JSON.parse(n.detail_json).note)}<small>${esc(n.actor_name)} · ${stamp(n.created_at)}</small></p>`).join('')||'待核对'}</td><td>${can('engineering','purchasing')?button('technical-review','追加核对意见',i.id):''}</td></tr>`)):empty('暂无待核对采购产品'));}
 else if(view==='employees'||view==='account-permissions'){await renderAccountAccess(el,current);}
 else if(view==='audit'){const r=await api('/api/view/audit');if(current!==renderGeneration)return;el.innerHTML=head('操作记录','保留最近 300 条操作，原始记录存于数据库。')+panel('业务操作',r.items.length?table(['时间','操作','人员','关联记录'],r.items.map(a=>`<tr><td>${stamp(a.created_at)}</td><td>${esc(a.action)}</td><td>${esc(a.actor_name)}</td><td><details><summary>${esc(a.entity)} · ${esc(a.entity_id.slice(0,12))}</summary><pre>${esc(JSON.stringify(JSON.parse(a.detail_json),null,2))}</pre></details></td></tr>`)):empty('还没有业务操作'));}
 else if(view==='migration'){const r=await api('/api/view/migration');if(current!==renderGeneration)return;el.innerHTML=head('数据核对','保留来源、原编号与原始内容。尚未确认的记录不进入业务主档。',button('migration-stage','暂存原始记录','','secondary'))+`<div class="notice">此版本尚未迁入在线数据。客户、项目和 SKU 对应关系须先核对；两处库存余额不能直接相加。</div>`+panel('待核对记录',r.items.length?table(['来源','原编号','类型','状态'],r.items.map(r=>`<tr><td>${esc(r.source_system)}<small>${esc(r.source_environment)}</small></td><td>${esc(r.legacy_id)}</td><td>${esc(r.entity_type)}</td><td>${tag(r.status)}</td></tr>`)):empty('尚未暂存旧记录','先从原系统导出，再分批提交核对。'));}
 else if(view==='account')el.innerHTML=head('个人账号',`${esc(session.user.name)} · ${session.read_only?'只读查看':roles[session.user.role]}`)+panel('登录资料',`<div class="panel-body"><p>工号：${esc(session.user.username||'待设置')}</p><p>绑定邮箱：${esc(session.user.email)}</p><div class="actions legend">${session.cloud?button('password','修改密码')+button('logout','退出登录')+'<span>账号和密码由你自行设置</span>':'<span>本机已启用管理员免登录</span>'}</div></div>`);
}
function customerPage(){return head('客户档案','客户资料录入一次，商机、报价和订单共同使用。',can('admin','sales')?button('customer','新建客户','','secondary'):'')+customerTable();}
function customerTable(){return panel('客户',state.customers.length?table(['编号','客户名称','联系人','电话','操作'],state.customers.map(c=>`<tr><td>${esc(c.code)}</td><td>${esc(c.name)}</td><td>${esc(c.contact||'—')}</td><td>${esc(c.phone||'—')}</td><td>${can('admin','sales')?button('rename-customer','修改名称',c.id):''}</td></tr>`)):empty('尚未建立客户','可在这里新建客户，也可在开始报价时填写新客户。'));}
function quoteEntry(){const ps=state.projects;return head('选择报价业务','已有商机可从商机管理直接进入报价；直接报价时填写客户和需求名称即可。',can('sales')?button('quote-start','开始新报价','','secondary'):'')+panel('继续已有业务的报价',ps.length?table(['需求／项目','客户','操作'],ps.map(p=>`<tr><td><strong>${esc(p.name)}</strong><small>${esc(p.code)}</small></td><td>${esc(p.customer_name)}</td><td>${button('project-quote','进入报价',p.id)}${button('project-orders','查看订单',p.id)}</td></tr>`)):empty('还没有报价业务','点击“开始新报价”，或从商机进入报价。'))+`<p class="form-help">同一需求修改报价时，从已有业务继续；已下单的新增内容，请在订单中发起增项。</p>`;}
function home(){const ps=state.projects.filter(p=>!project||p.id===project);return head('关联业务档案','报价自动关联客户和需求；订单、工程、采购和交付沿用同一份资料。')+panel('业务关联与参与人员',ps.length?table(['需求／项目','客户','负责人','工作入口'],ps.map(p=>`<tr><td><strong>${esc(p.name)}</strong><small>${esc(p.code)}</small></td><td>${esc(p.customer_name)}</td><td>${esc(p.owner||'待分配')}<small>${p.member_count} 位成员</small>${can('admin')?button('members','项目成员',p.id):''}</td><td class="row-links">${button('project-orders','订单',p.id)}${session.modules.includes('quote')?button('project-quote','报价',p.id):''}${button('project-tasks','任务',p.id)}</td></tr>`)):empty('暂无关联业务','销售从客户或商机开始报价后，资料会自动关联到这里。'));}
function orders(){return head('订单与变更','已下单报价保持原样。增加内容另建增项；减量或换型经销售确认，再交采购处理。',can('sales')?button('change-create','发起减量／换型','','secondary'):'')+panel('报价转正式订单',state.quotations.length?table(['报价','项目／类型','成交金额','状态','操作'],state.quotations.map(q=>`<tr><td>${esc(q.contract_no)}</td><td>${esc(q.project_name)}<small>${q.document_type==='addition'?'增项报价':'原报价'}</small></td><td>${amount(q.final_amount==null?null:Math.round(q.final_amount*100),q.final_currency)}</td><td>${tag(q.ordered_at?'已下单锁定':q.voided_at?'已作废':q.archived_at?'已归档':q.is_finalized?'已确认报价':'草稿')}</td><td>${can('sales')&&q.is_finalized&&!q.ordered_at&&!q.voided_at&&!q.archived_at?button('order-from-quote','确认下单',q.id):''}</td></tr>`)):empty('暂无可查看的报价','从商机或报价工作台开始报价，确认报价后在这里下单，无需再次建立项目。'))+panel('已下单记录',state.baselines.length?state.baselines.map(b=>`<details class="details" data-baseline="${esc(b.id)}"><summary tabindex="0">${esc(b.number)} · ${esc(b.project_name)} · ${b.kind==='addition'?'增项单':'原单'}　${tag(b.release_route?'已放行':'pending')}</summary><p>${b.agreed_minor!=null?`成交 ${amount(b.agreed_minor,b.currency)} · 订金要求 ${amount(b.deposit_required_minor,b.currency)}`:'报价明细已锁定'}</p><div class="actions">${can('sales')?button('addition','新建增项',b.id,'secondary'):''}${can('sales','purchasing')&&!b.release_route?button('request-release','申请 CEO 特批',b.id,'secondary'):''}${state.deposit_confirmation_role===session.user.role?button('confirm-deposit','确认订金到账',b.id,'secondary'):''}</div>${table(['产品','原数量','当前需求','已分配采购','已交付'],b.lines.map(l=>`<tr><td>${esc(l.name)}<small>${esc(l.sku)} ${esc(l.effective_model)}</small></td><td>${l.quantity}</td><td>${l.effective_quantity}</td><td>${l.allocated}</td><td>${l.delivered}</td></tr>`))}</details>`).join(''):empty('尚无已下单记录'))+panel('减量与型号变更',state.changes.length?table(['原产品','变更后','原因／客户确认','状态','操作'],state.changes.map(c=>`<tr><td>${esc(c.original_name)}</td><td>${esc(state.products.find(p=>p.id===c.new_product_id)?.name)}<small>${c.new_quantity} · ${esc(c.new_model)}</small></td><td>${esc(c.reason)}<small>${esc(c.customer_evidence)}</small></td><td>${tag(c.status)}</td><td>${can('sales')&&c.status==='draft'?button('change-confirm','销售确认',c.id):can('purchasing')&&c.status==='confirmed'?button('change-apply','处理采购变更',c.id):''}</td></tr>`)):empty('暂无减量或换型记录'))+panel('客户交付',state.deliveries.length?table(['发货单','承运方式','运单／签收','发货日期'],state.deliveries.map(d=>`<tr><td>${esc(d.number)}</td><td>${esc(d.carrier)}</td><td>${esc(d.tracking_number)}</td><td>${esc(d.delivered_at)}</td></tr>`)):empty('暂无交付记录','由仓库从库存占用中确认发货。'));}
function stockPage(){return head('共用库存','采购入库、客户发货和售后领用使用同一份库存；占用后，可用数量同步减少。',can('warehouse')?button('stock-reserve','为客户发货占用库存','','secondary'):'')+panel('库存余额',state.products.length?table(['SKU／产品','实物在库','已占用','可用','单位'],state.products.map(p=>`<tr><td>${esc(p.sku)}<small>${esc(p.name)}</small></td><td class="number">${p.on_hand}</td><td class="number">${p.reserved}</td><td class="number"><strong>${p.available}</strong></td><td>${esc(p.unit)}</td></tr>`)):empty('暂无共用产品','先建立产品，采购收货并验收后形成库存。'))+panel('待出库占用',state.reservations.length?table(['产品','数量','用途','关联单据','操作'],state.reservations.map(r=>`<tr><td>${esc(r.product_name)}</td><td>${r.quantity}</td><td>${r.purpose==='delivery'?'客户交付':'售后领用'}</td><td>${esc(r.ticket_id||lines().find(l=>l.id===r.baseline_line_id)?.label||'')}</td><td>${can('warehouse')?button(r.purpose==='delivery'?'deliver':'stock-issue',r.purpose==='delivery'?'确认发货':'确认领用出库',r.id):''}${can('warehouse')||(can('aftersales')&&r.actor_id===session.user.id)?button('stock-cancel','撤回占用',r.id):''}</td></tr>`)):empty('暂无待出库占用'))+panel('最近库存流水',state.stock_history.length?table(['时间','产品','变化数量','原因'],state.stock_history.map(m=>`<tr><td>${stamp(m.created_at)}</td><td>${esc(m.product_name)}</td><td class="number">${m.quantity>0?'+':''}${m.quantity}</td><td>${esc({receipt:'采购入库',delivery:'客户发货',service_issue:'售后领用'}[m.kind]||m.kind)}</td></tr>`)):empty('尚无库存流水'));}
function releases(){return head('特殊放行','仅 CEO 可以批准或拒绝。管理员可查看全过程与操作记录。')+`<div class="notice">${state.deposit_confirmation_role?'订金确认岗位：'+roles[state.deposit_confirmation_role]:'订金确认岗位尚未指定，正常下单保持待确认；特殊订单由 CEO 审批。'}</div>`+panel('放行申请',state.releases.length?table(['订单','申请原因','状态','审批说明','操作'],state.releases.map(r=>`<tr><td>${esc(r.number)}<small>${esc(r.project_name)}</small></td><td>${esc(r.reason)}</td><td>${tag(r.status)}</td><td>${esc(r.decision_note||'—')}</td><td>${can('ceo')&&r.status==='pending'?button('decide-release','审批',r.id):''}</td></tr>`)):empty('暂无特殊放行申请'));}
function masters(){return head('共用档案','固定编号连接各个工作流；修改名称不会改写历史报价或交付记录。',`${can('admin','sales')?button('customer','新建客户','','secondary'):''}${can('admin','purchasing')?button('product','新建共用产品','','secondary'):''}${can('admin')?button('ops-locations','仓库与库位','','secondary'):''}`)+customerTable()+panel('项目',state.projects.length?table(['编号','项目名称','客户','负责人','操作'],state.projects.map(p=>`<tr><td>${esc(p.code)}</td><td>${esc(p.name)}</td><td>${esc(p.customer_name)}</td><td>${esc(p.owner||'—')}</td><td>${can('admin','sales')?button('rename-project','修改名称',p.id):''}${can('admin')?button('members','项目成员',p.id):''}</td></tr>`)):empty('尚未建立关联业务'))+panel('共用产品',state.products.length?table(['SKU','名称','规格','单位'],state.products.map(p=>`<tr><td>${esc(p.sku)}</td><td>${esc(p.name)}</td><td>${esc(p.specification||'—')}</td><td>${esc(p.unit)}</td></tr>`)):empty('尚未建立产品','产品价格、图片及报价分类继续在报价中心维护。'));}
function modal(title,fields,onSave,submit='保存',bind){lastFocus=document.activeElement;dialogSave=onSave;$('#dialog-title').textContent=title;$('#dialog-fields').innerHTML=`<div class="form-grid">${fields}</div>`;$('#dialog-error').textContent='';$('#submit-dialog').textContent=submit;$('#dialog').showModal();bind?.();}
function closeModal(){$('#dialog').close();dialogSave=null;lastFocus?.focus();}
$('#close-dialog').onclick=closeModal;$('#cancel-dialog').onclick=closeModal;
$('#dialog-form').addEventListener('submit',async e=>{e.preventDefault();const submit=$('#submit-dialog');submit.disabled=true;$('#dialog-error').textContent='';try{await dialogSave(Object.fromEntries(new FormData(e.target)));closeModal();await refresh();if(nextDialog){const show=nextDialog;nextDialog=null;show();}else notify('已保存');}catch(err){$('#dialog-error').textContent=err.message;}finally{submit.disabled=false;}});
document.addEventListener('click',async e=>{const b=e.target.closest('[data-view],[data-action]');if(!b)return;if(b.tagName==='A'){if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();}try{if(b.dataset.view){moduleLink='';routeRecord='';view=b.dataset.view;await render();return;}await action(b.dataset.action,b.dataset.id);}catch(err){notify(err.message);}});
async function action(name,id){
 if(await accountAccessAction(name,id))return;
 if(await reminderAction(name,id))return;
 if(await connectionAction(name,id))return;
 if(await centerAction(name,id))return;
 if(await operationsAction(name,id))return;
 if(await dashboardAction(name,id))return;
 if(name==='refresh'){clearPageCache();nativeFrames.forEach(frame=>frame.remove());nativeFrames.clear();await refresh();notify('资料已刷新');return;}
 if(name==='logout'){await api('/api/auth/logout',{});await start();return;}
 if(name.startsWith('project-')){moduleLink='';routeRecord='';view=name.slice(8);await chooseProject(id);return;}
 if(name==='customer')return modal('新建客户',input('name','客户名称')+input('code','客户编号（选填）','text','',false,'placeholder="留空自动生成"')+input('contact','联系人','text','',false)+input('phone','电话','text','',false)+input('email','邮箱','email','',false),p=>act('customers',p));
 if(name==='opportunity-quote'){
  const result=await opsCall('start-quote',{opportunity_id:id});
  await api('/api/context',{project_id:result.id,quote_kind:'original',parent_order_id:null});
  view='quote';moduleLink='';await refresh();return;
 }
 if(name==='quote-start'){
  const customers=[...state.customers.map(c=>({id:c.id,name:`${c.name} · ${c.code}`})),{id:'new',name:'新增客户…'}];
  const fields=`<div class="full">${select('customer_id','报价客户（必填）',customers,state.customers.length?'':'new')}</div><fieldset id="project-new-customer" class="center-form-fields project-new-customer full"><p class="form-help full">填写新客户名称，客户编号自动生成。</p>${input('customer_name','新客户名称（必填）','text','',true,'placeholder="公司或客户名称"')}<details class="project-customer-details full"><summary>联系人资料（选填）</summary><div class="form-grid">${input('customer_contact','联系人','text','',false)}${input('customer_phone','电话','text','',false)}${input('customer_email','邮箱','email','',false)}</div></details></fieldset>`+
   input('name','本次需求／项目名称（必填）','text','',true,'placeholder="例如：迪拜儿童乐园"')+`<p class="form-help full">客户和名称会带入报价，成交后继续用于订单和交付。已有商机请从商机的“进入报价”继续。</p>`;
  let created=null;
  return modal('开始新报价',fields,async p=>{
   const payload={name:p.name};
   if(p.customer_id==='new')payload.new_customer={name:p.customer_name,contact:p.customer_contact||'',phone:p.customer_phone||'',email:p.customer_email||''};else payload.customer_id=p.customer_id;
   created=created||await opsCall('start-quote',payload);
   await api('/api/context',{project_id:created.id,quote_kind:'original',parent_order_id:null});
   view='quote';moduleLink='';
  },'进入报价',()=>{
   const customer=$('#dialog-fields [name="customer_id"]'),fields=$('#project-new-customer');
   const update=()=>{fields.hidden=customer.value!=='new';fields.disabled=fields.hidden;};
   customer.addEventListener('change',update);update();
  });
 }
 if(name==='product')return modal('新建共用产品',input('sku','SKU')+input('name','产品名称')+input('unit','计量单位')+input('specification','规格','text','',false),p=>act('products',p));
 if(name.startsWith('rename-')){const entity=name==='rename-customer'?'customers':'projects',r=state[entity].find(x=>x.id===id);return modal('修改名称',input('name','名称','text',r.name)+`<p class="form-help">编号保持 ${esc(r.code)}。历史单据保留原来的名称。</p>`,p=>act('master-update',{...p,entity,id,version:r.version}));}
 if(name==='order-from-quote'){const q=state.quotations.find(x=>x.id===id);return modal('确认下单并锁定报价',`<p class="full">${esc(q.contract_no)} · 成交金额 ${amount(Math.round(q.final_amount*100),q.final_currency)}。确认后，本报价作为原始成交记录保留。</p>`+input('deposit_required',`本单要求订金（${q.final_currency}）`,'number','',false,'min="0.01" step="0.01"')+`<p class="form-help">尚未约定的订金留空，系统会保持待确认；不自动设定比例。</p>`,p=>act(name,{...p,quote_id:id}),'确认下单');}
 if(name==='addition'){const b=state.baselines.find(b=>b.id===id);await api('/api/context',{project_id:b.project_id,quote_kind:'addition',parent_order_id:id});project=b.project_id;view='quote';await refresh();notify('已进入增项报价，请只加入新增内容');return;}
 if(name==='request-release')return modal('申请 CEO 特殊放行',`<p class="full">${esc(baselineName(id))}</p>`+textarea('reason','特殊放行原因'),p=>act(name,{...p,baseline_id:id}),'提交申请');
 if(name==='decide-release')return modal('CEO 审批放行',select('decision','审批结果',[{id:'approved',name:'批准放行'},{id:'rejected',name:'拒绝放行'}])+textarea('note','审批说明'),p=>act(name,{...p,id}),'确认审批');
 if(name==='confirm-deposit'){const b=state.baselines.find(b=>b.id===id);return modal('确认订金到账',input('amount',`到账金额（${b.currency}）`,'number','',true,'min="0.01" step="0.01"')+input('reference','到账凭证号'),p=>act(name,{...p,baseline_id:id,currency:b.currency}),'确认到账');}
 if(name==='change-create')return modal('发起减量或型号变更',select('baseline_line_id','原订单产品',lines())+select('new_product_id','变更后产品',products())+input('new_quantity','变更后总数量','number','',true,'min="0" step="any"')+input('new_model','变更后型号','text','',false)+textarea('reason','变更原因')+textarea('customer_evidence','客户确认记录／凭证位置'),p=>act(name,p),'保存待确认变更');
 if(name==='change-confirm'){const c=state.changes.find(c=>c.id===id);return modal('销售确认变更',`<p class="full">${esc(c.original_name)} → ${esc(state.products.find(p=>p.id===c.new_product_id)?.name)}，数量 ${c.new_quantity}。<br>客户确认记录：${esc(c.customer_evidence)}</p>`,()=>act(name,{id,version:c.version}),'确认交采购执行');}
 if(name==='change-apply'){const c=state.changes.find(c=>c.id===id),r=await api(`/api/change-purchases?id=${id}`);return modal('采购执行变更',`<p class="full">请与供应商核对以下未执行采购行。已收货或已发货的货物须先处理实物异常，不能直接改成其他型号。</p>`+r.items.map((i,n)=>`<div class="full field-group"><strong>${esc(i.po_number)} · ${esc(i.product_name)}</strong>${input('qty_'+n,'调整后采购数量','number',i.quantity,true,'min="1" step="1"')}${input('price_'+n,'调整后采购单价','number',i.unit_price,true,'min="0" step="0.01"')}</div>`).join('')+`<p class="form-help full">${r.items.length?'采购条件会重新标记待核实。':'尚未分配采购单，确认后按新需求采购。'} 原报价保留，客户差额另待财务核对。</p>`,p=>act(name,{id,version:c.version,allocations:r.items.map((i,n)=>({item_id:i.id,quantity:Number(p['qty_'+n]),unit_price:p['price_'+n]}))}),'确认执行');}
 if(name==='stock-reserve')return modal('为客户发货占用库存',select('baseline_line_id','订单产品',lines())+input('quantity','本次发货数量','number','',true,'min="0.01" step="any"'),p=>{const l=lines().find(l=>l.id===p.baseline_line_id);return act(name,{...p,product_id:l.effective_product_id,purpose:'delivery'});},'占用库存');
 if(name==='deliver')return modal('确认客户发货',await outboundLocation()+input('carrier','承运方式')+input('tracking_number','运单号／自提签收记录')+input('delivered_at','发货日期','date',new Date().toISOString().slice(0,10))+textarea('note','补充说明',false),p=>act(name,{...p,id}),'确认出库并留存交付记录');
 if(name==='stock-issue'||name==='stock-cancel'){const r=state.reservations.find(r=>r.id===id);return modal(name==='stock-issue'?'确认售后配件出库':'撤回库存占用',`<p class="full">${esc(r.product_name)} × ${r.quantity}。${name==='stock-issue'?'出库后自动写入对应售后单的配件记录。':'撤回后数量恢复为可用。'}</p>`+(name==='stock-issue'?await outboundLocation():'')+textarea('note','说明',false),p=>act(name,{...p,id}),'确认');}
 if(name==='technical-review')return modal('追加规格／验收意见',textarea('note','核对意见与处理建议'),p=>act(name,{...p,item_id:id}));
 if(name==='employee')return modal('添加岗位账号',input('name','员工姓名')+input('username','工号（选填）','text','',false,'minlength="1" maxlength="40" autocapitalize="none"')+input('email','绑定邮箱','email')+select('role','工作岗位',Object.entries(roles).map(([id,name])=>({id,name})))+select('supplier_id','关联供应商（仅供应商账号填写）',state.suppliers,'',false)+input('password','初始密码','password','',true,'minlength="10" maxlength="256" autocomplete="new-password"')+`<p class="form-help">每个账号对应一个实际岗位。财务账号可先建立，业务功能暂未开放。</p>`,p=>api('/api/employees',p),'创建账号');
 if(name==='recovery-link')return modal('生成一次性账号重置链接',input('email','账号邮箱','email',id)+`<p class="full">链接仅可使用一次，30 分钟内有效。请直接交给对应账号本人，由本人设置密码。</p>`,async p=>{const r=await api('/api/employee-recovery-link',p);nextDialog=()=>modal('一次性重置链接',`<p class="full">${esc(r.email)} · 请将完整链接交给本人，使用后立即失效。</p><label class="full">重置链接<textarea readonly>${esc(r.url)}</textarea></label>`,()=>Promise.resolve(),'关闭');},'生成链接');
 if(name==='employee-username'){const user=state.employees.find(u=>u.id===id);return modal('设置登录工号',`<p class="full">${esc(user.name)} · 设置后可用邮箱或工号登录，密码和权限保持原样。</p>`+input('username','工号','text',user.username||'',true,'minlength="1" maxlength="40" autocapitalize="none"')+'<p class="form-help full">1 至 40 位，可使用中文、字母、数字及 . _ -；每个工号只能对应一个账号。</p>',p=>api('/api/employee-username',{...p,id}),'保存工号');}
 if(name==='employee-password'){const u=state.employees.find(x=>x.id===id);return modal('重置员工密码',`<p class="full">${esc(u.name)} · ${esc(u.email)}。保存后该员工原登录会话立即失效，请使用新密码重新登录。</p>`+input('password','新密码','password','',true,'minlength="10" maxlength="256" autocomplete="new-password"')+input('confirm','确认新密码','password','',true,'minlength="10" maxlength="256" autocomplete="new-password"'),p=>api('/api/employee-password',{...p,id}),'保存新密码');}
 if(name==='employee-status'){const u=state.employees.find(u=>u.id===id);return modal(u.status==='active'?'停用员工账号':'恢复员工账号',`<p class="full">${esc(u.name)} · ${roles[u.role]}。状态修改后，该员工现有登录会话会失效。</p>`,()=>api('/api/employee-status',{id,status:u.status==='active'?'disabled':'active'}),'确认');}
 if(name==='password')return modal('修改登录密码',input('current','当前密码','password','',true,'autocomplete="current-password"')+input('password','新密码','password','',true,'minlength="10" autocomplete="new-password"'),p=>api('/api/password',p));
 if(name==='migration-stage')return modal('暂存原始数据供核对',select('source_system','来源系统',[{id:'quote',name:'报价'},{id:'procurement',name:'采购'},{id:'aftersales',name:'售后'}])+input('source_environment','来源环境／导出批次')+input('entity_type','记录类型，如 customer、project、product')+textarea('raw','原始 JSON 记录数组')+`<p class="form-help">每条须保留原 id，每批最多 500 条。这里只暂存原记录，不合并主档或增加库存。</p>`,p=>{const records=JSON.parse(p.raw);delete p.raw;return act('migration-stage',{...p,records});},'暂存核对');
 if(name==='finance-entry')return modal('登记收款或变更差额',select('baseline_id','订单',state.baselines.map(b=>({id:b.id,name:b.number})))+select('kind','款项类型',[{id:'receipt',name:'收款'},{id:'credit',name:'Credit'},{id:'surcharge',name:'补差价'}])+input('amount','金额','number','',true,'min="0.01" step="0.01"')+input('reference','凭证号')+input('record_date','记录日期','date')+select('change_id','关联变更（Credit／补差价必选）',state.changes.map(c=>({id:c.id,name:c.original_name+' · '+c.reason})),'',false)+textarea('note','款项说明'),p=>act('finance-entry',{...p,currency:state.baselines.find(b=>b.id===p.baseline_id).currency}));
 if(name==='finance-reverse'){const e=state.finance.flatMap(b=>b.entries).find(e=>e.id===id);return modal('追加财务冲销',`<p class="full">冲销 ${esc(e.reference)}：${amount(e.amount_minor,e.currency)}。原记录继续保留。</p>`+input('reference','冲销凭证号')+input('record_date','记录日期','date')+textarea('note','冲销原因'),p=>act('finance-entry',{...p,baseline_id:e.baseline_id,currency:e.currency,kind:e.kind,reversal_of:id}));}
}
// Shared reminder surface lives outside #content so retained native frames keep it visible.
let reminderRequest=0,reminderData=null,reminderScope='',reminderFilter='all';
const reminderSnapshots=new Map();
let reminderFoldState={user:null,day:null,collapsed:false};
function reminderCollapsed(){
 const user=session?.user?.id,day=reminderData?.today;
 if(reminderFoldState.user!==user||reminderFoldState.day!==day){
  reminderFoldState={user,day,collapsed:false};
  try{const saved=JSON.parse(localStorage.getItem('yifun:reminders:fold:'+user));if(saved?.day===day)reminderFoldState.collapsed=saved.collapsed===true;}catch{}
 }
 return reminderFoldState.collapsed;
}
let workChannel=null;
try{workChannel=new BroadcastChannel('yifun-work-changes');workChannel.onmessage=()=>refreshWorkReminders();}catch{}
function broadcastWorkChange(){try{workChannel?.postMessage({changed:true});}catch{}}
function workReminderRoutes(){
 const centers=session?.centers||[],native=session?.modules||[];
 return [
  ...(centers.includes('design')?[['center-design-records','design','设计任务与交接']]:[]),
  ...(centers.includes('engineering')?[['technical','engineering','工程下单'],['installation','engineering','安装任务与验收'],['issues','engineering','现场问题']]:[]),
  ...(native.includes('quote')?[['quote','quote','报价工作台'],['quote-entry','quote','选择报价业务']]:[]),
  ...(native.includes('procurement')?[['procurement','procurement','采购工作台']]:[]),
  ...(native.includes('aftersales')?[['aftersales','aftersales','售后工作台']]:[]),
  ...(!can('supplier','finance')?[['releases','tasks','特殊放行']]:[])
 ];
}
function workReminderSection(page){
 const route=workReminderRoutes().find(r=>r[0]===page);if(!route)return;
 const center=workplaceCenters().find(c=>c.id===route[1]);
 return center?{...center,pages:[...center.pages,[page,route[2]]]}:undefined;
}
function reminderContext(){
 const section=sectionForView(view);
 return {center:section?.id==='tasks'?null:section?.id||null,project:view==='dashboard'?(dashboardProject||null):(project||null)};
}
async function refreshWorkReminders(){
 const el=$('#work-reminders');if(!el||!session?.authenticated)return;
 const request=++reminderRequest,user=session.user.id,context=reminderContext();
 const key=JSON.stringify([user,context.center,context.project]);
 if(key!==reminderScope){
  reminderScope=key;reminderFilter='all';reminderData=null;
  const cached=reminderSnapshots.get(key),today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
  if(cached&&cached.data.today===today&&Date.now()-cached.at<8*3600000){reminderData=structuredClone(cached.data);drawWorkReminders();}
  else el.innerHTML='<div class="work-reminders-loading" role="status">正在读取今日工作提醒…</div>';
 }
 const query=new URLSearchParams();if(context.center)query.set('center',context.center);if(context.project)query.set('project',context.project);
 try{
  // Always read fresh data; personal reminders must never use the page cache.
  const response=await fetch('/api/work-reminders?'+query,{headers:{Accept:'application/json'},cache:'no-store'});
  if(request!==reminderRequest||!el.isConnected||session?.user?.id!==user)return;
  if(response.status===401){reminderData=null;el.innerHTML='<div class="work-reminders-loading">登录已过期，请重新登录后查看待办。</div>';return;}
  const data=await response.json();if(request!==reminderRequest||!el.isConnected||session?.user?.id!==user)return;if(!response.ok)throw Error(data.error||'暂时无法读取');
  reminderSnapshots.delete(key);reminderSnapshots.set(key,{at:Date.now(),data:structuredClone(data)});while(reminderSnapshots.size>80)reminderSnapshots.delete(reminderSnapshots.keys().next().value);
  reminderData=data;drawWorkReminders();
 }catch(error){
  if(request!==reminderRequest||!el.isConnected)return;
  // Never present cached counts as a successful empty result.
  reminderData=null;el.innerHTML=`<div class="work-reminders-loading">今日工作提醒暂时无法更新：${esc(error.message)} ${button('work-reminder-refresh','重试','','secondary')}</div>`;
 }
}
function drawWorkReminders(){
 const el=$('#work-reminders'),data=reminderData;if(!el||!data)return;
 const collapsed=reminderCollapsed();
 const context=reminderContext(),n=data.counts;
 const label=context.center?CENTER_NAMES[context.center]||'本页面':'全部中心';
 const due=r=>r.urgency==='overdue'?`已逾期 ${Math.abs(r.days)} 天`:r.urgency==='today'?'今天到期':r.due_date||'待处理';
 const row=r=>`<li><div><strong>${esc(r.title)}</strong><small>${esc([r.project_name,OPS_STATUS[r.status]||r.status,r.mine?'分配给你':r.owner+'负责'].filter(Boolean).join(' · '))}</small><span class="work-reminder-deadline ${r.urgency==='overdue'?'is-overdue':''}">${esc(due(r))}${r.blocked?' · 有阻碍':''}</span></div>${button('work-reminder-open','查看处理',r.id,'secondary')}</li>`;
 const mine=data.items.filter(r=>reminderFilter==='all'||r.urgency===reminderFilter);
 const list=(rows,emptyText)=>rows.length?`<ul class="work-reminder-list">${rows.slice(0,3).map(row).join('')}</ul>${rows.length>3?`<details class="work-reminder-more"><summary>展开其余 ${rows.length-3} 件</summary><ul class="work-reminder-list">${rows.slice(3).map(row).join('')}</ul></details>`:''}`:`<p class="work-reminder-empty">${emptyText}</p>`;
 el.innerHTML=`<div class="work-reminders-head"><div><h2>今日工作提醒 <span>${esc(label)}${context.project?' · 当前项目':''}</span></h2><p>你有 <strong>${n.total}</strong> 件待办 · <span class="${n.overdue?'is-overdue':''}">${n.overdue} 件逾期</span> · ${n.today} 件今天到期${data.manager?' · '+n.attention+' 件重点关注':''}</p></div><div class="work-reminders-actions">${button('work-reminder-all','我的全部待办','','secondary')}${button('work-reminder-refresh','刷新','','quiet')}</div></div><div class="work-reminders-columns"><section><div class="work-reminders-label"><h3>我的待办</h3><div class="work-reminders-filters" aria-label="待办优先级">${[['all','全部'],['overdue','逾期'],['today','今日']].map(([id,label])=>`<button type="button" data-action="work-reminder-filter" data-id="${id}" aria-pressed="${reminderFilter===id}">${label}</button>`).join('')}</div></div>${list(mine,'当前范围没有'+(reminderFilter==='overdue'?'逾期':reminderFilter==='today'?'今日到期':'分配给你的')+'事项')}</section><section><div class="work-reminders-label"><h3>${data.manager?'集团重点提醒':'本中心协同提醒'}</h3><span>${data.attention.length} 件</span></div>${list(data.attention,data.manager?'当前范围暂无已记录的重点异常':context.center?'当前中心暂无需协同的异常事项':'进入各业务中心查看协同事项')}</section></div><p class="work-reminders-foot">${esc(data.today)} · 按账号与项目权限汇总 · 处理结果自动同步${can('supplier')?'':' · 姓名记录待核对账号归属'}</p>`;
 const details=document.createElement('div');details.id='work-reminders-body';details.hidden=collapsed;
 details.append(el.querySelector('.work-reminders-columns'),el.querySelector('.work-reminders-foot'));el.append(details);
 const toggle=document.createElement('button');toggle.type='button';toggle.className='secondary';toggle.dataset.action='work-reminder-toggle';toggle.textContent=collapsed?'展开':'收起';toggle.setAttribute('aria-expanded',String(!collapsed));toggle.setAttribute('aria-controls',details.id);
 el.querySelector('.work-reminders-actions').prepend(toggle);
}
async function reminderAction(name,id){
 if(!name.startsWith('work-reminder-'))return false;
 if(name==='work-reminder-toggle'){
  if(!reminderData)return true;
  const collapsed=!reminderCollapsed();reminderFoldState.collapsed=collapsed;
  try{localStorage.setItem('yifun:reminders:fold:'+session.user.id,JSON.stringify({day:reminderData.today,collapsed}));}catch{}
  drawWorkReminders();$('#work-reminders [data-action=work-reminder-toggle]')?.focus();return true;
 }
 if(name==='work-reminder-refresh'){await refreshWorkReminders();return true;}
 if(name==='work-reminder-filter'){reminderFilter=id;drawWorkReminders();return true;}
 if(name==='work-reminder-all'){
  if(can('supplier')){view='procurement';await render();return true;}
  view='tasks';moduleLink='';routeRecord='';await chooseProject('');return true;
 }
 if(name==='work-reminder-open'){
  const row=[...(reminderData?.items||[]),...(reminderData?.attention||[])].find(r=>r.id===id);
  if(!row){await refreshWorkReminders();notify('事项已更新，请重新选择');return true;}
  const allowed=new Set(['tasks',...workReminderRoutes().map(r=>r[0]),...workplaceCenters().flatMap(c=>c.pages.map(p=>p[0]))]);
  // Native task/install/issue views are valid record drill-down destinations.
  if(!allowed.has(row.page)){notify('请联系对应中心负责人处理');return true;}
  view=row.page;moduleLink=row.module_link||'';routeRecord=row.record_id;if(row.source==='service')aftercareSharedTaskId=routeRecord;
  // Clear a previous project's context for global leads/stock orders as well.
  if(!can('supplier'))await chooseProject(row.project_id||'');else await render();
  if(row.source==='release'&&can('ceo')&&state.releases.some(r=>r.id===row.record_id&&r.status==='pending'))await action('decide-release',row.record_id);
  else if(row.source==='design'&&centerRecords?.items.some(r=>r.id===row.record_id))designForm(centerRecords.items.find(r=>r.id===row.record_id));
  else if(['task','leads','opportunities'].includes(row.source)&&opsData?.items.some(r=>r.id===row.record_id))await operationsAction('ops-detail',row.record_id);
  return true;
 }
 return true;
}
// Parent writes refresh immediately; native modules and other users are rechecked every 30s.
setInterval(()=>{if(document.visibilityState==='visible'&&!$('#dialog')?.open)refreshWorkReminders();},30000);
window.addEventListener('focus',()=>refreshWorkReminders());
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshWorkReminders();});
window.addEventListener('storage',event=>{if(event.key==='yifun:reminders:fold:'+session?.user?.id){reminderFoldState.day=null;drawWorkReminders();}});

start().catch(err=>{$('#app').innerHTML=empty('暂时无法连接工作平台',location.protocol==='https:'?'请稍后刷新页面，或检查站点登录状态。':'请确认本地启动窗口仍在运行，再刷新页面。');notify(err.message);});

window.addEventListener('message',async event=>{if(event.source!==document.querySelector('#content iframe')?.contentWindow||!Object.values(session?.module_urls||{}).map(url=>new URL(url).origin).includes(event.origin)||!session?.authenticated)return;try{if(event.data?.type==='workplace-logout'){await action('logout','');return;}if(event.data?.type==='workplace-navigate'&&['employees','account'].includes(event.data.view)){if(event.data.view==='employees'&&!can('admin')){notify('员工账号由管理员在总入口维护');return;}view=event.data.view;await render();}}catch(err){notify(err.message);}});


let accountPolicy=null;
const columnAliases={'center-aftersales':'center-aftersales-workflow','aftersales':'center-aftersales-workflow','center-design-records':'center-design','center-marketing-leads':'leads','quote-entry':'quote','connections-sales':'connections-sales'};
function columnAccess(page,write=false){if(can('admin'))return true;const key=columnAliases[page]||page,value=session?.column_levels?.[key];return value==null?true:value>=(write?2:1);}
function applyColumnReadOnly(){
 document.querySelectorAll('#content [data-view],#center-sections [data-view]').forEach(b=>{if(!columnAccess(b.dataset.view))b.hidden=true;});
 if(columnAccess(view)&&!columnAccess(view,true)){
  const el=$('#content');if(!el.querySelector('.column-readonly'))el.insertAdjacentHTML('afterbegin','<p class="column-readonly" role="status">当前栏目为只读权限，可查看资料，不能保存修改。</p>');
  const writeActions=new Set(['ops-new','ops-edit','ops-save','center-spend','center-design-new','center-design-edit','center-target','center-asexpense-new','center-engineering-progress','engineering-progress','employee','stock-reserve','stock-issue','deliver','finance-entry','change-create','change-confirm','change-apply']);
  el.querySelectorAll('[data-action]').forEach(b=>{if(writeActions.has(b.dataset.action)){b.disabled=true;b.title='当前栏目仅可查看';}});
 }
}
async function renderAccountAccess(el,generation){
 const auth=view==='account-permissions';
 const [r,extra]=await Promise.all([api('/api/employees'),api(auth?'/api/column-permissions':'/api/recovery-requests')]);if(generation!==renderGeneration)return;
 state.employees=r.items;if(auth)accountPolicy=extra;
 const tabs=`<nav class="account-tabs" aria-label="账号与权限栏目"><button data-view="employees" aria-current="${auth?'false':'page'}">人员账号</button><button data-view="account-permissions" aria-current="${auth?'page':'false'}">角色与授权</button></nav>`;
 el.innerHTML=head('账号与权限',auth?'按角色设置栏目默认权限，再按员工分工单独调整。':'维护员工账号、登录信息与账号状态。',auth?'':button('employee','添加员工','','secondary')+button('recovery-link','生成账号重置链接','','secondary'))+tabs;
 if(!auth){
  el.insertAdjacentHTML('beforeend',panel('人员账号 · '+r.items.length+' 人',table(['员工','工号','岗位','绑定邮箱','状态','操作'],r.items.map(u=>`<tr><td>${esc(u.name)}</td><td>${esc(u.username||'待设置')}</td><td>${esc(roles[u.role])}</td><td>${esc(u.email)}</td><td>${tag(u.status)}</td><td>${button('employee-username','设置工号',u.id,'quiet')}${u.id!==session.user.id?button('employee-password','重置密码',u.id,'quiet'):button('password','修改本人密码','','quiet')}${u.status==='active'?button('recovery-link','重置链接',u.email):''}${u.id!==session.user.id?button('employee-status',u.status==='active'?'停用':'恢复',u.id):'当前账号'}</td></tr>`)))+panel('密码找回申请',table(['邮箱','申请时间','操作'],extra.items.map(item=>`<tr><td>${esc(item.email)}</td><td>${stamp(item.requested_at*1000)}</td><td>${button('recovery-link','生成重置链接',item.email)}</td></tr>`))));return;
 }
 el.insertAdjacentHTML('beforeend',`<p class="column-readonly">授权顺序：角色默认 → 个人调整。每个栏目可设置“无权限、只看、可操作”。未调整时沿用原权限；岗位、项目范围和系统只读规则继续生效。保存后相关员工需要重新登录。</p>`+panel('角色默认授权',table(['角色','独立设置的栏目','操作'],Object.entries(extra.role_names).map(([id,name])=>`<tr><td>${esc(name)}</td><td>${Object.keys(extra.roles[id]||{}).length}</td><td>${button('account-role-permissions','配置栏目权限',id)}</td></tr>`)))+panel('员工单独授权',table(['员工','岗位','中心职责','操作'],r.items.map(u=>`<tr><td>${esc(u.name)}</td><td>${esc(roles[u.role])}</td><td>${esc((u.centers||[]).map(k=>CENTER_NAMES[k]).join('、')||'按岗位分配')}</td><td>${u.role==='admin'?'管理员保留完整管理权限':button('account-user-permissions','个人栏目权限',u.id)}${u.role!=='supplier'?button('center-members','分配中心职责',u.id):''}</td></tr>`))));
}
async function accountAccessAction(name,id){
 if(!['account-role-permissions','account-user-permissions'].includes(name))return false;
 const kind=name==='account-role-permissions'?'roles':'employees';const snapshot=await api('/api/column-permissions');accountPolicy=snapshot;
 const employee=state.employees.find(e=>e.id===id),title=kind==='roles'?snapshot.role_names[id]:employee.name;
 const existing={...(snapshot[kind]?.[id]||{})};const groups=snapshot.groups;let selected=groups[0].id;
 const note='这里只能收紧或恢复原有权限，不会扩大原岗位与项目范围。工作台栏目包含其内部流程；具体金额是否展示仍按现有页面范围。';
 modal(title+' · 栏目授权',`<p class="full">${esc(note)}</p>`+select('permission-center','选择中心',groups,selected)+`<div class="full" id="column-permission-fields"></div>`,async()=>{
  capture();await api('/api/column-permissions',{kind,subject:id,version:snapshot.version,grants:existing});notify('授权已保存，相关员工重新登录后生效');
 });
 const fields=$('#column-permission-fields'),selector=$('#dialog-fields select[name="permission-center"]');
 function capture(){fields.querySelectorAll('[data-permission-key]').forEach(el=>{if(el.value==='inherit')delete existing[el.dataset.permissionKey];else existing[el.dataset.permissionKey]=Number(el.value);});}
 function draw(){const group=groups.find(g=>g.id===selected);fields.innerHTML=group.pages.filter(p=>(columnAliases[p.id]||p.id)===p.id).map(page=>{
  const roleDefault=kind==='employees'?snapshot.roles[employee.role]?.[page.id]:null;
  const inherited=roleDefault==null?'原有岗位权限':['无权限','只看','可操作'][roleDefault];
  return `<label class="permission-column"><span>${esc(page.name)}</span><select data-permission-key="${esc(page.id)}">${[['inherit','沿用'+(kind==='employees'?'角色默认（'+inherited+'）':'原有岗位权限')],['0','无权限'],['1','只看'],['2','可操作']].map(([value,label])=>`<option value="${value}"${String(existing[page.id]??'inherit')===value?' selected':''}>${esc(label)}</option>`).join('')}</select></label>`;
 }).join('');}
 selector.addEventListener('change',()=>{capture();selected=selector.value;draw();});draw();return true;
}
