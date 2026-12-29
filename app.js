const $=(q,root=document)=>root.querySelector(q), $$=(q,root=document)=>[...root.querySelectorAll(q)];
const landingQuery = new URLSearchParams(location.search);
// Snapshot before OAuth and verification handlers clear URL fragments.
// Only parameter names affect eligibility. Values never enter the counter.
const publicEntryKeys = new Set([
  'utm_source','utm_medium','utm_campaign','utm_term','utm_content','utm_id',
  'utm_source_platform','utm_creative_format','utm_marketing_tactic',
  'gclid','gbraid','wbraid','fbclid','msclkid','ttclid','igshid','igsh','ref','source','lang'
]);
const publicLandingEntry = !location.hash &&
  [...landingQuery.keys()].every(key=>publicEntryKeys.has(key.toLowerCase()));
const signupRequested = landingQuery.get('signup') === '1';
let adenCafeRequested = signupRequested && landingQuery.get('template') === 'aden-cafe-demo';
const signupLanguage = signupRequested && ['ar', 'en'].includes(landingQuery.get('lang'))
  ? landingQuery.get('lang') : null;
let lang=signupLanguage||localStorage.getItem('og-lang')||'ar', dark=localStorage.getItem('og-theme')==='dark';
const copy={
 ar:{how:'كيف يعمل',workspace:'مساحة العمل',connect:'اربط GitHub',heroTitle:'من فرع GitHub إلى تغيير جاهز للمراجعة.',heroBody:'افتح مشروعك في مساحة Pi مؤقتة، اطلب التغيير من Agent، راجع كل ملف، ثم أعده إلى GitHub.',seeDemo:'شاهد مساحة العمل',sourceTruth:'GitHub يبقى مصدر الحقيقة',ownAi:'استخدم مزود AI الخاص بك',miniTask:'سأحسّن تجربة مساحة العمل على الهاتف.',fromYemen:'من اليمن',forDev:'للمطورين في كل مكان',pipe1:'اربط حسابك',repo:'المستودع',tempSpace:'مساحة مؤقتة',askChange:'اطلب التغيير',review:'المراجعة',backGithub:'إلى GitHub',onePlace:'مكان واحد من الطلب إلى الـPush.',onePlaceBody:'المحادثة في المنتصف، سياق المشروع دائمًا واضح، والمراجعة بجانبك عندما تحتاجها.',shotQuestion:'حسّن تجربة الهاتف بدون تغيير سطح المكتب',prompt:'اطلب تغييرًا جديدًا…',temporary:'مساحات مؤقتة',temporaryBody:'اعمل على نسخة معزولة، بينما يبقى الكود الدائم في GitHub.',yourModel:'ذكاؤك الاصطناعي',yourModelBody:'اربط المزود الذي تختاره عبر Pi.',reviewFirst:'راجع قبل الإرسال',reviewFirstBody:'شاهد الملفات والفرق والسجلات قبل Commit وPush.',ready:'مشروعك التالي جاهز لـPi.',previewOnly:'هذه معاينة تفاعلية؛ لا يوجد اتصال فعلي بعد.',startFlow:'ابدأ المسار',setup:'إعداد مساحة جديدة',fewSteps:'من GitHub إلى Pi في خطوات قليلة.',setupBody:'نحفظ اختيار المشروع فقط. ملفات العمل تبقى مؤقتة وGitHub هو المصدر الدائم.',account:'الحساب',project:'المشروع',back:'رجوع',connectTitle:'اربط GitHub للبدء',connectBody:'سنطلب الوصول للمستودعات التي تختارها فقط. هذه الخطوة تجريبية الآن.',continueGithub:'المتابعة باستخدام GitHub',noRealData:'معاينة فقط — لا تُدخل أي بيانات حقيقية.',chooseProject:'اختر المشروع والفرع',chooseBody:'هذا يحدد سياق مساحة العمل المؤقتة.',continue:'متابعة',readyTitle:'كل شيء جاهز.',mockConnected:'متصل تجريبيًا',readyState:'جاهز',openSpace:'افتح مساحة العمل',newSession:'جلسة جديدة',sessions:'الجلسات',home:'الرئيسية',settings:'الإعدادات',tempWorkspace:'مساحة مؤقتة',today:'اليوم',agentHello:'ما الذي تريد تغييره في مشروعك؟',agentHelp:'أصف المهمة وسأعرض خطوات التنفيذ، الملفات المعدّلة، ونتائج الفحص هنا.',suggest1:'حسّن تجربة الهاتف',suggest2:'راجع بنية المشروع',suggest3:'أصلح مشكلة في الواجهة',workspaceReady:'مساحة العمل جاهزة',readyHint:'تم تجهيز المشروع والفرع للمعاينة.',changes:'التغييرات',viewChanges:'عرض التغييرات',simulation:'محاكاة واجهة فقط — لن يتم إرسال أي تغيير.'},
 en:{how:'How it works',workspace:'Workspace',connect:'Connect GitHub',heroTitle:'Connect GitHub. Open your project in Pi. Code with your AI.',heroBody:'Open your project in a temporary Pi workspace, ask the Agent for a change, review every file, then return it to GitHub.',seeDemo:'View workspace',sourceTruth:'GitHub stays the source of truth',ownAi:'Bring your own AI provider',miniTask:'I’ll improve the mobile workspace experience.',fromYemen:'From Yemen',forDev:'For developers everywhere',pipe1:'Connect account',repo:'Repository',tempSpace:'Temporary space',askChange:'Ask for a change',review:'Review',backGithub:'Back to GitHub',onePlace:'One place from prompt to push.',onePlaceBody:'The conversation stays central, project context is always clear, and review is ready when you need it.',shotQuestion:'Improve mobile without changing desktop',prompt:'Ask for a new change…',temporary:'Temporary workspaces',temporaryBody:'Work in an isolated checkout while permanent code stays on GitHub.',yourModel:'Your AI',yourModelBody:'Connect the provider you choose through Pi.',reviewFirst:'Review before push',reviewFirstBody:'See files, diffs, and logs before commit and push.',ready:'Your next project is ready for Pi.',previewOnly:'Interactive preview only; no services are connected yet.',startFlow:'Start the flow',setup:'NEW WORKSPACE SETUP',fewSteps:'From GitHub to Pi in a few steps.',setupBody:'We retain only project choices. Workspace files are temporary and GitHub stays permanent.',account:'Account',project:'Project',back:'Back',connectTitle:'Connect GitHub to begin',connectBody:'We will request access only to repositories you select. This step is simulated now.',continueGithub:'Continue with GitHub',noRealData:'Preview only — do not enter real information.',chooseProject:'Choose project and branch',chooseBody:'This defines the temporary workspace context.',continue:'Continue',readyTitle:'Everything is ready.',mockConnected:'Preview connected',readyState:'Ready',openSpace:'Open workspace',newSession:'New session',sessions:'Sessions',home:'Home',settings:'Settings',tempWorkspace:'Temporary workspace',today:'Today',agentHello:'What would you like to change?',agentHelp:'Describe the task and I’ll show execution steps, changed files, and check results here.',suggest1:'Improve the mobile experience',suggest2:'Review project structure',suggest3:'Fix a UI issue',workspaceReady:'Workspace ready',readyHint:'The project and branch are prepared for preview.',changes:'Changes',viewChanges:'View changes',simulation:'UI simulation only — no changes will be sent.'}
};
copy.ar.projectPreviewGuide='دليل معاينة المشروع';
copy.en.projectPreviewGuide='Project preview guide';
Object.assign(copy.ar, {
  publicProjectDemo: 'شاهد مشروعًا يعمل',
  startTrial: 'ابدأ التجربة المجانية',
  tryAsGuest: 'جرّب كضيف',
});
Object.assign(copy.en, {
  publicProjectDemo: 'See a working project',
  startTrial: 'Start free trial',
  tryAsGuest: 'Try as guest',
});

function applyPrefs(){
  document.documentElement.lang=lang;
  document.documentElement.dir=lang==='ar'?'rtl':'ltr';
  document.documentElement.classList.toggle('dark',dark);
  $$('[data-i18n]').forEach(el=>{if(copy[lang][el.dataset.i18n])el.textContent=copy[lang][el.dataset.i18n]});
  $$('[data-i18n-placeholder]').forEach(el=>el.placeholder=copy[lang][el.dataset.i18nPlaceholder]||'');
  $$('#langBtn,.lang-mirror').forEach(el=>el.textContent=lang==='ar'?'EN':'AR');
  const previewGuide = $('#projectPreviewGuide');
  if (previewGuide) previewGuide.href = lang === 'ar' ? '/ar/project-preview' : '/en/project-preview';
  const projectDemo = $('#publicProjectDemo');
  if (projectDemo) projectDemo.href = lang === 'ar' ? '/ar/demo' : '/en/demo';
  localStorage.setItem('og-lang',lang);
  localStorage.setItem('og-theme',dark?'dark':'light');
}

let currentUser=null, activeWorkspace=null, activeSession=null, activeProject=null, eventStream=null, permissionTimer=null;
let navigationRevision=0,workspaceSelectionRevision=0,permissionPending=null,permissionProgressPending=false,permissionFailureNotice=null,sessionSelectionRevision=0,messageRenderRevision=0;
const eventCursors=new Map();
let authenticationRevision=0;
const authenticatedRequests=new Set();
function authenticatedHome(user=currentUser){return ['admin','owner'].includes(user?.role)?'adminPage':'workspaceHomePage'}
const interfaceReady=document.readyState==='loading'?new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true})):Promise.resolve();
let managementLoad=null;
window.loadManagement=function(){
 if(!managementLoad)managementLoad=interfaceReady.then(()=>new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src=document.getElementById('managementAsset').dataset.src;
  script.onload=resolve;script.onerror=()=>{script.remove();managementLoad=null;reject(new Error('Settings could not load. Retry to continue.'));};document.head.append(script);
 }));return managementLoad;
};
window.renderManagement=async(...args)=>{await window.loadManagement();return window.renderManagement(...args);};
window.openManagement=async(...args)=>{await window.loadManagement();return window.openManagement(...args);};
if(new URLSearchParams(location.hash.slice(1)).has('reset-password')){
 window.passwordRecoveryActive=true;window.loadManagement().catch(error=>{document.documentElement.classList.remove('bootstrapping');toast(error.message);});
}
const protectedPages=new Set(['clientPage','accountPage','onboarding','workspacePage','billingPage','adminPage']);
function invalidateProviderMutation(path,method='GET'){
  if(((method||'GET').toUpperCase()==='POST'&&/^\/api\/(?:projects|workspaces)$/.test(path))||
     ((method||'GET').toUpperCase()==='DELETE'&&/^\/api\/projects\/[^/?]+$/.test(path))){
    // A new or removed workspace needs a new one-time Pi account grant.
    window.nativeDirectTest?.forget({keepSession:true});
  }
  if(/^\/api\/opencode\/connections(?:\/[^/?]+)?$/.test(path)&&
      ['POST','PUT','DELETE'].includes((method||'GET').toUpperCase())){
    window.nativeDirectTest?.forget({keepSession:true});
    try{localStorage.setItem('og-gateway-provider-revision:'+currentUser?.id,String(Date.now()));}catch{}
    window.dispatchEvent(new CustomEvent('account-provider-changed',{detail:{owner:currentUser?.id}}));
  }
 if(/^\/api\/github\/(?:connect|confirm|disconnect)$/.test(path)&&method.toUpperCase()==='POST'){
  try{localStorage.setItem('og-github-revision:'+currentUser?.id,String(Date.now()));}catch{}
  window.dispatchEvent(new CustomEvent('gateway-github-changed',{detail:{owner:currentUser?.id}}));
 }
}

window.addEventListener('storage',event=>{
 if(!currentUser)return;
 if(event.key==='og-gateway-provider-revision:'+currentUser.id){
   window.nativeDirectTest?.forget({keepSession:true});
   window.dispatchEvent(new CustomEvent('account-provider-changed',{detail:{owner:currentUser.id}}));
 }
});

/* TEST Native provider adapter: Native is the only model/credential registry.
   No Python provider routes, database credentials, or second disk catalog. */
window.nativeDirectTest=(()=>{
  const testHost=()=>location.hostname==='test.opencode-gateway.codes';
  const nativeMode=()=>testHost()||Boolean(window.nativeSession?.active());
  const active=()=>nativeMode()&&Boolean(currentUser);
  const base='/native-direct/api/';
  const defaultDirectory=()=>'/home/tahir/pi-test'; // Pi Central account catalog scope; workspace RPC calls pass their owned directory explicitly.
  let catalogSnapshot=null,catalogPending=null,agentsSnapshot=null,agentsPending=null,configuredSnapshot=null,configuredPending=null,scopeOwner='';
  let presentationRevision=0;
  // Invalidate presentation snapshots only. Native owns authentication state;
  // Gateway must not invent a saved, verified or deleted provider registry.
  const url=(path,directory=defaultDirectory())=>{
    const resource=new URL(base+path.replace(/^\/+/,''),location.origin);
    resource.searchParams.set('directory',directory);
    return resource.pathname+resource.search;
  };
  const rootFromFile=file=>{
    if(typeof file!=='string'||!file.startsWith('file:'))return null;
    try{return decodeURIComponent(new URL(file).pathname).replace(/\/+$/,'');}catch{return null;}
  };
  let piGrantOwner="",piGrantExpires=0,piGrantPending=null,piGrantRenewal=null;
  async function ensureSession({force=false}={}){
    const owner=String(currentUser?.id||"");
    if(!owner)throw Error("Sign in to open the Pi session");
    if(!force&&owner===piGrantOwner&&Date.now()<piGrantExpires)return;
    if(piGrantPending)return piGrantPending;
    const task=(async()=>{
      const response=await fetch("/api/opencode/pi-bootstrap",{
        method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{"Content-Type":"application/json"},body:"{}"
      });
      if(!response.ok)throw Error("Pi session handoff HTTP "+response.status);
      const data=await response.json();
      if(typeof data.ticket!=="string")throw Error("Pi session ticket unavailable");
      const linked=await fetch(url("bootstrap"),{
        method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ticket:data.ticket})
      });
      if(!linked.ok)throw Error("Pi session activation HTTP "+linked.status);
      if(owner!==String(currentUser?.id||""))throw Error("Account changed during Pi handoff");
      const expires=Number(data.expires_at);
      if(!Number.isSafeInteger(expires)||expires<=Date.now())throw Error("Pi session grant expired");
      piGrantOwner=owner;piGrantExpires=Math.min(Date.now()+11*60_000,expires-10000);
      clearTimeout(piGrantRenewal);
      // Renew the same authority without recreating a worker or interrupting
      // SSE. This does not extend Gateway's existing user-idle timeout.
      piGrantRenewal=setTimeout(()=>{
        if(owner===String(currentUser?.id||""))ensureSession({force:true}).catch(()=>{});
      },10*60_000);
    })();
    piGrantPending=task;
    try{return await task;}finally{if(piGrantPending===task)piGrantPending=null;}
  }
  const direct=async(path,{method='GET',value,signal,directory=defaultDirectory()}={})=>{
    await ensureSession();
    // Timebox each Native control request. The larger verification deadline
    // cannot stop a single fetch stuck at Nginx/upstream otherwise.
    // Native /provider can return 7+ MB from the server's already-persisted
    // model catalog. Allow transfer time over slower connections without
    // changing Pi's cache, requesting an external refresh, or adding
    // a Gateway registry. Other GET endpoints retain their original budget.
    const inlineUpload=method==='POST'&&path.endsWith('/prompt_async')&&
      Array.isArray(value?.parts)&&value.parts.some(p=>p?.type==='file'&&
        typeof p.url==='string'&&p.url.startsWith('data:'));
    const timeout=inlineUpload?300000:method==='GET'&&path.startsWith('provider')?90000:method==='GET'?18000:30000;
    const deadline=AbortSignal.timeout(timeout);
    const effectiveSignal=signal?AbortSignal.any([signal,deadline]):deadline;
    const options={method,cache:'no-store',credentials:'same-origin',signal:effectiveSignal};
    if(value!==undefined){options.headers={'Content-Type':'application/json'};options.body=JSON.stringify(value);}
    let response;
    try{response=await fetch(url(path,directory),options);}
    catch(error){
      if(deadline.aborted){
        const e=new Error('Pi did not respond within '+Math.round(timeout/1000)+' seconds ('+path+')');
        e.status=504;throw e;
      }
      throw error;
    }
    if(!response.ok){
      // Surface the actual Pi transport error instead of a generic 503 toast.
      // The bridge sends short, sanitized diagnostic descriptions, never keys.
      let detail='',receipt='';
      try{
        const failure=await response.json();
        if(typeof failure?.error==='string')detail=failure.error.slice(0,240);
        if(failure?.receipt==='not_submitted')receipt='not_submitted';
      }catch{}
      // HTTP 413 is a reverse-proxy request-size rejection, not a missing PDF tool.
      const readable=response.status===413?
        (lang==='ar'?
          'رفض خادم Pi حجم الطلب (HTTP 413) قبل وصول الملف إلى النموذج. يلزم تصحيح حد الرفع في Nginx الخاص بـPi ثم إعادة الإرسال.':
          'Pi request exceeded the server upload limit (HTTP 413); the model did not receive the file. Correct the Pi Nginx upload limit and resend.'):
        response.status===409?
          (detail||(lang==='ar'?
            'Pi ما زال ينفّذ مهمة سابقة. استخدم «إيقاف» ثم اختر النموذج الجديد بعد التأكد من انتهاء الطابور.':
            'Pi is still running a previous task. Use Stop and wait for the queue before changing models.')):
        response.status===422&&detail?
          (lang==='ar'?'رفض Pi المرفق أو الطلب: ':'Pi rejected the attachment or request: ')+detail:
          'Pi HTTP '+response.status+' ('+path+')'+(detail?': '+detail:'');
      const e=new Error(readable);
      e.status=response.status;
      // Only the Pi bridge can assert non-delivery after rejecting a
      // credential/model preflight. Network timeouts remain uncertain.
      if(receipt)e.receipt=receipt;
      throw e;
    }
    if(response.status===204)return null;
    const body=await response.text();
    if(!body)return null;
    try{return JSON.parse(body);}catch{throw Error('Invalid Pi JSON ('+path+')');}
  };
  function ownerScope(){
    const user=String(currentUser?.id||'');
    if(scopeOwner!==user){
      scopeOwner=user;
      presentationRevision++;
      // Retire the old browser-only deletion hint, never consult it as truth.
      try{localStorage.removeItem('og-native-revoked-provider-ids:'+user);}catch{}
      catalogSnapshot=agentsSnapshot=workspaceSnapshot=configuredSnapshot=null;
      catalogPending=agentsPending=workspacePending=configuredPending=null;
    }
    return user;
  }
  function forget({fresh=false,keepSession=false}={}){
    clearTimeout(piGrantRenewal);
    piGrantExpires=0;
    presentationRevision++;
    catalogSnapshot=agentsSnapshot=workspaceSnapshot=configuredSnapshot=null;
    catalogPending=agentsPending=workspacePending=configuredPending=null;
    // Clear UI snapshots even when preserving the active Pi conversation.
    // Otherwise newly connected providers exist in PostgreSQL but remain
    // absent from Workspace until a full sign-out/reload.
    window.nativeSession?.invalidate();
    if(!keepSession)window.workspaceRuntime?.clear();
  }
  async function catalog({force=false}={}){
    const user=ownerScope(),revision=presentationRevision;
    // Gateway PostgreSQL is the account-owned source of provider/model views.
    // Return full models only for verified customer connections, not for 200+ providers.
    if(!force&&catalogSnapshot)return catalogSnapshot;
    if(catalogPending)return catalogPending;
    const promise=(async()=>{
      const response=await fetch('/api/opencode/catalog/providers?include_connected_models=true&connected_only=true',
        {credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(20000)});
      if(!response.ok)throw Error('Gateway model catalog HTTP '+response.status);
      return response.json();
    })().then(data=>{
      if(!Array.isArray(data?.all)||!Array.isArray(data?.connected))throw Error('Invalid Gateway provider catalog');
      if(ownerScope()!==user)throw Error('Account changed during Native provider discovery');
      if(revision!==presentationRevision)throw Error('Native provider state changed; retry discovery');
      catalogSnapshot=data;workspaceSnapshot=null;
      window.dispatchEvent(new CustomEvent('native-provider-inventory-updated',{detail:{owner:user}}));
      return data;
    });
    catalogPending=promise;
    try{return await promise;}finally{if(catalogPending===promise)catalogPending=null;}
  }
  function nativeConnections(data){
    // Runtime availability only, NOT credential validity or account ownership.
    return data.connected.filter(id=>data.all.some(p=>p?.id===id));
  }
  async function agents({force=false}={}){
    const user=ownerScope();
    if(!force&&agentsSnapshot)return agentsSnapshot;
    if(agentsPending)return agentsPending;
    const promise=direct('agent').then(rows=>{
      if(!Array.isArray(rows))throw Error('Invalid Pi agent response');
      if(ownerScope()!==user)throw Error('Account changed during Native agent discovery');
      // Public presentation metadata only: never cache agent prompts,
      // secrets, tools or executable configuration in Gateway/browser state.
      const safe=rows.filter(p=>p&&typeof p.name==='string').map(p=>
        ({name:p.name,mode:p.mode,hidden:p.hidden===true,
          source:p.source||'extension',description:p.description||''}));
      agentsSnapshot=safe;
      return safe;
    });
    agentsPending=promise;
    try{return await promise;}finally{if(agentsPending===promise)agentsPending=null;}
  }
  // Gateway owns client provider/model metadata; Pi only owns native agent discovery.
  async function registry({force=false}={}){
    const [data,agentRows]=await Promise.all([catalog({force}),agents({force})]);
    return {data,agents:agentRows};
  }
  async function configuredProviders({force=false}={}){
    const user=ownerScope(),revision=presentationRevision;
    if(!force&&configuredSnapshot)return configuredSnapshot;
    if(configuredPending)return configuredPending;
    const job=(async()=>{
      // Account-scoped verified connections are read from Gateway PostgreSQL.
      const value=await catalog({force});
      if(ownerScope()!==user)throw Error('Account changed during Native provider loading');
      if(revision!==presentationRevision)throw Error('Native provider state changed; retry discovery');
      const all=value.all.filter(p=>p&&typeof p.id==='string');
      const available=new Set(nativeConnections(value));
      const result={
        all,
        connected:all.filter(p=>available.has(p.id)).map(p=>p.id),
        default:value.default&&typeof value.default==='object'?value.default:{},
        free_default_provider:value.free_default_provider||null,
        preferred_customer_model:value.preferred_customer_model||null,
        public_free:[],
        budget_modes:value.budget_modes||{analysis:false,execution:false}
      };
      configuredSnapshot=result;
      return result;
    })();
    configuredPending=job;
    try{return await job;}finally{if(configuredPending===job)configuredPending=null;}
  }
  // Reuse one Pi-native inventory for Connections, Dashboard and Workspace.
  let workspaceSnapshot=null,workspacePending=null;
  async function workspaceRegistry({force=false}={}){
    const user=ownerScope(),revision=presentationRevision;
    if(!force&&workspaceSnapshot)return workspaceSnapshot;
    if(workspacePending)return workspacePending;
    // Provider/model choices must still render if optional Pi command discovery
    // fails (e.g. an agent endpoint 404). Execution authorization is separate.
    // Optional command discovery must not hold up provider/model loading.
    // The explicit agent picker still awaits agents() when it needs the list.
    agents({force}).then(rows=>{
      if(ownerScope()!==user||revision!==presentationRevision)return;
      if(workspaceSnapshot)workspaceSnapshot.agents=rows;
      window.dispatchEvent(new CustomEvent('native-agent-inventory-updated',{detail:{owner:user}}));
    }).catch(()=>{});
    const job=configuredProviders({force})
      .then(data=>{
        if(ownerScope()!==user)throw Error('Account changed during Pi workspace discovery');
        if(revision!==presentationRevision)throw Error('Pi state changed; retry discovery');
        workspaceSnapshot={data,agents:agentsSnapshot||[]};
        return workspaceSnapshot;
      });
    workspacePending=job;
    try{return await job;}finally{if(workspacePending===job)workspacePending=null;}
  }
  // Restore the original provider-error classification for the existing Pi UI.
  // This classifies execution errors; it does not revalidate keys or call Python.
  function nativeFailure(value){
    const kind=String(value?.kind||value?.data?.code||'');
    const messages={
      quota_exhausted:['The provider reports that this model’s quota is exhausted.','أبلغ المزوّد عن نفاد حصة هذا النموذج.'],
      insufficient_balance:[ 'Insufficient provider credit balance. Add credit to the model provider account, then try again.','لا يوجد رصيد كافٍ لدى مزوّد النموذج. يرجى شحن رصيد المزوّد ثم إعادة المحاولة.' ],
      rate_limited:[ 'Provider request limit reached (not necessarily low balance).','وصلت إلى حد طلبات المزوّد، ولا يعني ذلك بالضرورة نفاد الرصيد.' ],
      invalid_key:[ 'The provider rejected the API key.','المزوّد رفض مفتاح API.' ],
      model_unavailable:[ 'The selected model is unavailable.','النموذج المختار غير متاح لدى المزوّد.' ],
      access_denied:[ 'The provider rejected access.','رفض المزوّد صلاحية الوصول.' ],
      image_turn_failed:['The provider returned an error while processing the image request. Image contents could not be verified.','أعاد المزوّد خطأ أثناء معالجة طلب الصورة؛ لم يتم التحقق من محتواها.'],
      network:[ 'Pi could not connect to the provider.','تعذر اتصال Pi بالمزوّد.' ]
    };
    if(messages[kind])return {kind,message:messages[kind][lang==='ar'?1:0]};
    const raw=[value?.name,value?.message,value?.data?.message,value?.data?.statusCode,
      value?.data?.code,value?.status,value?.error?.message]
      .filter(v=>v!==undefined&&v!==null).join(' ').slice(0,3000);
    // Surface the human-readable Native/provider message so the user sees the
    // same reason Pi shows. Only the readable message text is used; raw
    // exception bodies (which may embed keys) are never echoed.
    const safeDetail=[value?.message,value?.error?.message,value?.data?.message]
      .filter(v=>typeof v==='string'&&v.trim()&&!/^(error|failed|retryerror|provider.?error)$/i.test(v.trim()))
      .map(v=>v.trim())[0]||'';
    const detail=safeDetail?safeDetail.slice(0,400):'';
    const withDetail=(m)=>detail&&!m.includes(detail)?m+' '+detail:m;
    if(/(?:401|unauthoriz|invalid.{0,40}(?:api.?key|token|credential)|incorrect.{0,30}key|authentication.?error|api.?key.{0,30}(?:invalid|incorrect|missing))/i.test(raw))
      return {kind:'invalid_key',message:withDetail('رفض المزود مفتاح API (401 أو بيانات اعتماد غير صحيحة).')};
    if(/(?:403|forbidden|access.denied|permission.denied)/i.test(raw))
      return {kind:'access_denied',message:withDetail('رفض المزود صلاحية هذا المفتاح (403).')};
    if(/(?:insufficient.{0,30}(?:balance|credit|fund)|not.enough.{0,20}(?:balance|credit)|balance.{0,30}insufficient|402|billing.hard.limit)/i.test(raw))
      return {kind:'insufficient_balance',message:lang==='ar'?'رصيد المزوّد غير كافٍ.':'Insufficient provider credit balance.'};
    if(/(?:insufficient[ _-]*quota|quota[ _-]*(?:exhausted|exceeded)|free usage exceeded)/i.test(raw))return {kind:'quota_exhausted',message:messages.quota_exhausted[lang==='ar'?1:0]};
    if(/(?:429|quota|rate.limit)/i.test(raw))
      return {kind:'rate_limited',message:lang==='ar'?'المزوّد رفض الطلب بسبب حدود الاستخدام.':'Provider request limit reached.'};
    if(/(?:model.{0,40}(?:not.found|unavailable|not supported)|invalid.model|(?:404).{0,30}model)/i.test(raw))
      return {kind:'model_unavailable',message:withDetail('الموديل المختار غير متاح لدى المزود.')};
    if(/(?:timeout|timed.out|network|connect|econn|enotfound|fetch.failed)/i.test(raw))
      return {kind:'network',message:withDetail('تعذر اتصال Pi بمزود النموذج.')};
    return {kind:'provider_error',message:withDetail('أعاد Pi خطأ من المزود.')};
  }
  const matches=(path)=>{
    // Preserve existing compatibility paths. They are now implemented in
    // authenticated Gateway routes instead of the obsolete Native adapter.
    if(!nativeMode())return false;
    return /^\/api\/opencode\/connections(?:\/|$)/.test(path) ||
      /^\/api\/workspaces\/[^/]+\/providers(?:\/|$|\?)/.test(path);
  };
  async function route(path,options={}){
    if(!active())throw Error('Gateway provider access requires sign-in');
    const response=await fetch(path,{...options,credentials:'same-origin',cache:'no-store',
      headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
    if(response.status===204)return null;
    if(!response.ok){
      const failure=await response.json().catch(()=>({}));
      const detail=typeof failure.detail==='string'?failure.detail:'Gateway provider request failed';
      const e=new Error(detail);e.status=response.status;throw e;
    }
    return response.json();
  }
  return {active,testHost,url,direct,ensureSession,catalog,configuredProviders,agents,registry,workspaceRegistry,forget,matches,route,
    classifyError:nativeFailure,rootFromFile,defaultDirectory};
})();

function uploadWithProgress(path, options, signal) {
 const {body,method,headers,onUploadProgress}=options;
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  const abort=()=>xhr.abort();
  if(signal.aborted){reject(new DOMException('Upload aborted','AbortError'));return;}
  xhr.open(method,path);
  for(const [name,value] of Object.entries(headers||{}))xhr.setRequestHeader(name,value);
  xhr.upload.onprogress=event=>onUploadProgress(event.loaded,event.lengthComputable?event.total:0);
  xhr.upload.onload=()=>onUploadProgress(null,0);
  xhr.onload=()=>resolve(new Response(xhr.status===204?null:xhr.responseText,{
   status:xhr.status,headers:{
    'X-Session-Idle-Expires-At':xhr.getResponseHeader('X-Session-Idle-Expires-At')||''
   }
  }));
  xhr.onerror=()=>reject(new Error(tr('Connection interrupted during upload.','انقطع الاتصال أثناء رفع المشروع.')));
  xhr.onabort=()=>reject(new DOMException('Upload aborted','AbortError'));
  xhr.onloadend=()=>signal.removeEventListener('abort',abort);
  signal.addEventListener('abort',abort,{once:true});
  xhr.send(body);
 });
}

const api=async(path,options={})=>{
 // TEST retains its existing native routing. On LIVE, route project file
 // reads and the manual file-content save to Pi Native. No other mutations
 // enter this branch; Native validates the owned directory and write policy.
 const requestPath=new URL(path,location.origin).pathname;
 const requestMethod=(options.method||'GET').toUpperCase();
 const livePiFileOperation=location.hostname==='opencode-gateway.codes' && (
   (requestMethod==='GET' && /^\/api\/workspaces\/[0-9a-f-]{36}\/files(?:\/content)?$/i.test(requestPath)) ||
   (requestMethod==='POST' && /^\/api\/workspaces\/[0-9a-f-]{36}\/files\/content$/i.test(requestPath))
 );
 if(location.hostname==='test.opencode-gateway.codes'||livePiFileOperation){
   const target=new URL(path,location.origin);
   const git=target.pathname.match(/^\/api\/workspaces\/([0-9a-f-]{36})\/git\/(status|commit|push|sync)$/i);
   const ownedDirectory=async workspace=>{
     if(!currentUser)throw Error('Sign in to access project files');
     const record=await api('/api/workspaces/'+encodeURIComponent(workspace));
     if(record.id!==workspace||typeof record.native_directory!=='string'||!record.native_directory)
       throw Error('Project directory was not returned by Gateway');
     return record.native_directory;
   };
   if(git&&git[2]!=='status'){
     if((options.method||'GET').toUpperCase()!=='POST')
       throw Error('Git mutations require an explicit POST');
     const directory=await ownedDirectory(git[1]);
     const row=activeSession;
     if(!row||row.workspace_id!==git[1]||!row.runtime_id)
       throw Error('Open this Project conversation before using Git tools');
     const action=git[2];
     const quote=value=>"'"+String(value).replace(/'/g,"'\\''")+"'";
     let command;
     if(action==='commit'){
       const message=JSON.parse(options.body||'{}').message;
       if(typeof message!=='string'||!message.trim()||message.length>500)
         throw Error('Enter a commit message (maximum 500 characters)');
       command='git add -A && git commit -m '+quote(message.trim());
     }else if(action==='push')command='git push';
     else if(action==='sync')command='git pull --ff-only';
     else throw Error('Unsupported Git operation');
     // Git executes only through the Pi Native shell for this Project.
     // No Python Git execution, Gateway proxy, or duplicate chat engine.
     const output=await window.nativeDirectTest.direct(
       'session/'+encodeURIComponent(row.runtime_id)+'/shell',
       {method:'POST',directory,
        value:{agent:row.agent||'build',command},signal:options.signal});
     // Installed Native versions may return a message or HTTP 204 for shell.
     // HTTP acceptance is not proof of command completion or Git push success.
     if(output!==null&&(!output?.info||!Array.isArray(output.parts)))
       throw Error('Unexpected Native shell response; inspect session history before retrying');
     if(output?.info?.error||output?.parts?.some(part=>
       part.type==='tool'&&(part.state?.status==='error'||part.state?.status==='failed')))
       throw Error('Pi reported a Git tool failure; review its tool output');
     const vcs=await window.nativeDirectTest.direct('vcs',{directory}).catch(()=>({}));
     return {native_receipt:true,verified:false,action,branch:vcs?.branch||activeProject?.branch||'',
       output_message_id:output?.info?.id||null};
   }
   const nativeRead=async(workspace,resource)=>{
     const directory=await ownedDirectory(workspace);
     return window.nativeDirectTest.direct(resource,{directory,signal:options.signal});
   };
   if(git&&git[2]==='status'){
     const [changes,vcs]=await Promise.all([
       nativeRead(git[1],'file/status'),
       nativeRead(git[1],'vcs').catch(error=>error.status===404?{}:Promise.reject(error))
     ]);
     if(!Array.isArray(changes))throw Error('Invalid Native file status');
     return {changes:changes.filter(x=>x&&typeof x.path==='string')
       .map(x=>({path:x.path,status:x.status||'modified'})),
       clean:changes.length===0,branch:vcs?.branch||activeProject?.branch||null,
       repository:activeProject?.repository||null,remote_branch:activeProject?.branch||null,
       github_access:Boolean(activeProject?.source_type==='github'&&(activeProject?.remote_url||activeProject?.repository)),push_available:Boolean(activeProject?.source_type==='github'&&(activeProject?.remote_url||activeProject?.repository)),source:'opencode-native'};
   }
   const workspaceDiff=target.pathname.match(/^\/api\/workspaces\/([0-9a-f-]{36})\/diff$/i);
   if(workspaceDiff){
     if(!currentUser||!activeSession||activeSession.workspace_id!==workspaceDiff[1])
       return {diff:''};
     const items=await api('/api/sessions/'+activeSession.id+'/diff');
     if(!Array.isArray(items))throw Error('Invalid Pi session diff');
     const name=target.searchParams.get('path')||'';
     const found=items.find(x=>x.file===name||x.path===name);
     return {diff:typeof found?.patch==='string'?found.patch:''};
   }
   const match=target.pathname.match(/^\/api\/workspaces\/([0-9a-f-]{36})\/files(\/content)?$/i);
   if(match){
     const method=(options.method||'GET').toUpperCase();
     if(method!=='GET'&&!(method==='POST'&&match[2]&&location.hostname==='opencode-gateway.codes'))throw Error('Unsupported native file operation');
     const requested=target.searchParams.get('path')||'';
     if(target.searchParams.size>1||requested.length>1000||
        requested.startsWith('/')||requested.includes('\\')||
        requested.split('/').some(part=>part==='..'))
       throw Error('Invalid project file path');
     const directory=await ownedDirectory(match[1]);
     // Native 1.19.4 file API takes a RelativePath inside `directory`.
     // Sending the absolute root repeats it inside the Native filesystem scope.
     const selectedPath=requested;
     const resource=(match[2]?'file/content':'file')+
       '?path='+encodeURIComponent(selectedPath);
     if(method==='POST'){
       const value=JSON.parse(options.body||'{}');
       return window.nativeDirectTest.direct(resource,{method:'POST',directory,value,signal:options.signal});
     }
     const result=await window.nativeDirectTest.direct(resource,{directory,signal:options.signal});
     if(match[2]){
       const content=typeof result==='string'?result:result?.content;
       if(typeof content!=='string')throw Error('Invalid Native file content');
       return {path:requested,content};
     }
     if(!Array.isArray(result))throw Error('Invalid Pi file listing');
     const root=directory.replace(/\/$/,'')+'/';
     return result.filter(v=>v&&typeof v.path==='string').map(v=>({
       ...v,path:v.path.startsWith(root)?v.path.slice(root.length):v.path
     })).filter(v=>v.path&&!v.path.startsWith('/')&&
       !v.path.includes('\\')&&!v.path.split('/').includes('..'))
       .map(v=>({name:String(v.name||v.path.split('/').at(-1)),path:v.path,
         type:v.type==='directory'?'directory':'file'}));
   }
 }
 if(window.nativeDirectTest?.matches(path))return window.nativeDirectTest.route(path,options);
 if(window.nativeSession&&/^\/api\/(?:sessions(?:\/|\?|$)|workspaces\/[^/]+\/sessions)/.test(path))await window.nativeSession.ready();
 if(window.nativeSession?.active()){const routed=await window.nativeSession.route(path,options);if(routed)return routed.value;}
 const revision=authenticationRevision,controller=new AbortController();authenticatedRequests.add(controller);
 const onAbort=()=>controller.abort();options.signal?.addEventListener('abort',onAbort,{once:true});if(options.signal?.aborted)controller.abort();
 let response;
 try{response=options.onUploadProgress?await uploadWithProgress(path,options,controller.signal):await fetch(path,{...options,signal:controller.signal,credentials:'same-origin',headers:{...(options.body instanceof FormData?{}:{'Content-Type':'application/json'}),...(options.headers||{})}});}
 finally{authenticatedRequests.delete(controller);options.signal?.removeEventListener('abort',onAbort);}
 if(revision!==authenticationRevision)throw new Error('Authenticated session changed');
 if(response.ok)window.authSession?.observe(response.headers.get('X-Session-Idle-Expires-At'));
 if(response.status===204){invalidateProviderMutation(path,options.method);return null;}
 // Surface an actionable HTTP status and endpoint without dumping response
 // bodies (which may contain secrets or infrastructure diagnostics).
 const body=await response.json().catch(()=>({
   detail:'Unexpected server response (HTTP '+response.status+', '+new URL(path,location.origin).pathname+')'
 }));
 if(revision!==authenticationRevision)throw new Error('Authenticated session changed');
 if(!response.ok){
  if(response.status===401&&!options.allowAnonymous&&currentUser)clearAuthenticatedState();
  const financeErrors={
    'Subscription has trial or payment history; archive instead':'هذا الاشتراك مرتبط بتجربة أو سجل مالي؛ استخدم الأرشفة لإخفائه دون حذف تاريخه.',
    'PayPal order status could not be verified; cancellation was not applied. Retry or archive the record.':'تعذر التحقق من حالة طلب PayPal. لم يُنفّذ الإلغاء؛ أعد المحاولة أو أرشف السجل.',
    'PayPal LIVE order could not be reconciled; cancellation was not applied':'تعذر مطابقة طلب PayPal الحقيقي؛ لم يُنفّذ الإلغاء لحين مراجعة حالة الدفع.',
    'Accepted payments cannot be cancelled or refunded':'هذه الدفعة مؤكدة؛ لا يمكن إلغاؤها بهذا الإجراء، ولم يُصدر أي استرداد مالي.',
    'This PayPal order is approved or completed. Confirm its payment status before cancelling; no refund has been issued.':'طلب PayPal معتمد أو مكتمل؛ راجع حالة الدفع قبل إلغائه. لم يُصدر أي استرداد مالي.'
  };
  const localized=lang==='ar'&&typeof body.detail==='string'?financeErrors[body.detail]:null;
  const readable=localized||(response.status===413?
    (lang==='ar'?'رفض الخادم حجم المرفق (HTTP 413) قبل إرسال الطلب إلى Pi؛ ليس ذلك دليلًا على عدم دعم PDF.':'Server rejected the attachment size (HTTP 413) before Pi received it; PDF support has not been tested.'):
    Array.isArray(body.detail)?body.detail.map(x=>x.msg).join(', '):
    (body.detail&&typeof body.detail==='object')?
      [body.detail.provider,body.detail.provider_code,body.detail.http_status?('HTTP '+body.detail.http_status):'',body.detail.provider_reason,
        typeof body.detail.provider_param==='string'&&/^[A-Za-z0-9_\[\].]{1,100}$/.test(body.detail.provider_param)?'Field: '+body.detail.provider_param:'']
        .filter(v=>typeof v==='string'&&/^[a-zA-Z0-9_ .:\[\]-]{1,110}$/.test(v)).concat(
          typeof body.detail.provider_hint==='string'&&/^[a-zA-Z0-9 .,:;()\[\]/_=-]{1,320}$/.test(body.detail.provider_hint)?[body.detail.provider_hint]:[]
        ).join(' · ')||('Request failed (HTTP '+response.status+')'):
      (body.detail||'Request failed'));
  const error=new Error(readable);error.status=response.status;error.detail=body.detail;
  throw error;
 }
 invalidateProviderMutation(path,options.method);return body;
};
function toast(text){$('#toast').textContent=text;$('#toast').classList.add('show');setTimeout(()=>$('#toast').classList.remove('show'),3500)}
function clearAuthenticatedState(destination='authPage',options={}){
 const leavingGuest=currentUser?.role==='guest'&&destination==='authPage';

 if(!options.preserveEmailVerification)window.clearEmailCodeState?.();
 authenticationRevision++;for(const controller of authenticatedRequests)controller.abort();authenticatedRequests.clear();
 window.authSession?.stop();window.workspaceRuntime?.clear();stopEvents();eventCursors.clear();
 currentUser=null;document.documentElement.removeAttribute('data-guest-workspace');
 activeWorkspace=activeProject=activeSession=null;workspaceSelectionRevision++;sessionSelectionRevision++;messageRenderRevision++;
 try{for(let i=sessionStorage.length-1;i>=0;i--){const key=sessionStorage.key(i);if(key?.startsWith('og-')&&!(options.preserveEmailVerification&&key==='og-email-verification'))sessionStorage.removeItem(key);}for(const key of ['og-workspace','og-page','og-clientview'])localStorage.removeItem(key);}catch(error){}
 for(const dialog of $$('dialog[open]'))if(dialog.id!=='authDialog')dialog.close();
 for(const root of $$('[data-management-section]')){root.providerController?.abort();root.providerView=null;}
 $('#agentFeed').messageSnapshot=null;
 for(const id of ['agentFeed','approvalBox','sessionList','projectList','homeProjects','homeSessions','connectionsProviders','connectionsRuntime','connectionsGithub','workspaceFilesTree','workspaceFileDiff','adminUsersBody','toolsPanel'])$('#'+id)?.replaceChildren();
 for(const input of $$('input[type=password],#promptInput,#welcomeInput'))input.value='';window.resizeWorkspaceComposer?.();
 for(const id of ['profileStatus','profileTrial','profileUsername','profileEmail','profilePhone','profileLocation','profileTrialDates']){const field=$('#'+id);if(field?.firstChild?.nodeType===3)field.firstChild.textContent='';else if(field)field.textContent='';}
 for(const row of $$('.signout-row'))row.remove();
 for(const select of $$('#agentSelect,#providerSelect,#modelSelect')){select.replaceChildren(new Option(select.id==='agentSelect'?(lang==='ar'?'افتراضي Pi':'Pi default'):'',''));select.disabled=true;}
 pendingIdea='';window.dispatchEvent(new Event('authentication-cleared'));updateNavigation();showPage(destination);
 if(leavingGuest&&options.newGuestTrial){
   $('[data-auth-tab="login"]')?.click();
   toast(lang==='ar'?'اضغط «جرّب كضيف» لبدء تجربة جديدة.':'Choose “Try as guest” to start a new trial.');
 }else if(leavingGuest){
   $('[data-auth-tab="register"]')?.click();
   apiMessage('registerMessage', lang==='ar'?'انتهت جلسة الضيف. أنشئ حسابًا لمواصلة العمل.':'Your guest session ended. Create an account to continue.');
 }
}
window.logoutSession=async({expired=false}={})=>{
  const guest=currentUser?.role==='guest';
  try{
    await fetch('/native-direct/api/logout',{method:'POST',credentials:'same-origin',signal:AbortSignal.timeout(3000)}).catch(()=>{});
    await api('/api/auth/logout',{method:'POST',signal:AbortSignal.timeout(5000)});
  }catch(error){
    if(guest){
      toast(error.message);
      return;
    }
    clearAuthenticatedState();
    throw error;
  }
  clearAuthenticatedState('authPage',{newGuestTrial:guest&&!expired});
};
window.workspaceRetentionNotice=cache=>{
 if(!cache)return '';
 const ar=lang==='ar',github=cache.scope==='github_working_copy';
 if(cache.expired)return github?(ar?'نُظّفت نسخة العمل المؤقتة؛ يبقى مستودع GitHub وبيانات الحساب محفوظين.':'Temporary worktree cleaned; the GitHub repository and account data remain preserved.'):(ar?'نُظّفت ملفات المشروع المحلي بعد الخمول؛ تبقى بيانات الحساب محفوظة.':'Inactive local project files were cleaned; account data remains preserved.');
 const expiry=new Date(cache.expires_at).toLocaleString(lang);
 if(cache.warning)return (ar?'تنبيه: المشروع المحلي خامل منذ نحو 5 أيام. افتحه أو صدّره قبل التنظيف في ':'Warning: local project inactive for about 5 days. Open or export it before cleanup at ')+expiry;
 return (github?(ar?'كاش نسخة العمل: 73 ساعة من آخر نشاط حقيقي. ':'Worktree cache: 73 hours from last meaningful activity. '):(ar?'ملفات المشروع المحلي: 7 أيام من آخر نشاط حقيقي. ':'Local project files: 7 days from last meaningful activity. '))+(ar?'موعد التنظيف: ':'Cleanup at: ')+expiry;
};
window.authSession=(()=>{
 let deadline=0,timer=null,flushTimer=null,pending=false,dirty=false,stopped=true,warning=null,lastAcknowledged=0,expiring=false;
 const label=(en,ar)=>lang==='ar'?ar:en;
 function dismiss(){warning?.remove();warning=null;}
 function stop(){stopped=true;clearInterval(timer);clearTimeout(flushTimer);timer=flushTimer=null;deadline=0;lastAcknowledged=0;dirty=false;dismiss();}
 async function flush(){
  flushTimer=null;if(stopped||pending||!dirty||!currentUser||document.hidden)return;
  pending=true;dirty=false;const revision=authenticationRevision;
  const workspaceId=activeWorkspace&&$('#workspacePage.active')?activeWorkspace.id:null;
  try{const result=await api('/api/auth/activity',{method:'POST',body:JSON.stringify({workspace_id:workspaceId})});if(revision===authenticationRevision){lastAcknowledged=Date.now();observe(result.idle_expires_at);}}
  catch(error){if(currentUser&&revision===authenticationRevision)dirty=true;}
  finally{pending=false;}
 }
 function scheduleActivity(event){
  if(!event.isTrusted||stopped||!currentUser||document.hidden)return;
  dirty=true;if(!flushTimer)flushTimer=setTimeout(flush,deadline-Date.now()<=60000?1000:Math.max(1000,30000-(Date.now()-lastAcknowledged)));
 }
 function observe(value){const parsed=Date.parse(value);if(Number.isFinite(parsed)){deadline=parsed;dismiss();}}
 async function confirmExpiry(){
  if(expiring)return;expiring=true;const revision=authenticationRevision;
  try{
   // Another tab may have extended this same server session. The server wins.
   await api('/api/auth/me',{signal:AbortSignal.timeout(5000)});
   if(revision===authenticationRevision&&deadline<=Date.now())await window.logoutSession({expired:true});
  }catch(error){if(revision===authenticationRevision)clearAuthenticatedState();}
  finally{expiring=false;}
 }
 function tick(){
  if(stopped||!currentUser||!deadline)return;
  const remaining=deadline-Date.now();
  if(remaining<=0){confirmExpiry();return;}
  if(remaining>60000){dismiss();return;}
  if(!warning){
   warning=document.createElement('div');warning.className='session-idle-warning';warning.setAttribute('role','alert');
   const message=document.createElement('span'),stay=document.createElement('button');stay.type='button';stay.className='button ghost small';
   stay.onclick=()=>{dirty=true;flush();};warning.append(message,stay);document.body.append(warning);
  }
  warning.firstChild.textContent=label('Your session will expire in ','ستنتهي جلسة الدخول خلال ')+Math.ceil(remaining/1000)+label(' seconds. Unsaved text will be cleared.',' ثانية. سيُمسح النص غير المحفوظ.');
  warning.lastChild.hidden=currentUser.role==='guest';
  warning.lastChild.textContent=label('Stay signed in','البقاء مسجّلًا');
  // Native dialogs are in the top layer; keep the security warning readable there.
  const host=$('dialog[open]')||document.body;if(warning.parentElement!==host)host.append(warning);
 }
 for(const kind of ['pointerdown','keydown','wheel','touchstart'])document.addEventListener(kind,scheduleActivity,{capture:true,passive:true});
 document.addEventListener('visibilitychange',()=>{tick();if(!document.hidden&&dirty)flush();});
 return {observe,stop,workspaceOpened(){if(dirty){clearTimeout(flushTimer);flush();}},start(){stopped=false;if(!timer)timer=setInterval(tick,1000);tick();}};
})();
function showPage(id){navigationRevision++;document.documentElement.classList.remove('bootstrapping');if(['admin','owner'].includes(currentUser?.role)&&['workspaceHomePage','connectionsPage','workspacePage','onboarding','clientPage','accountPage','billingPage'].includes(id))id='adminPage';if(currentUser?.id&&['adminPage','workspaceHomePage','workspacePage','connectionsPage','clientPage','onboarding','accountPage','billingPage'].includes(id)){try{sessionStorage.setItem('og-current-page:'+currentUser.id,id);}catch{}}$('#welcomeSidebar').classList.remove('visible');$('#sessionSidebar').classList.remove('open');overlay(false);$$('.page').forEach(p=>p.classList.toggle('active',p.id===id||(id==='authPage'&&p.id==='landing')));$('#siteHeader').style.display=id==='landing'?'flex':'none';window.scrollTo(0,0);syncPermissionPolling()}
async function page(id){await authReady;await interfaceReady;if(protectedPages.has(id)&&!currentUser){showPage('authPage');window.loadManagement().catch(error=>toast(error.message));return}if(id==='adminPage'&&!['admin','owner'].includes(currentUser?.role)){toast('Administrator access required');return}showPage(id);if(['authPage','landing'].includes(id))window.loadManagement().catch(error=>toast(error.message));try{if(id==='accountPage'){renderProfile(await api('/api/profile'));await loadProjects()}if(id==='adminPage')await loadAdminUsers();if(id==='workspacePage'&&!activeWorkspace&&!window.workspaceRestoring){await promptProjectChoice()}}catch(error){if(currentUser)toast(error.message)}}
function updateNavigation(){$$('[data-go="adminPage"]').forEach(el=>el.hidden=!['admin','owner'].includes(currentUser?.role))}
function stopEvents(){window.nativeSession?.stop();eventStream?.close();eventStream=null;if(permissionTimer)clearInterval(permissionTimer);permissionTimer=null}
function syncPermissionPolling(){
 if(window.nativeSession?.active()){if(permissionTimer)clearInterval(permissionTimer);permissionTimer=null;return;}
 const needed=Boolean(currentUser&&activeSession&&!document.hidden&&$('#workspacePage')?.classList.contains('active'));
 if(!needed){if(permissionTimer)clearInterval(permissionTimer);permissionTimer=null;return;}
 if(!permissionTimer)permissionTimer=setInterval(async()=>{
  if(permissionProgressPending)return;permissionProgressPending=true;const id=activeSession?.id;
  try{await refreshPermissions();if(activeSession?.id===id&&['submitted','waiting_approval'].includes(activeSession?.execution_status)){await window.refreshWorkspaceSessionStatus?.();if(activeSession?.id===id)await refreshMessages();}}
  catch(error){}finally{permissionProgressPending=false;}
 },4000);
}
document.addEventListener('visibilitychange',syncPermissionPolling);
function apiMessage(id,text,error=false){const el=$('#'+id);el.textContent=text;el.className='api-message show'+(error?' error':'')}
const value=id=>$('#'+id).value.trim();
function textElement(tag,text,className){const el=document.createElement(tag);el.textContent=text;if(className)el.className=className;return el}
async function fillSelect(id,path,placeholder){const el=$('#'+id);el.replaceChildren(new Option(placeholder,''));if(path)for(const row of await api(path))el.add(new Option(row.name,row.id))}
function renderProfile(user){
 currentUser=user;
 document.documentElement.toggleAttribute('data-guest-workspace',user.role==='guest');
 if(user.status==='active')window.clearEmailCodeState?.();updateNavigation();
 window.authSession?.start();
 const fields={profileStatus:user.status,profileTrial:user.trial_remaining_days,profileUsername:user.username,profileEmail:user.email,profilePhone:user.phone,profileLocation:[user.country,user.region,user.city,user.postal_code].filter(Boolean).join(' · '),profilePreferences:lang+' · '+(dark?'dark':'light')};
 for(const [id,text] of Object.entries(fields)){const field=document.getElementById(id);if(field)field.textContent=text??'—';}
 applyPrefs();
}
async function savePrefs(){applyPrefs();if(currentUser)try{await api('/api/profile',{method:'PATCH',body:JSON.stringify({preferred_language:lang,preferred_theme:dark?'dark':'light'})})}catch(error){toast(error.message)}}
$$('#langBtn,.lang-mirror').forEach(el=>el.onclick=()=>{lang=lang==='ar'?'en':'ar';savePrefs()});$$('#themeBtn,.theme-mirror,.workspace-theme').forEach(el=>el.onclick=()=>{dark=!dark;savePrefs()});
let authViewRevision=0;
let socialSignupPending=false;
function setAuthIntent(intent){try{sessionStorage.setItem('og-auth-intent',intent);}catch(error){}}
function getAuthIntent(){try{return sessionStorage.getItem('og-auth-intent');}catch(error){return null;}}
document.addEventListener('click',event=>{
 // Includes late-added header/sidebar Login buttons.
 if(event.target.closest('[data-go="authPage"]'))$('[data-auth-tab="login"]')?.click();
},true);
$$('[data-go]').forEach(el=>el.onclick=()=>page(el.dataset.go));
$$('[data-open-workspace]').forEach(el=>el.onclick=async()=>{
  // Preserve the existing login form and project restore flow.
  if(!currentUser){
    await page('authPage');
    $('[data-auth-tab="login"]')?.click();
    return;
  }
  await openWorkspaceAfterLogin();
});
$$('[data-start]').forEach(el=>el.onclick=()=>{if(!currentUser)$('[data-auth-tab="register"]')?.click();page(currentUser?'onboarding':'authPage');});$$('[data-demo]').forEach(el=>el.onclick=()=>page('onboarding'));$$('[data-scroll]').forEach(el=>el.onclick=()=>$('#'+el.dataset.scroll).scrollIntoView({behavior:'smooth'}));
$$('[data-auth-tab]').forEach(el=>el.onclick=()=>{authViewRevision++;socialSignupPending=false;setAuthIntent(el.dataset.authTab);$$('[data-auth-tab]').forEach(b=>b.classList.toggle('active',b===el));$$('[data-auth-form]').forEach(f=>f.classList.toggle('active',f.dataset.authForm===el.dataset.authTab))});
$('#registerCountry').onchange=async()=>{try{await fillSelect('registerRegion',value('registerCountry')?`/api/locations/countries/${value('registerCountry')}/regions`:null,'Optional');await fillSelect('registerCity',null,'Optional')}catch(error){toast(error.message)}};
$('#registerRegion').onchange=async()=>{try{await fillSelect('registerCity',value('registerRegion')?`/api/locations/regions/${value('registerRegion')}/cities`:null,'Optional')}catch(error){toast(error.message)}};
/* Email verification keeps the account pending until activation. */
let verificationState=null,verificationTimer=null;
function clearEmailCodeState(){
 verificationState=null;clearTimeout(verificationTimer);verificationTimer=null;
 try{sessionStorage.removeItem('og-email-verification');}catch{}
 $('#verifyEmailCode').value='';$('#verifyEmailForm').classList.remove('active');
}
window.clearEmailCodeState=clearEmailCodeState;
function showEmailCodeStep(result,email){
 if(!result.verification_challenge)throw Error('Missing verification challenge');
 const staged=result.staged??(result.status==='pending_verification'||verificationState?.staged===true);
 verificationState={challenge:result.verification_challenge,email:email||result.email||'',
  staged,expiresAt:result.expiresAt||Date.now()+1000*(result.verification_expires_in??60),
  resendAt:result.resendAt||Date.now()+1000*(result.resend_in??60)};
 try{sessionStorage.setItem('og-email-verification',JSON.stringify(verificationState));}catch{}
 setAuthIntent('verify');
 $$('[data-auth-tab]').forEach(b=>b.classList.toggle('active',b.dataset.authTab==='register'));
 $$('[data-auth-form]').forEach(f=>f.classList.remove('active'));$('#verifyEmailForm').classList.add('active');
 $('#verifyEmailDestination').textContent=(lang==='ar'?'أُرسل الرمز إلى ':'Code sent to ')+verificationState.email;
 $('#verifyEmailCode').value='';$('#verifyEmailCode').removeAttribute('aria-invalid');
 apiMessage('verifyEmailMessage','');
 $('#verifyEmailCancel').hidden=!staged;
 $('#verifyEmailBack').hidden=!staged;
 clearTimeout(verificationTimer);
 const tick=()=>{
  if(!verificationState)return;
  const remaining=Math.max(0,Math.ceil((verificationState.expiresAt-Date.now())/1000));
  const cooldown=Math.max(0,Math.ceil((verificationState.resendAt-Date.now())/1000));
  $('#resendVerificationCode').disabled=cooldown>0;
  $('#resendVerificationCode').textContent=(lang==='ar'?'إعادة إرسال الرمز':'Resend code')+(cooldown?' · '+cooldown+'s':'');
  $('#verifyEmailCountdown').textContent=remaining
   ?(lang==='ar'?'يتبقى '+remaining+' ثانية لانتهاء الرمز.':'Code expires in '+remaining+' seconds.')
   :(lang==='ar'?'انتهت صلاحية الرمز؛ أعد الإرسال أو صحّح البريد.':'Code expired; resend or correct your email.');
  verificationTimer=setTimeout(tick,1000);
 };
 tick();$('#verifyEmailCode').focus();
}
window.showEmailCodeStep=showEmailCodeStep;
async function recoverPendingRegistrationFor(email='',expectedRevision=null){
 // Only the HttpOnly cookie can identify a pending draft; this does not mail.
 const result=await api('/api/auth/registration/pending',{allowAnonymous:true});
 if(expectedRevision!==null&&expectedRevision!==authViewRevision)return false;
 if(!result?.pending||!result.verification_challenge)return false;
 if(email&&String(result.email||'').trim().toLowerCase()!==String(email).trim().toLowerCase())return false;
 if(currentUser)return false;
 showPage('authPage');showEmailCodeStep({...result,staged:true},result.email);
 return true;
}
function showSignupError(error){
 const message=error.status===400?(lang==='ar'?'رمز التفعيل غير صحيح أو منتهي الصلاحية. صحّح الرمز أو اطلب رمزًا جديدًا.':'Incorrect or expired code. Retry or request another.'):
  error.status===429?(lang==='ar'?'مهلة إعادة الإرسال أو عدد المحاولات؛ '+error.message:'Retry limit: '+error.message):
  error.status===404||error.status===410?(lang==='ar'?'طلب التسجيل انتهى. راجع بياناتك وابدأ من جديد.':'Registration request expired. Review and start again.'):error.message;
 apiMessage('verifyEmailMessage',message,true);$('#verifyEmailCode').setAttribute('aria-invalid','true');$('#verifyEmailMessage').focus();
}
$('#verifyEmailCode').addEventListener('input',event=>{
 event.target.value=event.target.value.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776));
 event.target.removeAttribute('aria-invalid');apiMessage('verifyEmailMessage','');
});
$('#verifyEmailForm').onsubmit=async event=>{
 event.preventDefault();const button=$('#verifyEmailSubmit');
 if(!verificationState||button.disabled||!event.currentTarget.reportValidity())return;
 const state=verificationState;button.disabled=true;
 try{
  if(Date.now()>=state.expiresAt)throw Object.assign(new Error('Code expired'),{status:400});
  const user=await api(state.staged?'/api/auth/registration/confirm':'/api/auth/verify-email-code',{
   method:'POST',body:JSON.stringify({challenge_id:state.challenge,code:$('#verifyEmailCode').value.trim()})});
  if(verificationState?.challenge!==state.challenge)return;
  clearEmailCodeState();$('#registerPassword').value='';renderProfile(user);
  toast(lang==='ar'?'تم إنشاء الحساب وتفعيله بنجاح.':'Account created and verified.');
  await openWorkspaceAfterLogin();
 }catch(error){if(verificationState?.challenge===state.challenge)showSignupError(error);}
 finally{button.disabled=false;}
};
$('#resendVerificationCode').onclick=async()=>{
 const state=verificationState,button=$('#resendVerificationCode');if(!state||button.disabled)return;
 const resendRevision=authViewRevision;
 button.disabled=true;
 try{
  const result=await api(state.staged?'/api/auth/registration/resend':'/api/auth/resend-verification-code',{
   method:'POST',body:JSON.stringify({challenge_id:state.challenge})});
  if(verificationState===state&&resendRevision===authViewRevision)showEmailCodeStep({...result,staged:state.staged},result.email||state.email);
 }catch(error){if(verificationState===state)showSignupError(error);}
 finally{button.disabled=false;}
};
$('#verifyEmailBack').onclick=()=>{
 if(!verificationState)return;
 $$('[data-auth-form]').forEach(f=>f.classList.remove('active'));$('#registerForm').classList.add('active');
 if(!value('registerEmail'))$('#registerEmail').value=verificationState.email;
 apiMessage('registerMessage',lang==='ar'?'عدّل البيانات ثم اضغط حفظ ومتابعة التفعيل.':'Edit details, then save and resume verification.');
};
$('#verifyEmailCancel').onclick=async()=>{
 const state=verificationState;if(!state)return;
 const button=$('#verifyEmailCancel');button.disabled=true;
 try{
  await api('/api/auth/registration/cancel',{method:'POST',body:JSON.stringify({challenge_id:state.challenge})});
  if(verificationState!==state)return;
  clearEmailCodeState();$('#registerPassword').value='';window.openAuthLogin();
  apiMessage('loginMessage',lang==='ar'?'أُلغي التسجيل المؤقت، ولم يُنشأ حساب.':'Registration cancelled. No account created.');
 }catch(error){if(verificationState===state)showSignupError(error);}
 finally{button.disabled=false;}
};
$('#verifyEmailLogin').onclick=()=>window.openAuthLogin();
function localizeRegisterError(error){
  const m=error.message||'';
  const code=(c)=>(en,ar)=>m.startsWith(c+':')?(lang==='ar'?ar:en):null;
  return code('EMAIL_ACTIVE')('This email is already registered and active. Sign in to your existing account, or use a different email.','هذا البريد الإلكتروني مسجّل ومفعّل مسبقًا. سجّل الدخول إلى حسابك الحالي، أو استخدم بريدًا آخر.')
    || code('EMAIL_PENDING')('This email is registered but not yet verified. Resend the verification code, or sign in.','هذا البريد مسجّل لكنه لم يُفعّل بعد. أعد إرسال رمز التفعيل، أو سجّل الدخول.')
    || code('EMAIL_ARCHIVED')('This email belongs to an inactive (archived) account. Recover it to reactivate, or sign in.','هذا البريد مرتبط بحساب غير نشط (مؤرشف). استرجعه لإعادة تفعيله، أو سجّل الدخول.')
    || code('EMAIL_SUSPENDED')('This account is suspended. Contact support for assistance.','هذا الحساب موقوف. تواصل مع الدعم للمساعدة.')
    || code('USERNAME_TAKEN')('This username is already taken. Choose a different username.','اسم المستخدم هذا محجوز. اختر اسمًا آخر.')
    || code('PHONE_TAKEN')('This phone number is already registered. Use a different phone number.','رقم الهاتف هذا مسجّل مسبقًا. استخدم رقمًا آخر.')
    || m;
}
$('#registerForm').onsubmit=async event=>{
 event.preventDefault();const button=$('#registerSubmit');
 if(button.disabled||!event.currentTarget.reportValidity())return;
 if(value('registerUsername')&&value('registerUsername').length<6){apiMessage('registerMessage',t('usernameHint'),true);return;}
 const isEdit=verificationState?.staged===true,password=$('#registerPassword').value;
 if((!isEdit||password)&&(password.length<8||!/[0-9]/.test(password)||![...password].some(c=>passwordSymbols.includes(c)))){
  apiMessage('registerMessage',t('passwordHint'),true);return;
 }
 button.disabled=true;
 const submissionRevision=authViewRevision;
 try{
  if(isEdit){
   const patch={};for(const [k,v] of Object.entries(registrationPayload()))if(v!==''&&v!==null)patch[k]=v;
   if(!Object.keys(patch).length)throw new Error(lang==='ar'?'أدخل المعلومات المراد تعديلها.':'Enter details to edit.');
   const result=await api('/api/auth/registration/update?challenge_id='+encodeURIComponent(verificationState.challenge),{
    method:'PATCH',body:JSON.stringify(patch)});
   if(submissionRevision!==authViewRevision)return;
   showEmailCodeStep({...result,staged:true},result.email);
   apiMessage('verifyEmailMessage',result.email_changed
    ?(lang==='ar'?'تم إرسال رمز جديد إلى البريد المصحح.':'A new code was sent to the updated email.')
    :(lang==='ar'?'حُفظت البيانات. استخدم الرمز الحالي أو أعد الإرسال.':'Details saved. Use the existing code or resend.'));
   return;
  }
  const prefs={preferred_language:lang,preferred_theme:dark?'dark':'light'};
  const registered=await api('/api/auth/register',{method:'POST',body:JSON.stringify(registrationPayload())});
  if(submissionRevision!==authViewRevision)return;
  if(registered.status==='pending_email'&&!registered.verification_challenge){
   showPendingAccountLogin(registered.email,true);
   return;
  }
  if(registered.verification_challenge){
   showEmailCodeStep({...registered,staged:registered.status==='pending_verification'},value('registerEmail'));return;
  }
  // Plain email signup must remain pending, never yield an active profile.
  // Even an older or unexpected server response must not skip verification.
  if(!socialSignupPending){
   try{if(await recoverPendingRegistrationFor(value('registerEmail'),submissionRevision))return;}catch(_error){}
   throw new Error(lang==='ar'?'لم يُعَد تحدي التحقق من البريد. لم يكتمل التسجيل؛ تحقق من حالة الخادم.':'Email verification challenge was not returned. Registration is not complete; check the server response.');
  }
  if(registered.status!=='active')throw new Error(lang==='ar'?'استجابة التسجيل غير مكتملة؛ أعد فتح التحقق أو حاول مجددًا.':'Incomplete registration response; resume verification or retry.');
  const loggedIn=await api('/api/auth/me',{allowAnonymous:true});
  if(!loggedIn||loggedIn.status!=='active')throw new Error(lang==='ar'?'لم يتم إنشاء جلسة دخول؛ لا يمكن تجاوز التحقق من البريد.':'No authenticated session; email verification cannot be bypassed.');
  renderProfile(await api('/api/profile',{method:'PATCH',body:JSON.stringify(prefs)}));
  $('#registerPassword').value='';await page(pendingIdea || adenCafeRequested ? 'onboarding' : 'accountPage');
 }catch(error){
  if(error.status===429&&!isEdit){
   // Response to an already-accepted message may have been lost; do not send
   // another OTP when a draft with a valid same-browser ticket exists.
   let resumed=false;
   try{resumed=await recoverPendingRegistrationFor(value('registerEmail'),submissionRevision);}catch(_error){}
   if(resumed){
    apiMessage('verifyEmailMessage',lang==='ar'
     ?'طلب التسجيل السابق محفوظ. أدخل الرمز الذي وصلك؛ لم نرسل رسالة أخرى. إذا انتهت الدقيقة فانتظر تفعيل إعادة الإرسال.'
     :'Your previous registration is ready. Enter the code already sent; no new email was sent. If expired, wait for Resend to unlock.');
    return;
   }
  }
  apiMessage('registerMessage',error.status===429
   ?(lang==='ar'?'انتظر حتى تنتهي مهلة الـ60 ثانية قبل طلب رمز جديد. إذا وصلك رمز سابق فارجع إلى شاشة التحقق من المتصفح نفسه.':'Wait for the 60-second cooldown before requesting a new code. Return to verification in the original browser if you already received a code.')
   :localizeRegisterError(error),true);
  if(error.status===409&&!isEdit){
    const m=error.message||'';
    if(m.startsWith('EMAIL_PENDING')){
      if(submissionRevision!==authViewRevision)return;
      showPendingAccountLogin(value('registerEmail'),false);
      return;
    }
    if(/^EMAIL_(ACTIVE|ARCHIVED)/i.test(m)){
      // Active or archived account: send the recovery/reactivation email.
      try{await offerExistingAccountRecovery(value('registerEmail'),'registerMessage');}
      catch(recoveryError){apiMessage('registerMessage',recoveryError.message,true);}
    }
  }
  }
 finally{button.disabled=false;}
};
// Successful sign-in should land in the customer's existing workspace, not Account.
// Never create a project automatically or reuse an unverified cross-account ID.
async function openWorkspaceAfterLogin(fallbackPage='workspaceHomePage'){
 const id=currentUser?.id;if(!id)return;
 if(openWorkspaceAfterLogin.pending?.owner===id)return openWorkspaceAfterLogin.pending.promise;
 const job={owner:id,promise:null};openWorkspaceAfterLogin.pending=job;
 job.promise=(async()=>{
 if(['admin','owner'].includes(currentUser?.role)){await page('adminPage');return;}
 if(adenCafeRequested){await page('onboarding');return;}
 const owner=currentUser?.id;if(!owner)return;
 try{
  const context=await restoreWorkspaceContext();
  if(currentUser?.id!==owner)return;
  if(context?.workspace){
   await openWorkspace(context.project,context.workspace);
   if(currentUser?.id===owner&&activeWorkspace?.id===context.workspace.id&&context.session){
    try{const conversation=await api('/api/sessions/'+encodeURIComponent(context.session.id));
     if(currentUser?.id===owner&&activeWorkspace?.id===context.workspace.id)await selectSession(conversation);
    }catch(error){if(currentUser?.id===owner)toast(error.message);}
   }
   return;
  }
 }catch(error){if(currentUser?.id===owner)toast(error.message);}
 if(currentUser?.id===owner)await page(fallbackPage);
})();
 try{return await job.promise;}finally{if(openWorkspaceAfterLogin.pending===job)openWorkspaceAfterLogin.pending=null;}
}
async function offerExistingAccountRecovery(email,context){
  // No user enumeration: the prompt and success message never reveal the
  // prior account status. Existing recovery sends only to its saved address.
  let target=String(email||'').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)){
    const entered=await window.requestInput(lang==='ar'
      ?'أدخل البريد الإلكتروني المسجّل في حسابك السابق لإرسال رابط الاسترجاع إليه.'
      :'Enter the registered email to receive the recovery link.');
    if(entered===null)return false;
    target=String(entered).trim().toLowerCase();
  }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)){
    apiMessage(context,lang==='ar'?'أدخل بريدًا إلكترونيًا صحيحًا.':'Enter a valid email address.',true);return false;
  }
  if(!await window.confirmAction(lang==='ar'
    ?'قد تكون هذه البيانات مرتبطة بحساب سابق غير مفعّل أو مؤرشف. هل تريد إرسال رابط الاسترجاع إلى البريد المسجّل؟ لن يتم تفعيل الحساب إلا بعد التحقق.'
    :'These details may belong to an existing unverified or archived account. Send a recovery link to the registered mailbox? Verification is required.'))return false;
  await api('/api/auth/forgot-password',{method:'POST',body:JSON.stringify({email:target})});
  apiMessage(context,lang==='ar'
    ?'إذا كان البريد مرتبطًا بحساب مؤهل ستصلك رسالة الاسترجاع. افحص البريد الوارد والرسائل غير المرغوبة. تنتهي صلاحية الرابط بعد 60 ثانية، وقد يتطلب الحساب المؤرشف إكمال إجراءات إعادة التفعيل.'
    :'If the email belongs to an eligible account, you will receive a recovery email. Check inbox/spam. The link expires after 60 seconds; archived accounts may require reactivation.');
  return true;
}
function showPendingAccountLogin(email,deliveryFailed){
 clearEmailCodeState();
 document.querySelector('[data-auth-tab="login"]').click();
 $('#loginIdentity').value=email;
 $('#registerPassword').value='';
 apiMessage('loginMessage',deliveryFailed
  ?(lang==='ar'?'حُفظ حسابك بانتظار التفعيل، وتعذّر إرسال الرمز. أدخل كلمة المرور واختر «إعادة إرسال رسالة التفعيل» لاحقًا، أو تواصل مع الدعم.':'Your account was saved pending activation, but we could not send the code. Enter your password and use Resend verification later, or contact support.')
  :(lang==='ar'?'هذا الحساب بانتظار التفعيل. أدخل كلمة المرور واختر «إعادة إرسال رسالة التفعيل».':'This account is awaiting activation. Enter your password and use Resend verification.'),deliveryFailed);
 $('#loginPassword').focus();
}
$('#loginForm').onsubmit=async event=>{
 event.preventDefault();if($('#loginSubmit').disabled||!event.currentTarget.reportValidity())return;
 const button=$('#loginSubmit');button.disabled=true;
 try{
  renderProfile(await api('/api/auth/login',{method:'POST',body:JSON.stringify({identity:value('loginIdentity'),password:$('#loginPassword').value})}));
  $('#loginPassword').value='';
  try{if($('#rememberIdentity').checked)localStorage.setItem('og-login-identity',value('loginIdentity'));else localStorage.removeItem('og-login-identity');}catch(error){}
  await openWorkspaceAfterLogin();
 }catch(error){
  apiMessage('loginMessage',error.status===403&&error.message.startsWith('Confirm your email')
    ?(lang==='ar'?'حسابك بانتظار التفعيل. اختر «إعادة إرسال رسالة التفعيل» أو تواصل مع الدعم.':'Your account is awaiting activation. Use Resend verification or contact support.')
    :error.message,true);
  if(error.status===403&&/Account archived|Account is not active/.test(error.message)){
    try{await offerExistingAccountRecovery(value('loginIdentity'),'loginMessage');}
    catch(recoveryError){apiMessage('loginMessage',recoveryError.message,true);}
  }
 }finally{button.disabled=false;}
};
$('#resendEmailVerification').onclick=async()=>{const identity=value('loginIdentity').trim();const password=$('#loginPassword').value;if(!identity||!password){apiMessage('loginMessage',lang==='ar'?'أدخل البريد أو اسم المستخدم وكلمة المرور لإعادة إرسال التفعيل.':'Enter your email or username and password to resend verification.',true);return}const button=$('#resendEmailVerification');const resendRevision=authViewRevision;button.disabled=true;try{const result=await api('/api/auth/resend-verification',{method:'POST',body:JSON.stringify({identity,password})});$('#loginPassword').value='';if(resendRevision===authViewRevision)showEmailCodeStep({...result,staged:false},result.email||identity)}catch(error){apiMessage('loginMessage',error.message,true)}finally{button.disabled=false}};
$('#logoutButton').onclick=()=>window.logoutSession().catch(error=>toast(error.message));

$$('[data-preview-action]').forEach(el=>{el.disabled=true;el.title='Not available yet'});
$$('[data-payment]').forEach(el=>el.onclick=()=>{$$('[data-payment]').forEach(b=>b.classList.toggle('active',b===el));$$('[data-payment-panel]').forEach(p=>p.classList.toggle('active',p.dataset.paymentPanel===el.dataset.payment))});
let projectChoicePending=null;
async function promptProjectChoice(){
 if(!currentUser){await page('authPage');return;}
 let dialog=document.getElementById('workspaceProjectChooser');
 if(!dialog){
  dialog=document.createElement('dialog');dialog.id='workspaceProjectChooser';
  dialog.className='workspace-project-chooser';
  dialog.setAttribute('aria-label',lang==='ar'?'اختر المشروع':'Select project');
  const heading=document.createElement('h2');heading.id='workspaceProjectChooserTitle';
  heading.textContent=lang==='ar'?'اختر مشروعًا للبدء':'Choose a project to continue';
  const explanation=document.createElement('p');
  explanation.textContent=lang==='ar'?
   'لا تبدأ محادثة Pi إلا داخل مشروع موجود. اختر مشروعك أو أنشئ مشروعًا جديدًا.':
   'Pi conversations run inside an existing project. Choose one or create a new project.';
  const results=document.createElement('div');results.id='workspaceProjectChoices';results.className='workspace-project-choices';
  const actions=document.createElement('div');actions.className='workspace-project-chooser-actions';
  const create=document.createElement('button');create.type='button';create.className='button';create.textContent=lang==='ar'?'إنشاء مشروع جديد':'Create new project';
  create.onclick=()=>{dialog.close();void page('onboarding');};
  const close=document.createElement('button');close.type='button';close.className='button ghost';close.textContent=lang==='ar'?'إلغاء':'Cancel';close.onclick=()=>dialog.close();
  actions.append(create,close);dialog.append(heading,explanation,results,actions);
  document.body.append(dialog);
 }
 dialog.querySelector('h2').textContent=lang==='ar'?'اختر مشروعًا للبدء':'Choose a project to continue';
 if(!dialog.open)dialog.showModal();
 const list=dialog.querySelector('#workspaceProjectChoices');
 if(projectChoicePending)return projectChoicePending;
 list.replaceChildren(textElement('p',lang==='ar'?'جارٍ تحميل مشاريعك…':'Loading your projects…'));
 const owner=currentUser.id, job=(async()=>{
  try{
   const [projects,workspaces]=await Promise.all([api('/api/projects'),api('/api/workspaces')]);
   if(!dialog.open||currentUser?.id!==owner)return;
   list.replaceChildren();
   for(const project of projects){
    const workspace=workspaces.find(w=>w.project_id===project.id);
    if(!workspace)continue;
    const button=document.createElement('button');button.type='button';button.className='workspace-project-option';
    const name=document.createElement('strong');name.textContent=project.name;
    const kind=document.createElement('small');kind.textContent=project.source_type==='github'?'GitHub':'Local project';
    button.append(name,kind);
    button.onclick=async()=>{if(!dialog.open)return;dialog.close();try{await openWorkspace(project,workspace);}catch(error){toast(error.message);}};
    list.append(button);
   }
   if(!list.children.length)list.append(textElement('p',lang==='ar'?'لا توجد مشاريع. أنشئ مشروعًا جديدًا.':'No existing projects. Create one first.'));
  }catch(error){if(dialog.open&&currentUser?.id===owner)list.replaceChildren(textElement('p',error.message));}
 })();
 projectChoicePending=job;
 try{await job;}finally{if(projectChoicePending===job)projectChoicePending=null;}
}
window.promptProjectChoice=promptProjectChoice;
window.piExecutionStatus=async()=>{
  if(!currentUser||!window.nativeDirectTest?.active?.())return null;
  const result=await window.nativeDirectTest.direct('execution');
  window.dispatchEvent(new CustomEvent('pi-execution-status',{detail:result}));
  return result;
};
async function loadProjects(){const projects=await api('/api/projects'),workspaces=await api('/api/workspaces');const list=$('#projectList');list.replaceChildren();if(!projects.length)list.append(textElement('p',t('noProjects')));for(const project of projects){const button=textElement('button',`${project.name} · ${project.source_type}`,'button ghost');button.onclick=()=>{const workspace=workspaces.find(w=>w.project_id===project.id);if(workspace)openWorkspace(project,workspace);else toast('Workspace unavailable')};list.append(button)}}
async function openWorkspace(project,workspace){if(['admin','owner'].includes(currentUser?.role)){await page('adminPage');return;}
if(!currentUser||!project?.id||!workspace?.id||String(workspace.project_id)!==String(project.id))
 throw Error(lang==='ar'?'اختر مشروعًا صحيحًا قبل فتح المحادثة.':'Select a valid project before opening Pi chat.');
stopEvents();activeProject=project;activeWorkspace=workspace;activeSession=null;$('#workspaceRepo').textContent=project.name;window.refreshWorkspaceProjectBadge?.();$('#workspaceBranch').textContent=project.branch||'No branch';renderWorkspaceEmpty();$('#promptInput').value=pendingIdea;window.resizeWorkspaceComposer?.();pendingIdea='';$('#runtimeStatus').textContent=t('sessionDisconnected');await page('workspacePage');await Promise.all([refreshSessions(),refreshGit()]);
// Viewing another project is permitted; running it while a different project
// is busy is rejected by Pi itself. This warning does not stop that task.
void window.piExecutionStatus?.().then(status=>{
  if(activeProject?.id!==project.id||!status?.running||
     String(status.project_id)===String(project.id))return;
  const warning=lang==='ar'?
    'لا يمكنك تشغيل مشروع آخر بينما هناك مهمة قائمة في المشروع «'+status.project_name+'».':
    'You cannot start another project while '+status.project_name+' has a running task.';
  $('#runtimeStatus').textContent=warning;
  toast(warning);
}).catch(()=>{});
$('#sendMessage').disabled=true;$('#providerSelect').replaceChildren(new Option(t('selectProvider'),''));$('#modelSelect').replaceChildren(new Option(t('selectModel'),''))}
async function refreshGit(){if(!activeWorkspace)return;const state=await api(`/api/workspaces/${activeWorkspace.id}/git/status`);$('#commitButton').disabled=state.clean;$('#pushButton').disabled=!state.push_available;$('#gitSummary').textContent=`${state.changes.length} ${t('changedFiles')} · ${state.head?state.head.slice(0,8):t('noCommits')}`}
async function refreshSessions(){if(!activeWorkspace)return;const rows=await api(`/api/workspaces/${activeWorkspace.id}/sessions`);const list=$('#sessionList');list.replaceChildren();for(const row of rows){const button=textElement('button',row.title,'session');button.onclick=()=>selectSession(row);list.append(button)}}
async function selectSession(session){const revision=++sessionSelectionRevision,workspaceId=activeWorkspace?.id;const opened=await api(`/api/sessions/${session.id}/open`,{method:'POST'});if(revision!==sessionSelectionRevision||activeWorkspace?.id!==workspaceId)return;stopEvents();activeSession={...session,...opened};window.resetWorkspaceQuestions?.();try{localStorage.setItem('og-context:'+currentUser.id,JSON.stringify({workspace_id:workspaceId,session_id:session.id}));}catch(error){}window.refreshWorkspaceTodos?.(true);$('#runtimeStatus').textContent=opened.status;if($('#agentFeed').workspaceFollow)$('#agentFeed').workspaceFollow.following=true;$('#agentFeed').messageSnapshot=null;$('#agentFeed').replaceChildren(textElement('p',session.title));startEvents();syncPermissionPolling();if(window.nativeSession?.active()){void refreshMessages().catch(error=>{if(revision===sessionSelectionRevision&&activeSession?.id===session.id)toast(error.message);});}else{await refreshMessages();}}
Object.assign(copy.en,{repeatMsg:'Repeat',copyMsg:'Copy',editMsg:'Edit',regenerateMsg:'Regenerate (new request)',hideMsg:'Hide from your view',copied:'Copied',copyFailed:'Could not copy',resent:'Message resubmitted'});
Object.assign(copy.ar,{repeatMsg:'إعادة',copyMsg:'نسخ',editMsg:'تعديل',regenerateMsg:'إعادة التوليد بطلب جديد',hideMsg:'إخفاء من واجهتك',copied:'تم النسخ',copyFailed:'تعذر النسخ',resent:'أُعيد إرسال الرسالة'});
function feedAction(kind,text,attachments=[]){const icons={"repeat":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/></svg>","regenerate":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/></svg>","copy":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\"/><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\"/></svg>","edit":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7\"/><path d=\"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z\"/></svg>","hide":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49\"/><path d=\"M14.084 14.158a3 3 0 0 1-4.242-4.242\"/><path d=\"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143\"/><path d=\"m2 2 20 20\"/></svg>"};const label=t({repeat:'repeatMsg',regenerate:'regenerateMsg',copy:'copyMsg',edit:'editMsg',hide:'hideMsg'}[kind]);const b=document.createElement('button');b.type='button';b.className='icon-btn';b.innerHTML=icons[kind];b.querySelector('svg')?.setAttribute('aria-hidden','true');b.title=label;b.setAttribute('aria-label',label);b.onclick=async()=>{if(kind==='repeat'||kind==='regenerate'){if(window.workspaceSubmissionBlocked?.())return;window.restoreComposerAttachments?.(attachments);$('#promptInput').value=text;window.resizeWorkspaceComposer?.();$('#promptForm').requestSubmit();}else if(kind==='edit'){window.restoreComposerAttachments?.(attachments);$('#promptInput').value=text;window.resizeWorkspaceComposer?.();$('#promptInput').focus();try{$('#promptInput').setSelectionRange(text.length,text.length)}catch(error){}}else{try{await navigator.clipboard.writeText(text);toast(t('copied'))}catch(error){try{const area=document.createElement('textarea');area.value=text;document.body.append(area);area.select();const copied=document.execCommand('copy');area.remove();if(!copied)throw Error('Clipboard unavailable');toast(t('copied'))}catch(fallbackError){toast(t('copyFailed'))}}}};return b;}
// Copy rendered replies as both HTML and Markdown. No executable markup,
// buttons, hidden metadata, application URLs or workspace DOM attributes.
function responseClipboardHtml(content){
 const root=document.createElement('div');
 const direction=content?.dir==='rtl'||content?.dir==='ltr'?content.dir:'auto';
 root.dir=direction;
 root.style.cssText='font-family:Arial,sans-serif;font-size:11pt;line-height:1.5;color:#222;';
 const styles={TABLE:'border-collapse:collapse;width:100%;margin:8px 0;',TH:'border:1px solid #b9c0c8;padding:6px;text-align:start;background:#f1f3f5;font-weight:bold;',TD:'border:1px solid #b9c0c8;padding:6px;text-align:start;',PRE:'white-space:pre-wrap;direction:ltr;background:#f5f5f5;padding:10px;',CODE:'font-family:Consolas,monospace;',P:'margin:6px 0;white-space:pre-wrap;',BLOCKQUOTE:'border-inline-start:3px solid #aaa;padding-inline-start:10px;',H1:'font-size:18pt;',H2:'font-size:16pt;',H3:'font-size:14pt;',H4:'font-size:12pt;'};
 const allowed=new Set(['DIV','SECTION','P','H1','H2','H3','H4','H5','H6','STRONG','B','EM','I','U','S','UL','OL','LI','TABLE','THEAD','TBODY','TFOOT','TR','TH','TD','PRE','CODE','BLOCKQUOTE','HR','BR','SPAN','DETAILS']);
 function append(source,target){
  if(source.nodeType===3){target.append(document.createTextNode(source.textContent||''));return;}
  if(source.nodeType!==1||!allowed.has(source.tagName))return;
  if(source.matches('.message-code-header,.assistant-fold-control,.feed-actions,[aria-hidden="true"]'))return;
  const out=document.createElement(source.tagName==='DETAILS'?'div':source.tagName.toLowerCase());
  if(styles[source.tagName])out.style.cssText=styles[source.tagName];
  if(['rtl','ltr','auto'].includes(source.dir))out.dir=source.dir;
  if(['TD','TH'].includes(source.tagName))for(const attr of ['colspan','rowspan']){const value=Number(source.getAttribute(attr));if(Number.isInteger(value)&&value>1&&value<=20)out.setAttribute(attr,String(value));}
  for(const child of source.childNodes)append(child,out);
  target.append(out);
 }
 for(const child of content?.childNodes||[])append(child,root);
 return root.outerHTML;
}
async function copyFormattedResponse(text,content){
 const plain=String(text||''),html=responseClipboardHtml(content);
 try{
  if(typeof ClipboardItem==='undefined'||!navigator.clipboard?.write)throw Error('Rich clipboard unsupported');
  await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([html],{type:'text/html'}),'text/plain':new Blob([plain],{type:'text/plain'})})]);
  toast(lang==='ar'?'تم نسخ الرد بالتنسيق':'Copied formatted response');return;
 }catch(error){
  // Older browsers: populate both MIME types in the actual copy event.
  const area=document.createElement('textarea');area.value=plain;area.style.position='fixed';area.style.opacity='0';
  const focused=document.activeElement;let rich=false;
  const onCopy=event=>{if(!event.clipboardData)return;event.clipboardData.setData('text/html',html);event.clipboardData.setData('text/plain',plain);event.preventDefault();rich=true;};
  try{
   document.body.append(area);area.select();document.addEventListener('copy',onCopy);
   if(document.execCommand('copy')&&rich){toast(lang==='ar'?'تم نسخ الرد بالتنسيق':'Copied formatted response');return;}
  }catch{}finally{document.removeEventListener('copy',onCopy);area.remove();focused?.focus?.();}
  try{await navigator.clipboard.writeText(plain);toast(lang==='ar'?'تم نسخ Markdown فقط؛ المتصفح لم يسمح بالتنسيق':'Copied Markdown only; rich clipboard unavailable');}
  catch{toast(t('copyFailed'));}
 }
}
function workspaceLatestControl(feed){
 let button=document.getElementById('workspaceJumpLatest');
 if(!button){
  button=document.createElement('button');
  button.id='workspaceJumpLatest';button.type='button';
  button.className='workspace-jump-latest';
  button.textContent=lang==='ar'?'↓ أحدث رسالة':'↓ Jump to latest';
  button.setAttribute('aria-label',button.textContent);
  button.onclick=()=>{feed.workspaceFollow.following=true;workspaceFollowLatest(feed);};
  feed.parentElement?.append(button);
 }
 if(button.dataset.boundFeed!=='agentFeed'){
  const state=feed.workspaceFollow={following:true,lastTop:feed.scrollTop,frame:null};
  feed.addEventListener('scroll',()=>{
   const near=feed.scrollHeight-feed.clientHeight-feed.scrollTop<110;
   // Layout growth alone must not disable following; intentional upward reading does.
   if(feed.scrollTop<state.lastTop-1)state.following=near;
   else if(near)state.following=true;
   state.lastTop=feed.scrollTop;workspaceLatestVisibility(feed);
  },{passive:true});
  const update=()=>workspaceFollowLatest(feed);
  const sizes=typeof ResizeObserver==='undefined'?null:new ResizeObserver(update);
  sizes?.observe(feed);
  new MutationObserver(()=>{
   sizes?.disconnect();sizes?.observe(feed);
   for(const child of feed.children)sizes?.observe(child);
   update();
  }).observe(feed,{childList:true,subtree:true,characterData:true});
  window.addEventListener('resize',update);
  button.dataset.boundFeed='agentFeed';
 }
 workspaceLatestVisibility(feed);
 return button;
}
function workspaceFollowLatest(feed){
 const state=feed.workspaceFollow;if(!state||state.frame!==null)return;
 state.frame=requestAnimationFrame(()=>{
  state.frame=null;
  if(state.following){feed.scrollTop=feed.scrollHeight;state.lastTop=feed.scrollTop;}
  workspaceLatestVisibility(feed);
 });
}
function workspaceLatestVisibility(feed){
 const button=document.getElementById('workspaceJumpLatest');
 if(!button)return;
 button.textContent=lang==='ar'?'↓ أحدث رسالة':'↓ Jump to latest';
 button.hidden=feed.scrollHeight-feed.clientHeight-feed.scrollTop<110;
}
// Session-scoped Pi tasks: collapsible and pinned above the composer.
let todoLastCheck=0,todoRequest=null,todoSessionKey='',todoEpoch=0;
async function refreshWorkspaceTodos(force=false){
 if(window.nativeSession?.active()&&!force)return;
 const sessionId=activeSession?.id,ownerId=currentUser?.id;
 let panel=document.getElementById('workspaceTodoPanel');
 if(!panel){
  panel=document.createElement('details');panel.id='workspaceTodoPanel';panel.className='workspace-todo-panel';panel.hidden=true;
  const summary=document.createElement('summary');summary.id='workspaceTodoSummary';panel.append(summary);
  const items=document.createElement('ol');items.id='workspaceTodoItems';panel.append(items);
  const note=document.createElement('p');note.id='workspaceTodoNote';note.className='activity-stage';panel.append(note);
  const resume=document.createElement('button');resume.id='workspaceTodoContinue';resume.type='button';resume.className='button ghost small';panel.append(resume);
  const form=document.getElementById('promptForm');form?.parentElement?.insertBefore(panel,form);
 }
 const key=String(ownerId||'')+':'+String(sessionId||'');
 if(key!==todoSessionKey){todoSessionKey=key;todoEpoch++;todoLastCheck=0;panel.hidden=true;panel.open=false;panel.querySelector('ol')?.replaceChildren();}
 if(!sessionId||!ownerId)return;
 if(!force&&Date.now()-todoLastCheck<8000)return;
 if(todoRequest?.key===key&&todoRequest.epoch===todoEpoch)return;
 const token={key,epoch:todoEpoch};todoLastCheck=Date.now();todoRequest=token;
 try{
  const data=await api('/api/sessions/'+encodeURIComponent(sessionId)+'/todos');
  if(todoSessionKey!==key||todoEpoch!==token.epoch||activeSession?.id!==sessionId||currentUser?.id!==ownerId)return;
  const rows=Array.isArray(data.items)?data.items:[];
  const pending=rows.filter(x=>x.status==='pending'||x.status==='in_progress');
  const live=location.hostname==='opencode-gateway.codes';
  const visible=live?rows.filter(x=>!['completed','cancelled'].includes(x.status)):rows;
  const firstAppearance=panel.hidden;
  panel.hidden=!data.supported||!visible.length;
  if(panel.hidden){panel.querySelector('ol')?.replaceChildren();return;}
  if(firstAppearance)panel.open=true;
  const finished=rows.filter(x=>x.status==='completed').length;
  const verified=data.source==='pi-tool';
  panel.querySelector('summary').textContent=
   (verified?(lang==='ar'?'مهام Pi الفعلية':'Pi tasks'):(lang==='ar'?'خطة Pi المكتوبة':'Pi plan checklist'))+
   ' · '+finished+'/'+rows.length+' '+(verified?(lang==='ar'?'مكتمل':'completed'):(lang==='ar'?'مُعلّم كمكتمل':'marked complete'));
  const list=panel.querySelector('ol');list.replaceChildren();
  const note=panel.querySelector('#workspaceTodoNote'),resume=panel.querySelector('#workspaceTodoContinue');
  const running=['submitted','waiting_approval','running','analyzing','reading_files','editing','running_command','running_tests'].includes(activeSession?.execution_status);
  if(note)note.textContent=pending.length?(running?(lang==='ar'?'المهام المفتوحة تُتابع أثناء التنفيذ؛ لا تعتبر مكتملة قبل تسجيل نتيجتها.':'Open tasks are tracked during execution; completion requires a recorded result.'):(lang==='ar'?'انتهى التشغيل وتوجد مهام لم يؤكد النموذج إكمالها. راجعها أو اطلب استكمالها.':'The run ended with tasks not confirmed complete. Review or request continuation.')):(lang==='ar'?'جميع المهام مسجلة كمكتملة أو ملغاة.':'All tasks are recorded as completed or cancelled.');
  if(resume){
   resume.hidden=!verified||!pending.length||running;
   resume.textContent=lang==='ar'?'استكمال المهام المعلقة':'Continue pending tasks';
   resume.onclick=async()=>{
    if(resume.disabled||activeSession?.id!==sessionId||currentUser?.id!==ownerId||window.workspaceSubmissionBlocked?.())return;
    const text=lang==='ar'?'راجع قائمة مهام Pi الحالية باستخدام todo. استكمل المهام المعلقة فقط بعد التحقق من نتائجها السابقة، وحدّث حالة كل مهمة بناءً على التنفيذ الفعلي، واذكر أي عائق دون تكرار عمل منجز أو تجاوز الموافقات.':'Review the current Pi todo list. Continue only pending tasks after checking previous results; update their actual status and report blockers without repeating completed work or bypassing approvals.';
    resume.disabled=true;
    try{
      if(typeof window.submitPendingPiTodos!=='function')throw Error(lang==='ar'?'مسار الإرسال غير متاح.':'Submission route unavailable.');
      await window.submitPendingPiTodos({owner:ownerId,sessionId,text});
    }catch(error){if(activeSession?.id===sessionId&&currentUser?.id===ownerId)toast(error.message);}
    finally{resume.disabled=false;}
   };
  }
  for(const item of visible){
   const li=document.createElement('li');li.textContent=item.content;li.className='todo-'+item.status;const state=document.createElement('small');state.textContent=' · '+({pending:lang==='ar'?'بانتظار التنفيذ':'Pending',in_progress:lang==='ar'?'قيد التنفيذ':'In progress',completed:lang==='ar'?'مكتمل':'Completed',cancelled:lang==='ar'?'أُلغي':'Cancelled'}[item.status]||'');li.append(state);
   list.append(li);
  }
 }catch(error){/* Keep the composer responsive when optional task discovery fails. */}
 finally{if(todoRequest===token)todoRequest=null;}
}
// Keep selections while Pi history refreshes a message; never persist free text.
const piChoiceDrafts=new Map();
function renderPiOptionCards(host,answer,messageId){
 const text=String(answer||"");
 if(!text||text.length>24000)return;
 const lines=text.split(/\r?\n/),topics=[];
 let nativeOptions=null,question='';
 let structured=null;
 for(const candidate of text.matchAll(/\x60{3}(?:pi[_-]choices|json)(?:[^\r\n]*)\r?\n([\s\S]*?)\x60{3}/gi)){
  try{
   const data=JSON.parse(candidate[1].trim());
   if(!Array.isArray(data.options)||data.options.length<2)continue;
   const parsed=data.options.slice(0,6).map(item=>({
    title:String(item.title||item.label||'').trim().slice(0,110),
    description:String(item.description||item.reason||'').trim().slice(0,180),
    recommended:item.recommended===true,
    value:String(item.value||item.title||item.label||'').trim().slice(0,220)
   })).filter(item=>item.title&&item.value);
   if(parsed.length<2)continue;
   nativeOptions=parsed;question=String(data.question||'').trim().slice(0,300);
   structured=candidate;break;
  }catch{/* Ignore unrelated/invalid JSON: never make up selectable options. */}
 }
 for(let i=0;i<lines.length;i++){
  const m=lines[i].match(/^\s*#{2,6}\s+(?:\*\*)?(\d+)[.)]\s+(.+?)\s*$/);
  if(m&&topics.length<10)topics.push({start:i,title:m[2].replace(/\*\*/g,"").trim().slice(0,110)});
 }
 if((!nativeOptions||nativeOptions.length<2)&&
   (topics.length<2||topics.length>6||
    !/(languages|frameworks|technologies|best for|recommended|لغات|تقنيات|خيارات|الأفضل)/i.test(text.slice(0,1000))))return;
 const options=nativeOptions?.length>=2?nativeOptions:topics.map((item,index)=>{
  const body=lines.slice(item.start+1,topics[index+1]?.start||lines.length).join("\n");
  const best=body.match(/(?:\*\*)?(?:Best for|الأفضل لـ|مناسب لـ)\s*:?\s*(?:\*\*)?\s*([^\n]+)/i)?.[1]?.replace(/\*\*/g,"").trim();
  const description=body.split("\n").find(x=>/^\s*[-*•]\s+/.test(x))||'';
  return {title:item.title,value:item.title,description:(best||description).replace(/^\s*[-*•]\s*/,"").replace(/\*\*/g,"").trim().slice(0,180),
   recommended:/موصى|recommended/i.test(item.title)};
 });
 const account=currentUser?.id,sessionId=activeSession?.id;
 const key=account&&sessionId&&messageId?
  String(account)+':'+String(sessionId)+':'+String(messageId):'';
 const storeKey=key?'og-pi-choice:'+key:'';
 let savedStatus='';
 if(storeKey)try{savedStatus=sessionStorage.getItem(storeKey)||'';}catch{}
 if(savedStatus==='cancelled')return;
 const previous=key?piChoiceDrafts.get(key):null;
 const initial=previous?.selected??String(Math.max(0,options.findIndex(option=>option.recommended)));
 const panel=document.createElement('section');panel.className='pi-option-choices pi-choice-table-panel';
 const header=document.createElement('div');header.className='pi-option-header';
 const title=document.createElement('strong');
 title.textContent=question||(lang==='ar'?'أي خيار تفضّل؟':'Which option would you prefer?');
 const description=document.createElement('small');
 description.textContent=lang==='ar'?'اختر أحد الخيارات أو اكتب فكرتك، ثم اضغط متابعة.':
  'Select an option or write your own idea, then Continue.';
 header.append(title,description);panel.append(header);
 const scroll=document.createElement('div');scroll.className='pi-choice-table-scroll';
 const table=document.createElement('table');table.className='pi-choice-table';
 const thead=document.createElement('thead'),heading=document.createElement('tr');
 for(const label of (lang==='ar'?['اختيار','الحل المقترح','الشرح / التوصية']:
   ['Select','Suggested approach','Explanation / recommendation'])){
  const th=document.createElement('th');th.scope='col';th.textContent=label;heading.append(th);
 }
 thead.append(heading);table.append(thead);
 const tbody=document.createElement('tbody');
 const group='pi-option-'+crypto.randomUUID(),radios=[];
 const recommendedIndex=options.findIndex(option=>option.recommended);
 const draft=key?previous||{}:{};
 const save=()=>{
  if(!key)return;
  if(piChoiceDrafts.size>150)piChoiceDrafts.delete(piChoiceDrafts.keys().next().value);
  piChoiceDrafts.set(key,{selected:radios.find(x=>x.checked)?.value||'',
   idea:customText.value});
 };
 const status=document.createElement('p');status.className='pi-choice-status';
 status.setAttribute('role','status');
 function update(){
  const custom=radios.find(r=>r.value==='custom')?.checked===true;
  customArea.hidden=!custom;
  for(const row of tbody.children)row.classList.toggle('selected',row.querySelector('input[type=radio]')?.checked===true);
  continueButton.disabled=savedStatus==='requested'||(custom&&!customText.value.trim())||!radios.some(r=>r.checked);
  if(savedStatus!=='requested')status.textContent='';
  save();
 }
 options.forEach((item,index)=>{
  const row=document.createElement('tr');row.className='pi-choice-row';
  const selectCell=document.createElement('td'),radio=document.createElement('input');
  radio.type='radio';radio.name=group;radio.value=String(index);
  radio.id=group+'-'+index;radio.checked=initial===String(index);
  radio.setAttribute('aria-label',item.title);
  radio.onchange=update;selectCell.append(radio);radios.push(radio);
  const name=document.createElement('td'),label=document.createElement('label');
  label.htmlFor=radio.id;label.textContent=item.title;name.append(label);
  if(index===recommendedIndex){
   const flag=document.createElement('span');flag.className='pi-choice-recommended';
   flag.textContent=lang==='ar'?'موصى به من Pi':'Pi recommends';name.append(flag);
  }
  const why=document.createElement('td');why.textContent=item.description;
  row.append(selectCell,name,why);
  row.onclick=event=>{if(event.target===radio)return;radio.checked=true;update();};
  tbody.append(row);
 });
 const customRow=document.createElement('tr');customRow.className='pi-choice-row pi-choice-custom-row';
 const customRadio=document.createElement('input');customRadio.type='radio';customRadio.name=group;
 customRadio.value='custom';customRadio.id=group+'-custom';
 customRadio.checked=initial==='custom';customRadio.onchange=update;radios.push(customRadio);
 const customSelect=document.createElement('td');customSelect.append(customRadio);
 const customName=document.createElement('td'),customLabel=document.createElement('label');
 customLabel.htmlFor=customRadio.id;customLabel.textContent=lang==='ar'?'اقتراحي الخاص':'Your own idea';
 customName.append(customLabel);
 const customHelp=document.createElement('td');
 customHelp.textContent=lang==='ar'?'أريد استخدام فكرة أو تقنية أخرى':'Suggest a different approach';
 customRow.append(customSelect,customName,customHelp);
 customRow.onclick=event=>{if(event.target===customRadio)return;customRadio.checked=true;update();};
 tbody.append(customRow);table.append(tbody);scroll.append(table);panel.append(scroll);
 const customArea=document.createElement('div');customArea.className='pi-choice-custom';
 const customText=document.createElement('textarea');customText.rows=2;customText.maxLength=2000;
 customText.placeholder=lang==='ar'?'اكتب رأيك أو فكرتك أو التقنية التي تفضلها...':
  'Write your preferred idea, technology, or approach...';
 customText.setAttribute('aria-label',lang==='ar'?'اقتراحي الخاص':'Your own idea');
 customText.value=draft.idea||'';
 customText.oninput=update;customArea.append(customText);panel.append(customArea);
 const actions=document.createElement('div');actions.className='pi-choice-actions';
 const cancelButton=document.createElement('button');cancelButton.type='button';
 cancelButton.className='button ghost small';cancelButton.textContent=lang==='ar'?'إلغاء':'Cancel';
 const continueButton=document.createElement('button');continueButton.type='button';
 continueButton.className='button small';continueButton.textContent=lang==='ar'?'متابعة':'Continue';
 cancelButton.onclick=()=>{
  if(storeKey)try{sessionStorage.setItem(storeKey,'cancelled');}catch{}
  if(key)piChoiceDrafts.delete(key);
  panel.hidden=true;
 };
 let requestPending=false;
 continueButton.onclick=async()=>{
  if(requestPending||savedStatus==='requested')return;
  const checked=radios.find(r=>r.checked);
  if(!checked)return;
  const custom=checked.value==='custom',value=custom?customText.value.trim():options[Number(checked.value)]?.value;
  if(!value){status.textContent=lang==='ar'?'اكتب اقتراحك أولًا.':'Write your idea first.';return;}
  // This is a new USER turn in the SAME Pi session. It must resume the
  // conversation, not merely fill the composer or acknowledge the choice.
  const prompt=custom?
   (lang==='ar'?'هذا اقتراحي الخاص: ':'My own idea is: ')+value+
     (lang==='ar'?'\nتابع الطلب السابق وفق هذا الاقتراح، مع احترام تعليماتي.':
     '\nContinue the previous request using my idea and existing constraints.'):
   (lang==='ar'?'أختار الحل التالي من توصياتك: ':'I choose this option from your recommendations: ')+value+
     (lang==='ar'?'\nتابع الطلب السابق وفق هذا الخيار، مع احترام تعليماتي.':
     '\nContinue the previous request using this option and existing constraints.');
  requestPending=true;continueButton.disabled=true;cancelButton.disabled=true;
  status.textContent=lang==='ar'?'جارٍ إرسال اختيارك إلى Pi...':'Sending your selection to Pi...';
  let result;
  try{result=await window.submitWorkspacePiChoice?.({owner:account,sessionId,text:prompt});}
  catch(error){result={accepted:false,reason:error.message};}
  requestPending=false;
  if(result?.accepted===true){
   savedStatus='requested';
   if(storeKey)try{sessionStorage.setItem(storeKey,'requested');}catch{}
   if(key)piChoiceDrafts.delete(key);
   for(const radio of radios)radio.disabled=true;
   customText.disabled=true;cancelButton.disabled=true;continueButton.disabled=true;
   status.textContent=result.queued?
    (lang==='ar'?'أُضيف اختيارك إلى طابور Pi داخل المحادثة نفسها. لم يكتمل الرد بعد.':
      'Pi queued your choice in the same conversation. The model reply is still pending.'):
    (lang==='ar'?'استلم Pi اختيارك في الجلسة نفسها. ننتظر الآن الرد الفعلي من النموذج.':
      'Pi accepted your choice in this session. Waiting for the actual model reply.');
   return;
  }
  if(result?.uncertain){
   // An uncertain receipt must NOT be resent blindly: Pi may already have it.
   continueButton.disabled=true;cancelButton.disabled=false;
   status.textContent=(result.reason||'')+(lang==='ar'?
    ' — تحقق من الاستلام باستخدام استعادة الجلسة قبل إعادة المحاولة.':
    ' — Recover the Pi session receipt before trying again.');
   return;
  }
  cancelButton.disabled=false;continueButton.disabled=false;
  status.textContent=result?.reason||(lang==='ar'?
   'لم يؤكد Pi استلام الاختيار؛ يمكنك المحاولة مجددًا.':
   'Pi did not confirm receipt. You can retry.');
 };
 actions.append(cancelButton,continueButton);panel.append(actions,status);
 if(savedStatus==='requested'){
  for(const radio of radios)radio.disabled=true;
  customText.disabled=true;cancelButton.disabled=true;continueButton.disabled=true;
  status.textContent=lang==='ar'?'تم إرسال الاختيار سابقًا إلى Pi. تحقق من رد المحادثة أو من نشاط الأدوات.':'The choice was previously submitted to Pi. Check the reply or tool activity.';
 }else update();
 if(structured&&host.firstChild){
   // Avoid repeating Pi's long comparison prose above the compact table.
   // Keep all original words accessible without modifying the saved message.
   const full=document.createElement('details');full.className='pi-choice-explanation';
   const summary=document.createElement('summary');
   summary.textContent=lang==='ar'?'عرض شرح Pi الكامل':'Show full Pi explanation';
   full.append(summary);
   while(host.firstChild)full.append(host.firstChild);
   host.append(panel,full);
 }else host.append(panel);
}
// A deliberately small, text-only Markdown subset. Never interpret Agent HTML.
function splitPiPlan(value){
 const plans=[];
 const text=String(value||'').replace(/<pi-budget-plan>[\s\S]*?(?:<\/pi-budget-plan>|$)/gi,block=>{
  const complete=block.match(/^<pi-budget-plan>\s*([\s\S]*?)\s*<\/pi-budget-plan>$/i);
  if(complete)try{
   const plan=JSON.parse(complete[1]);
   if(typeof plan?.summary==='string'&&Array.isArray(plan.files))plans.push(plan);
  }catch{/* Ignore invalid internal plan metadata. */}
  return '';
 });
 return {text,plans};
}
function visiblePiStreamText(value){
 let {text}=splitPiPlan(value);
 text=text.replace(/(^|\n)[ \t]*\x60{3,}(?:pi[_-]choices|json)[^\r\n]*(?:\r?\n|$)[\s\S]*?(?:\r?\n[ \t]*\x60{3,}(?=\s|$)|$)/gi,'$1');
 const fenceTail=text.match(/(?:^|\n)[ \t]*(`{1,3}[a-z_-]*)$/i);
 if(fenceTail&&['```json','```pi_choices','```pi-choices'].some(marker=>marker.startsWith(fenceTail[1].toLowerCase())))
  text=text.slice(0,fenceTail.index);
 const tail=text.lastIndexOf('<');
 if(tail>=0&&'<pi-budget-plan>'.startsWith(text.slice(tail).toLowerCase()))text=text.slice(0,tail);
 return text;
}
function renderPiPlan(host,plan){
 const section=document.createElement('section');section.className='message-table-wrap';
 section.append(textElement('h3',lang==='ar'?'خطة العمل المقترحة':'Proposed plan'));
 if(plan.summary.trim())section.append(textElement('p',plan.summary.trim()));
 const files=plan.files.slice(0,80).map(file=>typeof file==='string'?file:file?.path)
  .filter(path=>typeof path==='string'&&path.trim());
 if(files.length){
  const table=document.createElement('table'),head=document.createElement('thead'),body=document.createElement('tbody');
  const title=document.createElement('tr'),cell=textElement('th',lang==='ar'?'الملفات المقترحة':'Proposed files');
  cell.scope='col';title.append(cell);head.append(title);
  for(const file of files){const row=document.createElement('tr');row.append(textElement('td',file));body.append(row);}
  table.append(head,body);section.append(table);
 }
 host.append(section);
}
function renderAgentText(host,value,messageId){
 host.replaceChildren();host.classList.add('message-rich');host.dir='auto';
 // Present paths relative to the verified selected project's root.
 // Keep the stored Pi message and clipboard text unchanged.
 const root=activeSession?.native_directory;
 if(typeof root==='string'&&root.startsWith('/')&&root.length>10){
   value=String(value).split(root.replace(/\/$/,'')+'/').join('./');
 }
 function inline(node,text){
  let at=0;const tokens=/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
  for(const match of text.matchAll(tokens)){
   node.append(document.createTextNode(text.slice(at,match.index)));
   const code=match[0].startsWith('`'),bold=match[0].startsWith('**'),part=document.createElement(code?'code':bold?'strong':'em');
   part.textContent=match[0].slice(bold?2:1,bold?-2:-1);node.append(part);at=match.index+match[0].length;
  }
  node.append(document.createTextNode(text.slice(at)));
 }
 const {text,plans}=splitPiPlan(value);
 const lines=text.split('\n');let paragraph=[],list=null;
 const cells=line=>{
  const result=[];let text='',code=false,escaped=false;
  for(const char of line.trim()){
   if(escaped){text+=(char==='|'||char==='\\'||char==='`'?'':'\\')+char;escaped=false;continue;}if(char==='\\'){escaped=true;continue;}if(char==='`')code=!code;
   if(char==='|'&&!code){result.push(text.trim());text='';}else text+=char;
  }if(escaped)text+='\\';result.push(text.trim());
  if(result[0]==='')result.shift();if(result.at(-1)==='')result.pop();return result;
 };
 const flush=()=>{if(paragraph.length){const p=document.createElement('p');inline(p,paragraph.join('\n'));host.append(p);paragraph=[];}list=null;};
 for(let i=0;i<lines.length;i++){
  const fence=lines[i].match(/^\s{0,3}(`{3,}|~{3,})([^`]*)$/);
  if(fence){flush();const body=[],marker=fence[1][0],length=fence[1].length;
   while(++i<lines.length){const end=lines[i].trim();if(end.length>=length&&[...end].every(c=>c===marker))break;body.push(lines[i]);}
   const block=textElement('section','','message-code-block'),header=textElement('div','','message-code-header'),pre=document.createElement('pre'),code=document.createElement('code');
   const language=fence[2].trim().split(/\s/)[0].slice(0,40)||'text';
   if(/^pi[_-]choices$/i.test(language))continue;
   if(/^json$/i.test(language)&&/^\s*\{\s*"(?:question|options)"\s*:/.test(body.join('\n')))continue;
   if(/^json$/i.test(language)){
    try{
     const value=JSON.parse(body.join('\n'));
     if(Array.isArray(value?.options)&&value.options.length>=2&&
        value.options.every(x=>typeof x?.title==='string'||typeof x?.label==='string'))
       continue; // Pi's table metadata is not prose or an exposed script.
    }catch{/* Ordinary JSON code stays available if it is not a choice block. */}
   }
   header.append(textElement('span',language),feedAction('copy',body.join('\n')));
   code.textContent=body.join('\n');pre.dir='ltr';pre.append(code);block.append(header,pre);
   if(body.length>30){
    const folded=document.createElement('details');folded.className='message-code-folded';
    const summary=document.createElement('summary');
    summary.textContent=lang==='ar'?'عرض الكود التفصيلي ('+body.length+' سطرًا)':'Show code ('+body.length+' lines)';
    folded.append(summary,block);host.append(folded);
   }else host.append(block);
   continue;
  }
  if(!lines[i].trim()){flush();continue;}
  if(/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(lines[i])){flush();host.append(document.createElement('hr'));continue;}
  const quote=lines[i].match(/^\s{0,3}>\s?(.*)$/);if(quote){flush();const block=document.createElement('blockquote');inline(block,quote[1]);host.append(block);continue;}
  if(lines[i].includes('|')&&i+1<lines.length){
   const header=cells(lines[i]),separator=cells(lines[i+1]);
   if(header.length>1&&header.length<=20&&separator.length===header.length&&separator.every(cell=>/^:?-{3,}:?$/.test(cell))){
    flush();const wrap=document.createElement('div'),table=document.createElement('table'),head=document.createElement('thead'),body=document.createElement('tbody');
    wrap.className='message-table-wrap';wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',typeof lang!=='undefined'&&lang==='ar'?'جدول الرد':'Response table');
    const row=document.createElement('tr');for(const cell of header){const th=document.createElement('th');th.scope='col';inline(th,cell);row.append(th);}head.append(row);i++;
    while(i+1<lines.length&&lines[i+1].trim()&&lines[i+1].includes('|')){
     const values=cells(lines[i+1]);if(values.length!==header.length)break;i++;const tr=document.createElement('tr');
     for(const cell of values){const td=document.createElement('td');inline(td,cell);tr.append(td);}body.append(tr);
    }table.append(head,body);wrap.append(table);host.append(wrap);continue;
   }
  }
  const heading=lines[i].match(/^(#{1,6})\s+(.+)$/),item=lines[i].match(/^\s*(?:([-+*])|\d+[.)])\s+(.+)$/);
  if(heading){flush();const h=document.createElement('h'+Math.min(heading[1].length+1,6));inline(h,heading[2]);host.append(h);}
  else if(item){const tag=item[1]?'ul':'ol';if(!list||list.tagName.toLowerCase()!==tag){flush();list=document.createElement(tag);host.append(list);}const li=document.createElement('li');inline(li,item[2]);list.append(li);}
  else{if(list)flush();paragraph.push(lines[i]);}
 }
 flush();
 for(const plan of plans)renderPiPlan(host,plan);
 renderPiOptionCards(host,text,messageId);
}
function compactNativeToolMessages(rows){
 // Fold adjacent tool-only assistant records into a single visual activity
 // card. Keep the original SDK history, tool calls and chronological order.
 const visible=[],buffer=[];
 const flush=()=>{
  if(!buffer.length)return;
  visible.push({...buffer[0],id:"pi-tools-"+buffer[0].id,
    text:"",activity:buffer.flatMap(m=>Array.isArray(m.activity)?m.activity:[])});
  buffer.length=0;
 };
 for(const row of rows){
  if(row?.role==="assistant"&&!String(row.text||"").trim()&&
     Array.isArray(row.activity)&&row.activity.length){
    buffer.push(row);continue;
  }
  flush();visible.push(row);
 }
 flush();return visible;
}
function workspaceMessagePresentation(row,latest,status){
 const hasText=Boolean(row.text?.trim()),activity=(row.activity||[]).filter(item=>!['todowrite','todoread'].includes(item.tool));
 if(row.role!=='assistant'||hasText)return {hasText,activity,omit:false,feedback:false};
 const state=status==='waiting_approval'?'waiting_approval':status==='failed'||row.state==='failed'?'failed':status==='cancelled'||row.state==='cancelled'?'cancelled':status==='submitted'?'working':row.state==='working'&&latest?'working':'completed';
 return {hasText,activity,state,omit:!latest&&state==='completed'&&!activity.length,feedback:latest||state!=='completed'};
}
function foldLongUserMessage(node,content,text,expanded=false){
 if(text.length<=600&&text.split('\n').length<=7)return;
 const fold=document.createElement('details');fold.className='user-message-fold';fold.open=expanded;
 const summary=document.createElement('summary');
 const preview=textElement('span',Array.from(text).slice(0,360).join('').trimEnd()+'…','user-message-preview');
 const more=textElement('span',lang==='ar'?'عرض المزيد':'Show more','user-message-more');
 const less=textElement('span',lang==='ar'?'عرض أقل':'Show less','user-message-less');
 summary.append(preview,more,less);node.replaceChild(fold,content);fold.append(summary,content);
}
function foldLongAssistantMessage(node,content,text,expanded=false){
 if(text.length<4000&&text.split('\n').length<55)return;
 const control=textElement('button','','button ghost small assistant-fold-control');control.type='button';
 content.id='answer-'+(node.dataset.messageId||crypto.randomUUID());control.setAttribute('aria-controls',content.id);
 const apply=()=>{node.dataset.answerExpanded=String(expanded);content.classList.toggle('assistant-collapsed',!expanded);control.setAttribute('aria-expanded',String(expanded));control.textContent=lang==='ar'?(expanded?'طي الرد':'عرض الرد كاملًا'):(expanded?'Collapse response':'Expand full response');};
 control.onclick=()=>{expanded=!expanded;apply();};apply();content.after(control);
}
async function refreshMessages(){
 if(!activeSession)return;
 const sessionId=activeSession.id,owner=currentUser?.id,revision=++messageRenderRevision;
 try{
  const rows=await api(`/api/sessions/${sessionId}/messages`);
  if(revision!==messageRenderRevision||activeSession?.id!==sessionId||currentUser?.id!==owner)return;
  const feed=$('#agentFeed');
  const snapshot=JSON.stringify([owner,sessionId,lang,activeSession.execution_status,rows]);
  if(feed.messageSnapshot===snapshot){window.renderActivitySummary?.(rows);return;}
  workspaceLatestControl(feed);const followingLatest=feed.workspaceFollow.following;const previousOffset=feed.scrollTop;const expandedUserMessages=new Set([...feed.querySelectorAll('.user-message-fold[open]')].map(el=>el.closest('[data-message-id]')?.dataset.messageId).filter(Boolean));
  const nativeIncremental=window.nativeSession?.active(),renderKey=JSON.stringify([owner,sessionId,lang]);
  if(!nativeIncremental||feed.nativeRenderKey!==renderKey){feed.replaceChildren();feed.nativeNodes=new Map();feed.nativeRenderKey=renderKey;}
  const nextNodes=[],seen=new Set();let previousPrompt='',previousAttachments=[];
  let hiddenIds=new Set();
  if(nativeIncremental){try{hiddenIds=new Set(JSON.parse(localStorage.getItem('og-hidden-messages:'+owner+':'+sessionId)||'[]'));}catch{}}
  const displayRows=nativeIncremental?compactNativeToolMessages(rows):rows;
  const latestAssistant=displayRows.filter(row=>row.role==='assistant').at(-1);
  // Native Pi may add a tool-only/empty assistant record after a real answer.
  // It must never turn an answered user turn into a false "no reply" failure.
  const lastUserIndex=displayRows.findLastIndex(row=>row.role==='user');
  const currentTurnHasText=displayRows.slice(lastUserIndex+1).some(row=>
    row.role==='assistant'&&Boolean(String(row.text||'').trim()));
  const finalMessage=displayRows.at(-1),submission=$('#submissionStatus');
  const waitingForProvider=lang==='ar'?'استلم Pi الطلب؛ جارٍ انتظار رد المزوّد.':
    'Pi received the request; awaiting provider response.';
  if(nativeIncremental&&lastUserIndex>=0&&finalMessage?.role==='assistant'&&
     finalMessage.state==='failed'&&submission?.textContent===waitingForProvider){
    submission.dataset.piProviderError='history';
    submission.textContent=finalMessage.text||(lang==='ar'?'فشل الطلب لدى المزوّد.':'Provider request failed.');
  }
  for(const row of displayRows){
   if(row.id&&seen.has(row.id))continue;if(row.id)seen.add(row.id);
   if(row.role==='user'){previousPrompt=row.text;const boundary='\n\nUser goal:\n';if(/^\[PI_BUDGET_ANALYSIS_V1:[a-f0-9]{64}\]/.test(previousPrompt||'')&&previousPrompt.includes(boundary))previousPrompt=previousPrompt.slice(previousPrompt.indexOf(boundary)+boundary.length);previousAttachments=row.attachments||[];}
   const latest=row===latestAssistant,presentation=workspaceMessagePresentation(row,latest,latest?activeSession.execution_status:null);
   if(latest&&currentTurnHasText&&presentation.state==='completed'&&!presentation.activity.length&&!presentation.hasText)
     continue; // Do not append an empty final bubble after a real answer.
   if(presentation.omit||hiddenIds.has(row.id))continue;
   const nodeSignature=JSON.stringify([row,presentation,previousPrompt,previousAttachments,window.workspaceSubmissionBlocked?.()||false]);
   const cached=nativeIncremental&&feed.nativeNodes.get(row.id);
   if(cached?.signature===nodeSignature){nextNodes.push(cached.node);continue;}
   const node=document.createElement('article');node.className=row.role==='user'?'user-bubble':'agent-response';node.dir='auto';node.tabIndex=0;
   const avatar=textElement('span','','message-avatar');avatar.setAttribute('aria-hidden','true');
   if(row.role==='user')avatar.textContent=Array.from(currentUser?.full_name||currentUser?.username||'').at(0)||'·';
   else avatar.innerHTML='<svg viewBox="0 0 16 20"><use href="#icon-opencode"/></svg>';
   node.append(avatar);
   if(row.id)node.dataset.messageId=row.id;
   const hasText=presentation.hasText;
   let shownText=row.text||'';
   if(row.role==='user'&&/^\[PI_BUDGET_ANALYSIS_V1:[a-f0-9]{64}\]/.test(shownText)){
     const boundary='\n\nUser goal:\n',offset=shownText.indexOf(boundary);
     shownText=offset<0?(lang==='ar'?'طلب تحليل المشروع':'Project analysis request'):
       shownText.slice(offset+boundary.length);
   }
   // Place user bubbles by the first strong letter of the actual prompt,
   // never by the interface language or an avatar's initial.
   if(row.role==='user'){
     const first=shownText.match(/\p{L}/u)?.[0]||'';
     const rtl=first?/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(first):lang==='ar';
     node.dir=rtl?'rtl':'ltr';node.dataset.promptDirection=node.dir;
     node.dataset.promptText=shownText;
   }
   const content=textElement('div',shownText,'message-content');content.dir=row.role==='user'?node.dir:'auto';if(row.role==='assistant'&&hasText)renderAgentText(content,shownText,row.id);node.append(content);
   // Never promote a model's textual claim into a verified file operation.
   // Real Pi toolCall/toolResult activity is displayed separately.
   if(nativeIncremental&&row.role==='assistant'&&hasText&&!presentation.activity.length&&
      /(?:successfully (?:wrote|created)|i (?:wrote|created) (?:the )?file|تم (?:إنشاء|كتابة) الملف)/i.test(row.text)){
     const unverified=textElement('small',
       lang==='ar'?'لم يُسجّل Pi تنفيذ أداة لهذه الرسالة؛ تحقق من ملفات المشروع.':
       'No Pi tool execution was recorded for this message. Check the project files.',
       'agent-tool-unverified');
     node.append(unverified);
   }
   if(nativeIncremental&&!hasText)content.hidden=true;
   if(row.role==='assistant'&&hasText)foldLongAssistantMessage(node,content,row.text,cached?.node?.dataset.answerExpanded==='true'||(!cached&&['submitted','waiting_approval'].includes(activeSession.execution_status)));
   if(row.role==='user')foldLongUserMessage(node,content,row.text||'',expandedUserMessages.has(String(row.id)));
   if(row.role==='assistant'&&!hasText&&presentation.feedback){const state=presentation.state;
    const labels={waiting_approval:['Waiting for your approval…','بانتظار موافقتك…'],failed:['The agent could not finish this request. Review the activity below before retrying.','تعذر على الوكيل إكمال الطلب. راجع النشاط أدناه قبل إعادة المحاولة.'],cancelled:['Execution stopped.','تم إيقاف التنفيذ.'],working:['The agent is working…','الوكيل يعمل الآن…'],completed:['Tool step completed.','اكتملت خطوة الأدوات.']};
    if(latest&&state==='completed'&&!currentTurnHasText)labels.completed=['Pi ended this run without a text reply. Check actual tool results and use Recover Conversation before resending.','أنهى Pi التشغيل دون رد نصي. افحص نتائج الأدوات واستخدم «استعادة المحادثة» قبل إعادة إرسال الطلب.'];
    if(Array.isArray(previousAttachments)&&previousAttachments.length){
      labels.failed=[
        'Pi could not complete the file-reading request. Check actual Pi tool results; model or tool support may be unavailable. Do not assume the file was read.',
        'لم يتمكن Pi من إكمال قراءة المرفق. راجع نتائج أدوات Pi الحقيقية؛ قد لا يدعم النموذج أو الأداة هذا النوع. لا تفترض أنه قرأ الملف.'
      ];
      if(latest&&state==='completed'&&!currentTurnHasText)labels.completed=[
        'Pi did not provide a readable response to the attachment. Check the tool results before assuming its contents were inspected.',
        'لم يقدم Pi ردًا مقروءًا على المرفق؛ افحص نتائج الأدوات قبل افتراض أنه فحص المحتوى.'
      ];
    }
    const feedback=textElement('p',labels[state][lang==='ar'?1:0],'agent-progress-note');feedback.setAttribute('role','status');node.append(feedback);
   }if(row.role==='user'&&row.attachments?.length){const attached=textElement('div','','message-attachments');for(const file of row.attachments){const label=textElement('span',file.name+(Number.isFinite(file.size)?' · '+Math.ceil(file.size/1024)+' KB':''));label.dir='auto';attached.append(label);}node.append(attached);}
   window.renderMessageActivity?.(node,presentation.activity);
   if(nativeIncremental&&cached){
    const expansion=new Map([...cached.node.querySelectorAll('[data-activity-id][data-user-open]')].map(item=>[item.dataset.activityId,item.dataset.userOpen]));
    for(const item of node.querySelectorAll('[data-activity-id]'))if(expansion.has(item.dataset.activityId)){item.open=expansion.get(item.dataset.activityId)==='true';item.dataset.userOpen=String(item.open);}
   }
   if(row.role==='assistant')window.renderWorkspaceMessageActions?.(node,row.actions,{owner,sessionId,messageId:row.id});
   if(nativeIncremental){feed.nativeNodes.set(row.id,{signature:nodeSignature,node});nextNodes.push(node);}
   if(row.role==='assistant'&&!hasText){if(!nativeIncremental)feed.append(node);continue;}
   const bar=document.createElement('div');bar.className='feed-actions';bar.setAttribute('role','group');bar.setAttribute('aria-label',lang==='ar'?'إجراءات الرسالة':'Message actions');
   if(row.role==='user'){const repeat=feedAction('repeat',shownText,row.attachments);repeat.disabled=Boolean(window.workspaceSubmissionBlocked?.());bar.append(repeat,feedAction('edit',shownText,row.attachments));}
   else if(previousPrompt){const regenerate=feedAction('regenerate',previousPrompt,previousAttachments);regenerate.disabled=window.workspaceSubmissionBlocked?.()||false;bar.append(regenerate);}
   const copyReply=feedAction('copy',row.role==='user'?shownText:row.text);
   if(row.role==='assistant')copyReply.onclick=()=>copyFormattedResponse(row.text,content);
   bar.append(copyReply);
   if(row.id){
    const hide=feedAction('hide',row.text);hide.disabled=['submitted','waiting_approval'].includes(activeSession.execution_status);
    hide.onclick=async()=>{
     if(!await window.confirmAction(lang==='ar'?'إخفاء من واجهتك فقط؟ يبقى سياق Pi والإجراءات والملفات كما هي.':'Hide from your view only? Pi context, completed actions and files are preserved.'))return;
     if(nativeIncremental){
      if(activeSession?.id!==sessionId||currentUser?.id!==owner)return;
      const key='og-hidden-messages:'+owner+':'+sessionId;
      try{const hidden=new Set(JSON.parse(localStorage.getItem(key)||'[]'));hidden.add(row.id);localStorage.setItem(key,JSON.stringify([...hidden]));feed.messageSnapshot=null;await refreshMessages();}
      catch(error){toast(error.message);}return;
     }
     try{await api(`/api/sessions/${sessionId}/messages/${encodeURIComponent(row.id)}`,{method:'DELETE'});if(activeSession?.id===sessionId)await refreshMessages();}catch(error){if(currentUser?.id===owner)toast(error.message);}
    };bar.append(hide);
   }
   node.append(bar);if(!nativeIncremental)feed.append(node);
  }
  if(nativeIncremental){
   for(const [id,cached] of feed.nativeNodes)if(!seen.has(id)){cached.node.remove();feed.nativeNodes.delete(id);}
   let cursor=feed.firstChild;for(const node of nextNodes){if(node===cursor)cursor=cursor.nextSibling;else feed.insertBefore(node,cursor);}
   for(const node of [...feed.querySelectorAll('article[data-message-id]')])if(!nextNodes.includes(node))node.remove();
  }
  window.renderActivitySummary?.(rows);
  feed.messageSnapshot=snapshot;
  refreshWorkspaceTodos().catch(()=>{});
  // Follow live output only while the user was already near the bottom.
  // Preserve intentional history reading during polling and avoid forced jumps.
  if(followingLatest)feed.scrollTop=feed.scrollHeight;
  else feed.scrollTop=previousOffset;
  feed.workspaceFollow.lastTop=feed.scrollTop;
  workspaceFollowLatest(feed);
  workspaceLatestVisibility(feed);
 }catch(error){if(activeSession?.id===sessionId&&currentUser?.id===owner)toast(error.message);}
}

function startEvents(){if(window.nativeSession?.active()){window.nativeSession.start().catch(error=>toast(error.message));return;}if(!activeSession)return;stopEvents();const sessionId=activeSession.id,owner=currentUser?.id,key=String(owner)+':'+sessionId;let cursor=eventCursors.get(key)||0;try{cursor=Math.max(cursor,Number(sessionStorage.getItem('og-events:'+key))||0)}catch(error){}const stream=new EventSource(`/api/sessions/${sessionId}/events?after=${cursor}`);eventStream=stream;stream.addEventListener('authentication_expired',()=>{if(eventStream===stream&&currentUser?.id===owner)clearAuthenticatedState();});for(const kind of ['activity','submitted','analyzing','reading_files','editing','running_command','running_tests','waiting_approval','approval_decision','failed','completed','cancelled'])stream.addEventListener(kind,event=>{if(eventStream!==stream||activeSession?.id!==sessionId||currentUser?.id!==owner)return;const id=Number(event.lastEventId);if(id&&id<=(eventCursors.get(key)||cursor))return;if(id){cursor=id;eventCursors.set(key,id);try{sessionStorage.setItem('og-events:'+key,String(id))}catch(error){}}let data={};if(kind==='activity'){try{data=JSON.parse(event.data);}catch(error){return;}}window.renderWorkspaceEventLine?.(kind,data);window.dispatchEvent(new CustomEvent('workspace-execution-event',{detail:{sessionId,kind}}));});stream.onopen=()=>{if(eventStream===stream)window.dispatchEvent(new CustomEvent('workspace-execution-event',{detail:{sessionId,kind:'connected'}}))};stream.onerror=()=>{if(eventStream===stream&&activeSession?.id===sessionId)$('#runtimeStatus').textContent='Reconnecting to event stream'};syncPermissionPolling()}
async function refreshPermissions(){
 if(window.nativeSession?.active()){
  const id=activeSession?.id,owner=currentUser?.id;
  const [permissions]=await Promise.allSettled([window.nativeSession.requests('permission',id),window.refreshWorkspaceQuestions?.()]);
  if(activeSession?.id!==id||currentUser?.id!==owner)return [];
  if(permissions.status==='rejected')throw permissions.reason;
  const rows=permissions.value;if(window.renderWorkspaceApprovals)await window.renderWorkspaceApprovals(rows,id);else await window.nativeSession.permissions($('#approvalBox'),rows);return rows;
 }
 if(!activeSession)return [];
 const sessionId=activeSession.id,owner=currentUser?.id;
 if(permissionPending?.id===sessionId&&permissionPending.owner===owner)return permissionPending.promise;
 const promise=(async()=>{try{
  const requests=await api(`/api/sessions/${sessionId}/permissions`);
  if(activeSession?.id!==sessionId||currentUser?.id!==owner)return [];
  permissionFailureNotice=null;
  if(window.renderWorkspaceApprovals){await window.renderWorkspaceApprovals(requests,sessionId);await window.refreshWorkspaceQuestions?.();return requests;}
  const box=$('#approvalBox');box.replaceChildren();
  for(const request of requests){const row=textElement('div',`${t('approval')}: ${request.permission} `);row.append(textElement('pre',(request.patterns||[]).join('\n')));for(const [label,reply] of [[t('allowOnce'),'once'],[t('deny'),'reject']]){const button=textElement('button',label);button.disabled=reply==='once'&&!request.reviewable;button.onclick=async()=>{try{await api(`/api/sessions/${sessionId}/permissions/${request.id}`,{method:'POST',body:JSON.stringify({reply})});await refreshPermissions()}catch(error){toast(error.message)}};row.append(button)}box.append(row)}return requests;
 }catch(error){if(activeSession?.id===sessionId&&currentUser?.id===owner){
  // Keep live execution updates and existing approval cards. A failed lookup
  // is not an empty permission list and must never approve or resume anything.
  const key=owner+':'+sessionId+':'+String(error.status||'')+':'+String(error.message).replace(/\[reference [a-f0-9]{12}\]/g,'');
  if(permissionFailureNotice!==key){permissionFailureNotice=key;toast(error.message);}
 }throw error;}})();
 permissionPending={id:sessionId,owner,promise};
 try{return await promise;}finally{if(permissionPending?.promise===promise)permissionPending=null;}
}
$('#promptForm').onsubmit=event=>event.preventDefault();
$('#stopAgent').onclick=async()=>{if(activeSession)try{await api(`/api/sessions/${activeSession.id}/stop`,{method:'POST'})}catch(error){toast(error.message)}};
const promptInput=$('#promptInput');if(promptInput){const growPrompt=()=>{promptInput.style.height='auto';promptInput.style.height=(promptInput.value?Math.max(40,Math.min(promptInput.scrollHeight,120)):40)+'px'};window.resizeWorkspaceComposer=growPrompt;promptInput.addEventListener('input',growPrompt);promptInput.addEventListener('focus',growPrompt);window.addEventListener('resize',growPrompt);promptInput.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();if(!event.repeat)promptInput.closest('form')?.requestSubmit();}});growPrompt();}
function overlay(open){$('#backdrop').classList.toggle('open',open)}$('#openSessions').onclick=()=>{$('#sessionSidebar').classList.add('open');overlay(true)};$('#closeSessions').onclick=()=>{$('#sessionSidebar').classList.remove('open');overlay(false)};$('#backdrop').onclick=()=>{overlay(false);$('#sessionSidebar').classList.remove('open')};
async function loadAdminUsers(){try{const overview=await api('/api/admin/overview');$$('[data-overview]').forEach(el=>el.textContent=overview.users[el.dataset.overview]??'—')}catch(error){toast(error.message)}const body=$('#adminUsersBody');body.replaceChildren();try{for(const user of await api('/api/admin/users')){const row=document.createElement('tr');for(const text of [user.username+' · '+user.email,user.phone,[user.country,user.region,user.city].filter(Boolean).join(' · '),user.trial_remaining_days+' days','Not available yet','Not available yet',user.trial_remaining_days+' days','Not available yet','—',user.last_login_at||'Never',user.status])row.append(textElement('td',text));body.append(row)}}catch(error){const row=document.createElement('tr');const cell=textElement('td',error.message);cell.colSpan=11;row.append(cell);body.append(row)}}
applyPrefs();updateNavigation();
const guestTabKey='og-guest-tab';
const authReady=(async()=>{
 try{
  const user=await api('/api/auth/me',{allowAnonymous:true});
  if(user.role==='guest'){
   let guestInTab=null;
   try{guestInTab=sessionStorage.getItem(guestTabKey);}catch(error){}
   if(guestInTab!==user.id)return;
  }
  renderProfile(user);
 }
 catch(error){
  if(error.status===401){
   let hadWorkspace=false;try{hadWorkspace=Boolean(localStorage.getItem('og-workspace'));}catch(ignored){}
   window.authRestoreExpired=hadWorkspace||error.message!=='Authentication required';clearAuthenticatedState('landing',{preserveEmailVerification:true});
   if(error.message==='Account reactivation required'){
    try{
     window.reactivationAccount=await api('/api/auth/reactivation',{allowAnonymous:true});window.passwordRecoveryActive=true;
     window.loadManagement().then(()=>window.openReactivation()).catch(error=>toast(error.message));
    }catch(ignored){/* An expired limited session needs a new email proof. */}
   }
  }else if(currentUser)toast(error.message);
 }
})();
void Promise.all([authReady, interfaceReady]).then(async()=>{
  const entries=$$('[data-guest-entry]');
  const access=await api('/api/auth/guest/availability',{allowAnonymous:true});
  if(!access.enabled)return;
  document.documentElement.setAttribute('data-guest-enabled','');
  const refresh=()=>entries.forEach(button=>{button.hidden=Boolean(currentUser);});
  refresh();
  window.addEventListener('authentication-cleared',refresh);
  for(const button of entries)button.addEventListener('click',async()=>{
    if(currentUser||button.disabled)return;
    entries.forEach(entry=>{entry.disabled=true;});
    try{
      const user=await api('/api/auth/guest',{method:'POST',body:JSON.stringify({language:lang,fresh:true}),allowAnonymous:true});
      try{sessionStorage.setItem(guestTabKey,user.id);}catch(error){}
      renderProfile(user);
      refresh();
      await openWorkspaceAfterLogin('onboarding');
    }catch(error){
      if(error.status===410){
        $('[data-auth-tab="register"]')?.click();
        await page('authPage');
        apiMessage('registerMessage',lang==='ar'
          ?'انتهت جلستك التجريبية كضيف. أنشئ حسابًا أو سجّل الدخول للمتابعة.'
          :'Your guest session has ended. Create an account or sign in to continue.',true);
        return;
      }
      toast(error.message);
    }finally{
      entries.forEach(entry=>{entry.disabled=false;});
    }
  });
}).catch(()=>{});
let registrationCountries=null;
function ensureRegistrationCountries(){if(!$('#registerCountry').required)return Promise.resolve();if(!registrationCountries)registrationCountries=fillSelect('registerCountry','/api/locations/countries','Select country').catch(error=>{registrationCountries=null;apiMessage('registerMessage',error.message,true)});return registrationCountries;}
document.addEventListener('click',event=>{if(event.target.closest('[data-auth-tab="register"]'))ensureRegistrationCountries();});
$('#registerCountry').addEventListener('focus',ensureRegistrationCountries);
async function restoreWorkspaceContext(){
 const owner=currentUser?.id;let saved={};
 try{saved=JSON.parse(localStorage.getItem('og-context:'+owner)||'{}');}catch(error){}
 let preferred=saved?.workspace_id;try{preferred=preferred||localStorage.getItem('og-workspace');}catch(error){}
 const query=new URLSearchParams(),valid=id=>typeof id==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
 if(valid(preferred))query.set('workspace_id',preferred);
 if(valid(saved?.session_id))query.set('session_id',saved.session_id);
 const context=await api('/api/workspace-context'+(query.size?'?'+query.toString():''));
 return currentUser?.id===owner?context:null;
}
const navigationReady=authReady.then(async()=>{
 await interfaceReady;if(window.passwordRecoveryActive)return;
 const socialResult=new URLSearchParams(location.hash.slice(1)).get('social');
 if(!currentUser){
  const loginRequested=new URLSearchParams(location.search).get('login')==='1';
  if (signupRequested && !socialResult && !loginRequested) {
    $('[data-auth-tab="register"]')?.click();
    await page('authPage');
  } else {
    await page(socialResult || loginRequested ? 'authPage' : 'landing');
  }
  return;
 }
 if (adenCafeRequested && !['admin', 'owner'].includes(currentUser.role)
     && !socialResult && !landingQuery.has('github')) {
   await page('onboarding');
   return;
 }
 // Return a signed-in user to the page they were actually viewing
 // before a refresh, rather than sending them to the public Landing page.
 // The per-account page identifier contains no sensitive data or credentials.
 // Project restoration still revalidates ownership through Gateway.
 let savedPage='',savedAdminPanel='',savedClientPanel='';
 try{
   savedPage=sessionStorage.getItem('og-current-page:'+currentUser.id)||'';
   savedAdminPanel=sessionStorage.getItem('og-current-admin-panel:'+currentUser.id)||'overview';
   savedClientPanel=sessionStorage.getItem('og-current-client-panel:'+currentUser.id)||'dashboard';
 }catch{}
 const oauthReturn=Boolean(new URLSearchParams(location.search).get('github'))||
                   socialResult==='success';
 if(!oauthReturn){
   if(['admin','owner'].includes(currentUser.role)){
     await page('adminPage');
     await window.restoreSavedAdminPanel?.(savedAdminPanel);
   }else if(savedPage==='workspacePage'||(!savedPage&&currentUser.role==='guest')){
     await openWorkspaceAfterLogin();
   }else if(['connectionsPage','workspaceHomePage','onboarding'].includes(savedPage)){
     await page(savedPage);
   }else if(['clientPage','accountPage','billingPage'].includes(savedPage)){
     await page('clientPage');
     await window.restoreSavedClientPanel?.(savedClientPanel);
   }else{
     await page('workspaceHomePage');
   }
   return;
 }
 // OAuth callbacks are completions of an already initiated user action,
 // not unsolicited cold-start navigation. Preserve their return targets.
 if(socialResult==='success'){
  await openWorkspaceAfterLogin();
  return;
 }
 const githubResult=new URLSearchParams(location.search).get('github');
 if(githubResult){
  if(['admin','owner'].includes(currentUser.role)){
   await page('adminPage');
   await window.openGithubConnectionPanel?.();
  }else{
   await openWorkspaceAfterLogin();
   if(['connected','confirm','connect-required','session-mismatch','transaction-expired','account-conflict','denied','install-required','multiple-installations','configuration','error'].includes(githubResult))
    await window.openConnections?.('github');
  }
 }
}).catch(error=>{document.documentElement.classList.remove('bootstrapping');toast(error.message)});
// GitHub authorization/repository metadata loads only when its UI is opened.
window.bootstrapGithubStatus=Promise.resolve(null);


Object.assign(copy.en,{newProject:'New project',yourProjects:'Your projects',workspaceLabel:'YOUR WORKSPACE',projectsHint:'Your next idea starts here.',projectsSubhint:'Create a project to keep your work in one place.',notConnected:'Not connected',yourAccount:'Your account',accountHint:'Profile & preferences',getStarted:'Get started',yourSpace:'YOUR IDEAS. YOUR WORKSPACE.',welcomeTitle:'Code with AI in your browser',welcomeSubtitle:'Create a project or open a repository, then use your AI provider to review and preview changes.',welcomePlaceholder:'Describe an idea, start a project, or make something better…',buildWithAi:'Build with your AI',startBlank:'Start from scratch',useTemplate:'Use a template',openProject:'Open a project',madeForFlow:'A workspace that stays out of your way',filesTogether:'Your files, together',filesTogetherBody:'Start blank or choose a template. Your project has a space of its own.',keepContext:'Pick up where you left off',keepContextBody:'Start a new conversation while keeping the same project files.',reviewClearly:'See every change',reviewClearlyBody:'Browse files, inspect the diff, and commit when you are ready.',independentNotice:'Independent workspace. Pi and GitHub are external services.',pricingTitle:'Simple pricing',pricingSubtitle:'Pay only for the time you use. No hidden fees.',pricingSummary:'Live prices from the plan catalog.',});
Object.assign(copy.ar,{newProject:'مشروع جديد',yourProjects:'مشاريعك',workspaceLabel:'مساحة عملك',projectsHint:'فكرتك القادمة تبدأ هنا.',projectsSubhint:'أنشئ مشروعًا لتجمع ملفاتك وعملك في مكان واحد.',notConnected:'غير متصل',yourAccount:'حسابك',accountHint:'الملف الشخصي والتفضيلات',getStarted:'ابدأ الآن',yourSpace:'أفكارك. مساحة عملك.',welcomeTitle:'برمج بالذكاء الاصطناعي من متصفحك',welcomeSubtitle:'أنشئ مشروعًا أو افتح مستودعك، واستخدم مزوّدك لمراجعة التغييرات ومعاينتها.',welcomePlaceholder:'صِف فكرة، ابدأ مشروعًا، أو طوّر شيئًا موجودًا…',buildWithAi:'ابنِ بمزوّدك الذكي',startBlank:'ابدأ من الصفر',useTemplate:'استخدم قالبًا',openProject:'افتح مشروعًا',madeForFlow:'مساحة تترك لك التركيز على ما تصنعه',filesTogether:'ملفاتك في مكان واحد',filesTogetherBody:'ابدأ بمشروع فارغ أو اختر قالبًا. لكل مشروع مساحة تخصّه.',keepContext:'أكمل من حيث توقفت',keepContextBody:'ابدأ محادثة جديدة مع الاحتفاظ بملفات مشروعك نفسها.',reviewClearly:'كل تغيير أمامك',reviewClearlyBody:'تصفح الملفات وراجع الفروق، ثم احفظ التغييرات عندما تكون جاهزًا.',independentNotice:'منصة مستقلة. Pi وGitHub خدمتان خارجيتان.',pricingTitle:'أسعار بسيطة',pricingSubtitle:'ادفع فقط مقابل المدة التي تستخدمها. لا رسوم خفية.',pricingSummary:'أسعار مباشرة من كتالوج الخطط.',});
let pendingIdea='';
$('#welcomePrompt').onsubmit=async event=>{event.preventDefault();pendingIdea=$('#welcomeInput').value.trim();await page(currentUser?'onboarding':'authPage')};
$$('[data-quick]').forEach(button=>button.onclick=()=>page('onboarding'));
$('#welcomeMenu').onclick=()=>{const open=$('#welcomeSidebar').classList.toggle('visible');$('#welcomeMenu').setAttribute('aria-expanded',String(open));};document.addEventListener('keydown',event=>{if(event.key==='Escape'){$('#welcomeSidebar').classList.remove('visible');$('#welcomeMenu').setAttribute('aria-expanded','false');$('#backdrop').click();}});
applyPrefs();

const uiCopy={"ui3": {"en": "New project", "ar": "مشروع جديد"}, "ui48": {"en": "Your projects", "ar": "مشاريعك"}, "ui58": {"en": "Account", "ar": "الحساب"}, "ui69": {"en": "Not connected", "ar": "غير متصل"}, "ui17": {"en": "WELCOME TO OPENCODE", "ar": "مرحبًا بك في Pi"}, "ui18": {"en": "YOUR PERSONAL WORKSPACE", "ar": "مساحة عملك الخاصة"}, "ui19": {"en": "A quiet space. Big ideas. Code your way.", "ar": "مساحة هادئة. أفكار كبيرة. كود تصنعه بطريقتك."}, "ui20": {"en": "Create your project", "ar": "أنشئ مشروعك"}, "ui21": {"en": "Blank or a starter template", "ar": "مشروع فارغ أو قالب للبدء"}, "ui22": {"en": "Keep your files together", "ar": "اجمع ملفاتك في مكان واحد"}, "ui23": {"en": "A workspace of your own", "ar": "مساحة تخصك"}, "ui24": {"en": "Pi workspace", "ar": "مساحة Pi"}, "ui25": {"en": "Files organized by project", "ar": "ملفات مرتبة حسب المشروع"}, "ui26": {"en": "Review with confidence", "ar": "راجع تغييراتك بثقة"}, "ui27": {"en": "Real files, diffs and commits", "ar": "ملفات وفروق وتغييرات فعلية"}, "ui28": {"en": "Login", "ar": "تسجيل الدخول"}, "ui29": {"en": "Create account", "ar": "إنشاء حساب"}, "ui30": {"en": "Welcome back", "ar": "أهلًا بعودتك"}, "ui31": {"en": "Sign in to continue your projects.", "ar": "سجّل الدخول لمتابعة مشاريعك."}, "ui32": {"en": "Email or username", "ar": "البريد الإلكتروني أو اسم المستخدم"}, "ui33": {"en": "Password", "ar": "كلمة المرور"}, "ui34": {"en": "Password recovery — unavailable", "ar": "استعادة كلمة المرور غير متاحة"}, "ui35": {"en": "Create your account", "ar": "أنشئ حسابك"}, "ui36": {"en": "Create your account to start building.", "ar": "أنشئ حسابًا وابدأ العمل على أفكارك."}, "ui37": {"en": "Username", "ar": "اسم المستخدم"}, "ui38": {"en": "Country *", "ar": "الدولة *"}, "ui39": {"en": "Email", "ar": "البريد الإلكتروني"}, "ui40": {"en": "Region", "ar": "المنطقة"}, "ui44": {"en": "Optional", "ar": "اختياري"}, "ui41": {"en": "City", "ar": "المدينة"}, "ui42": {"en": "Phone *", "ar": "الهاتف *"}, "ui43": {"en": "ZIP / Postal Code *", "ar": "الرمز البريدي *"}, "ui45": {"en": "or", "ar": "أو"}, "ui46": {"en": "Create a project", "ar": "أنشئ مشروعًا"}, "ui47": {"en": "Start without GitHub. Your project files live in a local workspace.", "ar": "ابدأ بمشروع جديد. ستُحفظ ملفاته في مساحة عمل محلية."}, "ui49": {"en": "Project name", "ar": "اسم المشروع"}, "ui50": {"en": "Source", "ar": "مصدر المشروع"}, "ui51": {"en": "Blank project", "ar": "مشروع فارغ"}, "ui52": {"en": "Template", "ar": "قالب جاهز"}, "ui53": {"en": "GitHub — Not connected", "ar": "GitHub غير متصل"}, "ui54": {"en": "Templates contain starter files only. No dependencies are installed or executed.", "ar": "تحتوي القوالب على ملفات البداية. يمكنك تطويرها داخل مشروعك."}, "ui55": {"en": "Create project", "ar": "إنشاء المشروع"}, "ui1": {"en": "+ New Session", "ar": "+ جلسة جديدة"}, "ui2": {"en": "Account / Projects", "ar": "الحساب والمشاريع"}, "ui4": {"en": "Home", "ar": "الرئيسية"}, "ui14": {"en": "GitHub: Not connected", "ar": "GitHub غير متصل"}, "ui15": {"en": "Select provider", "ar": "اختر المزوّد"}, "ui16": {"en": "Select model", "ar": "اختر النموذج"}, "ui9": {"en": "Send", "ar": "إرسال"}, "ui10": {"en": "Stop", "ar": "إيقاف"}, "ui5": {"en": "Review", "ar": "المراجعة"}, "ui6": {"en": "Files", "ar": "الملفات"}, "ui7": {"en": "Diff", "ar": "الفروق"}, "ui8": {"en": "Logs", "ar": "السجلات"}, "ui11": {"en": "Commit", "ar": "حفظ التغييرات"}, "ui12": {"en": "Push — unavailable", "ar": "الإرسال غير متاح"}, "ui56": {"en": "ACCOUNT", "ar": "الحساب"}, "ui57": {"en": "Logout", "ar": "تسجيل الخروج"}, "ui59": {"en": "Profile", "ar": "الملف الشخصي"}, "ui60": {"en": "GitHub connection", "ar": "ربط GitHub"}, "ui61": {"en": "Plan & billing", "ar": "الخطة والفوترة"}, "ui62": {"en": "AI provider", "ar": "مزوّد الذكاء الاصطناعي"}, "ui63": {"en": "Sessions", "ar": "الجلسات"}, "ui64": {"en": "Security", "ar": "الأمان"}, "ui65": {"en": "CUSTOMER ACCOUNT", "ar": "حسابك"}, "ui66": {"en": "Account and connections", "ar": "الحساب والاتصالات"}, "ui67": {"en": "A simple control area separate from your coding workspace.", "ar": "مشاريعك وبياناتك وتفضيلاتك في مكان واحد."}, "ui68": {"en": "Account status", "ar": "حالة الحساب"}, "ui70": {"en": "GitHub App is not configured", "ar": "ربط GitHub غير متاح بعد"}, "ui72": {"en": "Provider authentication is not available yet.", "ar": "ربط حساب المزوّد غير متاح بعد."}, "ui73": {"en": "Projects", "ar": "المشاريع"}, "ui74": {"en": "Phone", "ar": "الهاتف"}, "ui75": {"en": "Location / postal code", "ar": "الموقع والرمز البريدي"}, "ui76": {"en": "Language / theme", "ar": "اللغة والمظهر"}, "ui77": {"en": "Billing is not available yet. No payments are collected.", "ar": "الفوترة غير متاحة بعد. لا يتم تحصيل أي مدفوعات."}, "ui0": {"en": "New Session", "ar": "جلسة جديدة"}, "ui71": {"en": "Not configured", "ar": "غير مُعدّ"}, "taskPlaceholder": {"en": "Describe your task…", "ar": "صِف ما تريد إنجازه…"}, "sessionDisconnected": {"en": "No session connected", "ar": "لم تتصل جلسة بعد"}, "selectProvider": {"en": "Select a connected provider", "ar": "اختر مزوّدًا متصلًا"}, "selectModel": {"en": "Select model", "ar": "اختر النموذج"}, "noProjects": {"en": "No projects yet. Create a Blank or Template project.", "ar": "لا توجد مشاريع بعد. ابدأ بمشروع فارغ أو قالب."}, "noEvents": {"en": "No execution events yet", "ar": "لا توجد أحداث تنفيذ بعد"}, "noChanges": {"en": "No changes", "ar": "لا توجد تغييرات"}, "loading": {"en": "Loading…", "ar": "جارٍ التحميل…"}, "approval": {"en": "Approval requested", "ar": "طلب موافقة"}, "allowOnce": {"en": "Allow once", "ar": "السماح مرة واحدة"}, "deny": {"en": "Deny", "ar": "رفض"}, "changedFiles": {"en": "changed files", "ar": "ملفات معدّلة"}, "noCommits": {"en": "No commits yet", "ar": "لا توجد تغييرات محفوظة بعد"}, "spaceReady": {"en": "Your workspace is ready", "ar": "مساحة عملك جاهزة"}, "spaceReadyBody": {"en": "Your files are on the right. Start a session when Pi is available, then choose a connected model.", "ar": "تصفح ملفاتك من لوحة المراجعة. عندما يتوفر Pi، ابدأ جلسة واختر نموذجًا متصلًا للعمل."}, "spaceReadyHint": {"en": "A new conversation keeps your project files.", "ar": "محادثة جديدة، مع الاحتفاظ بملفات مشروعك."}, "sessionEmpty": {"en": "No conversations yet", "ar": "لا توجد محادثات بعد"}};
for(const [key,values] of Object.entries(uiCopy)){copy.en[key]=values.en;copy.ar[key]=values.ar;}
function t(key){return copy[lang][key]||key;}
function renderWorkspaceEmpty(){$("#agentFeed").messageSnapshot=null;const box=textElement("section","","workspace-empty");box.append(brandMark(),textElement("h1",t("spaceReady")),textElement("p",t("spaceReadyBody")),textElement("small",t("spaceReadyHint")));$("#agentFeed").replaceChildren(box);}
applyPrefs();

function brandMark(){const box=document.createElement("div");box.className="workspace-empty-mark";box.innerHTML='<svg aria-hidden="true" viewBox="0 0 16 20"><use href="#icon-opencode"/></svg>';return box;}

const passwordSymbols="!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
Object.assign(copy.en,{usernameHint:"At least 6 characters",passwordHint:"8+ characters, including a number and a symbol (such as ! or @)"});
Object.assign(copy.ar,{usernameHint:"6 أحرف على الأقل",passwordHint:"8 أحرف على الأقل، تتضمن رقمًا ورمزًا مثل ! أو @"});
Object.assign(copy.en,{showPassword:"Show password",hidePassword:"Hide password"});
Object.assign(copy.ar,{showPassword:"إظهار كلمة المرور",hidePassword:"إخفاء كلمة المرور"});
function refreshPasswordToggles(){
  $$('.pw-toggle').forEach(btn=>{const input=document.getElementById(btn.dataset.pw);if(!input)return;const hidden=input.type==='password';btn.textContent=hidden?t('showPassword'):t('hidePassword');btn.setAttribute('aria-label',btn.textContent);btn.setAttribute('aria-pressed',String(!hidden))});
  $$('[data-reveal]').forEach(btn=>{const input=document.getElementById(btn.dataset.reveal);if(!input)return;const hidden=input.type==='password';btn.setAttribute('aria-label',hidden?t('showPassword'):t('hidePassword'));btn.setAttribute('aria-pressed',String(!hidden))});
}
for(const id of ['loginPassword','registerPassword']){const input=document.getElementById(id);if(!input||input.parentElement.querySelector('.pw-toggle')||input.parentElement.querySelector('[data-reveal]'))continue;const btn=document.createElement('button');btn.type='button';btn.className='pw-toggle';btn.dataset.pw=id;btn.onclick=()=>{input.type=input.type==='password'?'text':'password';refreshPasswordToggles();input.focus()};input.after(btn)}
$$('[data-reveal]').forEach(btn=>{const input=document.getElementById(btn.dataset.reveal);if(!input)return;btn.onclick=()=>{input.type=input.type==='password'?'text':'password';refreshPasswordToggles();input.focus()}});
const prevPrefsPw=applyPrefs;applyPrefs=function(){prevPrefsPw();refreshPasswordToggles()};
refreshPasswordToggles();
applyPrefs();


/* Shared native dialogs for account and administration actions. */
(() => {
  let sequence=0;
  const tr=(en,ar)=>lang==='ar'?ar:en;
  const element=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;};
  window.mountFormDialog=(root,form,title,launchText)=>{
    if(form.formDialog)return form.formDialog;
    const dialog=element('dialog','','action-form-dialog');dialog.dataset.formDialog='';
    const head=element('header','','action-dialog-head'),heading=element('h2',title),close=element('button','×','icon');
    heading.id='action-dialog-'+(++sequence);dialog.setAttribute('aria-labelledby',heading.id);
    close.type='button';close.setAttribute('aria-label',tr('Close','إغلاق'));close.onclick=()=>dialog.close();head.append(heading,close);
    const body=element('div','','action-dialog-body');body.append(form);
    const actions=element('div','','action-form-actions'),cancel=element('button',tr('Cancel','إلغاء'),'button ghost');cancel.type='button';cancel.onclick=()=>dialog.close();
    const save=form.querySelector('button[type=submit]');actions.append(cancel);if(save)actions.append(save);form.append(actions);
    dialog.append(head,body);root.append(dialog);
    const trigger=element('button',launchText||title,'button ghost');trigger.type='button';trigger.dataset.openForm='';trigger.setAttribute('aria-haspopup','dialog');
    const open=()=>{if(!dialog.open){dialog.showModal();requestAnimationFrame(()=>form.querySelector('input:not([type=hidden]),select,textarea')?.focus());}};
    trigger.onclick=open;root.insertBefore(trigger,dialog);
    dialog.addEventListener('close',()=>{for(const input of form.querySelectorAll('input[type=password]'))input.value='';if(trigger.isConnected)trigger.focus();});
    form.formDialog=dialog;form.openDialog=open;form.dialogTrigger=trigger;return dialog;
  };
  window.requestForm=(title,fields,submitLabel=tr('Save','حفظ'))=>new Promise(resolve=>{
    const host=element('div'),form=element('form','','manage-form');let result=null;
    for(const field of fields){const label=element('label',field.label),id='action-field-'+(++sequence);let input;
      if(field.options){input=element('select');for(const option of field.options)input.add(new Option(option.label||option,option.value||option));}
      else{input=element('input');input.type=field.type||'text';}
      input.name=field.name;input.id=id;input.value=field.value??'';input.required=field.required??false;input.autocomplete=field.type==='password'?'off':field.autocomplete||'off';
      for(const key of ['min','max','minLength','maxLength','pattern','accept'])if(field[key]!==undefined)input[key]=field[key];
      label.htmlFor=id;label.append(input);
      if(field.type==='password'){
        const reveal=element('button',tr('Show password','إظهار كلمة المرور'),'button ghost small');
        reveal.type='button';reveal.setAttribute('aria-controls',id);reveal.setAttribute('aria-pressed','false');
        reveal.onclick=()=>{
          const visible=input.type==='password';input.type=visible?'text':'password';
          reveal.textContent=visible?tr('Hide password','إخفاء كلمة المرور'):tr('Show password','إظهار كلمة المرور');
          reveal.setAttribute('aria-pressed',String(visible));input.focus();
        };
        label.append(reveal);
      }
      form.append(label);
    }
    const save=element('button',submitLabel,'button');save.type='submit';form.append(save);host.append(form);document.body.append(host);
    const dialog=window.mountFormDialog(host,form,title);form.dialogTrigger.hidden=true;
    form.onsubmit=event=>{event.preventDefault();if(!form.reportValidity())return;result=Object.fromEntries(new FormData(form));dialog.close();};
    dialog.addEventListener('close',()=>{host.remove();resolve(result);},{once:true});form.openDialog();
  });
  window.confirmAction=async(title)=>Boolean(await window.requestForm(title,[],tr('Confirm','تأكيد')));
  window.requestInput=async(title,value='',type='text')=>{const result=await window.requestForm(title,[{name:'value',label:title,value,type}],tr('Continue','متابعة'));return result?.value??null;};
  window.editProfileForm=async()=>{
    if(!currentUser)return false;
    const original={username:currentUser.username||'',email:currentUser.email||'',
      phone:currentUser.phone||'',postal_code:currentUser.postal_code||''};
    const values=await window.requestForm(
      tr('Edit account · password ownership confirmation','تعديل الحساب · إثبات الملكية بكلمة المرور'),
      [
        {name:'username',label:tr('Username','اسم المستخدم'),value:original.username,required:true},
        {name:'email',label:tr('Email','البريد الإلكتروني'),type:'email',value:original.email,required:true},
        {name:'phone',label:tr('Phone with international code','الهاتف مع مفتاح الدولة'),type:'tel',value:original.phone,required:true},
        {name:'postal_code',label:tr('Country dialling code','مفتاح الاتصال الدولي'),value:original.postal_code,required:true},
        {name:'current_password',label:tr(
          'Prove account ownership: enter your CURRENT password (it will not be changed)',
          'لإثبات ملكية الحساب، يجب إدخال كلمة المرور الحالية (لن يتم تغييرها)'
        ),type:'password',autocomplete:'current-password',required:true}
      ],
      tr('Verify password and save changes (no email code)','تأكيد كلمة المرور وحفظ التعديل (بدون رمز بريد)')
    );
    if(!values)return false;
    const changes={};
    for(const key of Object.keys(original)){
      const value=String(values[key]||'').trim();
      if(value!==original[key])changes[key]=value;
    }
    if(!Object.keys(changes).length){toast(tr('No changes were made.','لم تُعدّل أي بيانات.'));return false;}
    try{
      const changed=await api('/api/profile/change/update',{method:'POST',
        body:JSON.stringify({...changes,current_password:values.current_password})});
      renderProfile(changed);
      toast(tr('Account details updated. Your password was not changed. No verification email was sent.',
        'تم تحديث بيانات الحساب. كلمة المرور لم تتغير ولم يتم إرسال بريد للتحقق.'));
      return true;
    }catch(error){
      toast(error.message);
      return false;
    }
  };
  const basePage=page;page=async function(...args){document.querySelectorAll('dialog[data-form-dialog][open]').forEach(dialog=>dialog.close());return basePage(...args);};
  document.addEventListener('DOMContentLoaded',()=>{
    for(const [id,en,ar] of [['adminPlanForm','Add plan','إضافة خطة'],['adminPolicyForm','Advanced access restrictions','قيود الوصول المتقدمة']]){
      const form=document.getElementById(id);if(!form)continue;
      // Label placeholder-only fields before relocating the existing bound form.
      for(const input of form.querySelectorAll('input:not([type=checkbox])'))if(!input.closest('label')){
        const labels={planCode:['Plan code','رمز الخطة'],planName:['Plan name','اسم الخطة'],planPrice:['Price in cents','السعر بالسنت'],planDays:['Duration in days','المدة بالأيام']};
        const label=element('label',labels[input.id]?tr(...labels[input.id]):input.placeholder);input.before(label);label.append(input);
      }
      const root=form.parentElement;window.mountFormDialog(root,form,tr(en,ar));
      const message=document.getElementById(id==='adminPlanForm'?'adminPlanMessage':id==='adminPolicyForm'?'adminPolicyMessage':'projectMessage');if(message)form.append(message);
    }
    const onboarding=document.getElementById('onboarding');
    const chooseProject=()=>{
      if (!window.chooseNewProject) return;
      const source = adenCafeRequested ? 'demo' : 'blank';
      if (adenCafeRequested) {
        adenCafeRequested = false;
        const url = new URL(location.href);
        for (const key of ['signup', 'lang', 'template']) url.searchParams.delete(key);
        history.replaceState(history.state, '', url);
      }
      void window.chooseNewProject(source);
    };
    document.getElementById('onboardingNewProject').onclick=chooseProject;
    new MutationObserver(records=>{
      const wasActive=records[0]?.oldValue?.split(/\s+/).includes('active');
      if(onboarding.classList.contains('active')&&!wasActive)chooseProject();
    }).observe(onboarding,{attributes:true,attributeOldValue:true,attributeFilter:['class']});
    const authPage=document.getElementById('authPage'),card=authPage.querySelector('.auth-card');
    const authDialog=element('dialog','','action-form-dialog auth-action-dialog');authDialog.id='authDialog';authDialog.setAttribute('aria-label',tr('Account access','الدخول للحساب'));
    const columns=element('div','','auth-dialog-columns'),workflow=authPage.querySelector('.auth-workflow');
    if(workflow){
      const benefits=element('details','','auth-benefits'),summary=element('summary');
      summary.dataset.i18n='authBenefitsToggle';summary.textContent=t('authBenefitsToggle');
      benefits.append(summary,workflow);columns.append(benefits);
      const compact=matchMedia('(max-width:820px)');
      const fitBenefits=()=>{benefits.open=!compact.matches;};
      compact.addEventListener('change',fitBenefits);fitBenefits();
    }
    columns.append(card);authDialog.append(columns);authPage.append(authDialog);
    const closeBtn=card.querySelector('.close');if(closeBtn){closeBtn.type='button';closeBtn.setAttribute('aria-label',tr('Close','إغلاق'));closeBtn.onclick=()=>authDialog.close();}
    const syncAuth=()=>{if(authPage.classList.contains('active')&&!window.passwordRecoveryActive){if(!authDialog.open)authDialog.showModal();}else if(authDialog.open)authDialog.close();};
    window.openAuthLogin=()=>{showPage('authPage');$('[data-auth-tab=login]').click();syncAuth();};
    authDialog.addEventListener('close',()=>{if(authDialog.open)return;if(authPage.classList.contains('active')&&!currentUser&&!window.passwordRecoveryActive)page('landing');});
    new MutationObserver(syncAuth).observe(authPage,{attributes:true,attributeFilter:['class']});syncAuth();
    const welcomeInput=document.getElementById('welcomeInput');const requireEntry=async()=>{await authReady;if(!currentUser)await page('authPage');};welcomeInput.addEventListener('focus',requireEntry);welcomeInput.addEventListener('beforeinput',event=>{if(!currentUser){event.preventDefault();requireEntry();}});
  });
})();

/* Shared viewport-bounded dragging for existing native dialogs. */
(() => {
 const handles='.action-dialog-head,.grid-modal-head,dialog>h2';
 const clamp=dialog=>{const rect=dialog.getBoundingClientRect(),gap=8;dialog.style.left=Math.max(gap,Math.min(rect.left,innerWidth-rect.width-gap))+'px';dialog.style.top=Math.max(gap,Math.min(rect.top,innerHeight-rect.height-gap))+'px';};
 document.addEventListener('pointerdown',event=>{
  const header=event.target.closest(handles),dialog=header?.closest('dialog[open]');
  if(!dialog||event.button!==0||event.target.closest('button,a,input,select,textarea')||!matchMedia('(min-width: 769px) and (pointer: fine)').matches)return;
  const rect=dialog.getBoundingClientRect(),x=event.clientX,y=event.clientY;
  Object.assign(dialog.style,{position:'fixed',inset:'auto',margin:'0',left:rect.left+'px',top:rect.top+'px'});dialog.dataset.dragged='';
  header.setPointerCapture(event.pointerId);event.preventDefault();
  const move=e=>{dialog.style.left=rect.left+e.clientX-x+'px';dialog.style.top=rect.top+e.clientY-y+'px';clamp(dialog);};
  const stop=()=>{header.removeEventListener('pointermove',move);header.removeEventListener('pointerup',stop);header.removeEventListener('pointercancel',stop);header.removeEventListener('lostpointercapture',stop);};
  header.addEventListener('pointermove',move);header.addEventListener('pointerup',stop);header.addEventListener('pointercancel',stop);header.addEventListener('lostpointercapture',stop);
 });
 document.addEventListener('close',event=>{if(event.target.matches('dialog[data-dragged]')){event.target.removeAttribute('data-dragged');for(const key of ['position','inset','margin','left','top'])event.target.style[key]='';}},true);
 window.addEventListener('resize',()=>document.querySelectorAll('dialog[open][data-dragged]').forEach(dialog=>{if(innerWidth<=768){dialog.removeAttribute('data-dragged');for(const key of ['position','inset','margin','left','top'])dialog.style[key]='';}else clamp(dialog);}));
})();
/* Password managers own passwords; Remember stores identity text only. */
Object.assign(copy.en,{rememberIdentity:'Remember email / username only',socialGithub:'Continue with GitHub',socialGoogle:'Continue with Google'});
Object.assign(copy.ar,{rememberIdentity:'تذكّر البريد / اسم المستخدم فقط',socialGithub:'المتابعة باستخدام GitHub',socialGoogle:'المتابعة باستخدام Google'});
Object.assign(copy.en,{benefitsTitle:'Your workspace, wherever you are',authBenefitsToggle:'Why Pi Gateway?',b1t:'Pi without installation',b1d:'Work from your browser, even on work devices that do not allow software installation.',b2t:'GitHub projects on any device',b2d:'Open and edit your repositories from a computer or phone, without downloading them to your device.',b3t:'Your providers, your API keys',b3d:'Connect your own API keys and choose OpenAI, Anthropic, Gemini or DeepSeek.',b4t:'Try your project free for 30 days',b4d:'A real workspace, with no platform subscription fees during the trial. Starts after email verification.',forgotPassword:'Forgot password?',resendVerification:'Resend verification email',brandName:'Pi Gateway'});
Object.assign(copy.ar,{benefitsTitle:'مساحة عملك، أينما كنت',authBenefitsToggle:'لماذا Pi Gateway؟',b1t:'Pi دون تثبيت',b1d:'اعمل من المتصفح، حتى على أجهزة العمل التي تمنع تثبيت البرامج.',b2t:'مشاريع GitHub من أي جهاز',b2d:'افتح مستودعاتك وعدّلها من الكمبيوتر أو الهاتف، دون تنزيلها على جهازك.',b3t:'مزوّدوك بمفاتيحك',b3d:'اربط مفاتيح API الخاصة بك، واختر OpenAI أو Anthropic أو Gemini أو DeepSeek.',b4t:'جرّب مشروعك مجانًا 30 يومًا',b4d:'مساحة عمل حقيقية، دون رسوم اشتراك للمنصة خلال التجربة. تبدأ بعد تأكيد بريدك.',forgotPassword:'نسيت كلمة المرور؟',resendVerification:'إعادة إرسال رسالة التفعيل',brandName:'Pi Gateway'});
try{const remembered=localStorage.getItem('og-login-identity');if(remembered){$('#loginIdentity').value=remembered;$('#rememberIdentity').checked=true;}}catch(error){}
let socialOptions;
async function loadSocialOptions(){
 if(!socialOptions)socialOptions=api('/api/auth/social/options',{allowAnonymous:true}).catch(error=>{socialOptions=null;throw error;});
 try{const options=await socialOptions;for(const button of $$('[data-social-login]')){if(button.dataset.socialLogin==='github'){button.hidden=true;button.disabled=true;continue;}button.disabled=!options[button.dataset.socialLogin];button.title=button.disabled?(lang==='ar'?'غير مهيأ على هذا الخادم':'Not configured on this server'):'';}}
 catch(error){$('#socialLoginNote').textContent=error.message;}
}
$$('[data-social-login]').forEach(button=>{button.disabled=true;if(button.dataset.socialLogin==='github'){button.hidden=true;return;}button.onclick=()=>location.assign('/api/auth/social/'+button.dataset.socialLogin+'/start');});
new MutationObserver(()=>{if($('#authPage').classList.contains('active'))loadSocialOptions();}).observe($('#authPage'),{attributes:true,attributeFilter:['class']});
window.linkSignInProvider=provider=>{if(provider==='github')return;location.assign('/api/auth/social/'+provider+'/start');};
navigationReady.then(async()=>{
 const result=new URLSearchParams(location.hash.slice(1)).get('social');if(!result)return;
 history.replaceState(null,'',location.pathname+location.search);
 if(result==='register'){
  try{const pending=await api('/api/auth/social/pending',{allowAnonymous:true});if(pending.pending&&pending.provider==='google'){await page('authPage');$('[data-auth-tab=register]').click();socialSignupPending=true;$('#registerEmail').value=pending.email;$('#registerEmail').readOnly=true;apiMessage('registerMessage',lang==='ar'?'أكمل بيانات الحساب لربط هوية الدخول المتحققة.':'Complete account details to bind your verified sign-in identity.');}}
  catch(error){apiMessage('loginMessage',error.message,true);}
 }else if(result==='success')toast(lang==='ar'?'تم تسجيل الدخول بنجاح.':'Signed in successfully.');
 else apiMessage('loginMessage',result==='existing'?(lang==='ar'?'ادخل بكلمة المرور الحالية ثم اربط مزوّد الدخول من الحساب.':'Sign in with your existing password, then link the sign-in provider from Account.'):(lang==='ar'?'تعذر التحقق من الدخول أو أُلغي. حاول مجددًا.':'Sign-in could not be verified or was cancelled. Try again.'),true);
}).catch(()=>{});

/* International calling codes from libphonenumber-js metadata (245 regions). */
const authCallingCodes={"AC":"247","AD":"376","AE":"971","AF":"93","AG":"1","AI":"1","AL":"355","AM":"374","AO":"244","AR":"54","AS":"1","AT":"43","AU":"61","AW":"297","AX":"358","AZ":"994","BA":"387","BB":"1","BD":"880","BE":"32","BF":"226","BG":"359","BH":"973","BI":"257","BJ":"229","BL":"590","BM":"1","BN":"673","BO":"591","BQ":"599","BR":"55","BS":"1","BT":"975","BW":"267","BY":"375","BZ":"501","CA":"1","CC":"61","CD":"243","CF":"236","CG":"242","CH":"41","CI":"225","CK":"682","CL":"56","CM":"237","CN":"86","CO":"57","CR":"506","CU":"53","CV":"238","CW":"599","CX":"61","CY":"357","CZ":"420","DE":"49","DJ":"253","DK":"45","DM":"1","DO":"1","DZ":"213","EC":"593","EE":"372","EG":"20","EH":"212","ER":"291","ES":"34","ET":"251","FI":"358","FJ":"679","FK":"500","FM":"691","FO":"298","FR":"33","GA":"241","GB":"44","GD":"1","GE":"995","GF":"594","GG":"44","GH":"233","GI":"350","GL":"299","GM":"220","GN":"224","GP":"590","GQ":"240","GR":"30","GT":"502","GU":"1","GW":"245","GY":"592","HK":"852","HN":"504","HR":"385","HT":"509","HU":"36","ID":"62","IE":"353","IL":"972","IM":"44","IN":"91","IO":"246","IQ":"964","IR":"98","IS":"354","IT":"39","JE":"44","JM":"1","JO":"962","JP":"81","KE":"254","KG":"996","KH":"855","KI":"686","KM":"269","KN":"1","KP":"850","KR":"82","KW":"965","KY":"1","KZ":"7","LA":"856","LB":"961","LC":"1","LI":"423","LK":"94","LR":"231","LS":"266","LT":"370","LU":"352","LV":"371","LY":"218","MA":"212","MC":"377","MD":"373","ME":"382","MF":"590","MG":"261","MH":"692","MK":"389","ML":"223","MM":"95","MN":"976","MO":"853","MP":"1","MQ":"596","MR":"222","MS":"1","MT":"356","MU":"230","MV":"960","MW":"265","MX":"52","MY":"60","MZ":"258","NA":"264","NC":"687","NE":"227","NF":"672","NG":"234","NI":"505","NL":"31","NO":"47","NP":"977","NR":"674","NU":"683","NZ":"64","OM":"968","PA":"507","PE":"51","PF":"689","PG":"675","PH":"63","PK":"92","PL":"48","PM":"508","PR":"1","PS":"970","PT":"351","PW":"680","PY":"595","QA":"974","RE":"262","RO":"40","RS":"381","RU":"7","RW":"250","SA":"966","SB":"677","SC":"248","SD":"249","SE":"46","SG":"65","SH":"290","SI":"386","SJ":"47","SK":"421","SL":"232","SM":"378","SN":"221","SO":"252","SR":"597","SS":"211","ST":"239","SV":"503","SX":"1","SY":"963","SZ":"268","TA":"290","TC":"1","TD":"235","TG":"228","TH":"66","TJ":"992","TK":"690","TL":"670","TM":"993","TN":"216","TO":"676","TR":"90","TT":"1","TV":"688","TW":"886","TZ":"255","UA":"380","UG":"256","US":"1","UY":"598","UZ":"998","VA":"39","VC":"1","VE":"58","VG":"1","VI":"1","VN":"84","VU":"678","WF":"681","WS":"685","XK":"383","YE":"967","YT":"262","ZA":"27","ZM":"260","ZW":"263"};
function refreshCallingCodes(){
 const select=$('#registerPostal'),chosen=select.selectedOptions[0]?.dataset.region||'YE';
 const names=new Intl.DisplayNames([lang],{type:'region'});
 const options=Object.entries(authCallingCodes).map(([region,code])=>({region,code,name:names.of(region)})).sort((a,b)=>a.name.localeCompare(b.name,lang));
 select.replaceChildren(...options.map(({region,code,name})=>{const option=new Option('+'+code+' · '+name,'+'+code);option.dataset.region=region;option.selected=region===chosen;return option;}));
}
Object.assign(copy.en,{callingCode:'Calling code'});Object.assign(copy.ar,{callingCode:'مفتاح الاتصال الدولي'});
const previousAuthPhonePrefs=applyPrefs;applyPrefs=function(){previousAuthPhonePrefs();refreshCallingCodes();};
function registrationPayload(){
 const number=value('registerPhone').replace(/[\s()-]/g,'');
 return {email:value('registerEmail'),password:$('#registerPassword').value,phone:number.startsWith('+')?number:value('registerPostal')+number,postal_code:value('registerPostal'),country_id:value('registerCountry')?Number(value('registerCountry')):null,region_id:value('registerRegion')?Number(value('registerRegion')):null,city_id:value('registerCity')?Number(value('registerCity')):null,...(value('registerUsername')?{username:value('registerUsername')}:{}) ,...(socialSignupPending?{social_signup:true}:{})};
}
applyPrefs();

Object.assign(copy.en,{registrationUsername:'Username',emailCodeTitle:'Verify your email',emailCodeHint:'Enter the 6-digit code. It expires in 1 minute. Account creation follows successful verification.',emailCodeLabel:'Verification code',emailCodeConfirm:'Verify and continue',emailCodeResend:'Resend code',emailCodeLogin:'Back to sign in',emailCodeEdit:'Edit registration details',emailCodeCancel:'Cancel registration'});
Object.assign(copy.ar,{registrationUsername:'اسم المستخدم',emailCodeTitle:'تفعيل البريد الإلكتروني',emailCodeHint:'أدخل رمز التفعيل المكوّن من 6 أرقام خلال دقيقة واحدة. لا يُنشأ الحساب إلا بعد التحقق.',emailCodeLabel:'رمز التفعيل',emailCodeConfirm:'تفعيل ومتابعة',emailCodeResend:'إعادة إرسال الرمز',emailCodeLogin:'رجوع للدخول',emailCodeEdit:'تعديل بيانات التسجيل',emailCodeCancel:'إلغاء التسجيل'});
navigationReady.then(async()=>{
 if(new URLSearchParams(location.hash.slice(1)).get('email')==='verified'){
  history.replaceState(null,'',location.pathname+location.search);
  if(!currentUser){window.openAuthLogin();apiMessage('loginMessage',lang==='ar'?'تم تفعيل بريدك. ادخل باسم المستخدم أو البريد وكلمة المرور.':'Email verified. Sign in with your username or email and password.');}
  else toast(lang==='ar'?'تم تفعيل البريد الإلكتروني.':'Email verified.');
  return;
 }
 if(currentUser)return;
 // Do not bring a past OTP draft over a login screen on initial load.
 // A reload during an actual registration can still resume its verified draft.
 const savedIntent=getAuthIntent();
 let savedVerification=null;
 try{savedVerification=JSON.parse(sessionStorage.getItem('og-email-verification')||'null');}catch(error){}
 if(savedIntent!=='verify'&&(savedIntent!==null||!savedVerification?.challenge))return;
 const recoveryRevision=authViewRevision;
 try{
  if(!await recoverPendingRegistrationFor('',recoveryRevision)&&recoveryRevision===authViewRevision)clearEmailCodeState();
 }catch(error){
  if(recoveryRevision!==authViewRevision)return;
  try{
   const state=JSON.parse(sessionStorage.getItem('og-email-verification')||'null');
   if(state?.challenge&&state.expiresAt>Date.now()&&getAuthIntent()!=='login'){
    showPage('authPage');showEmailCodeStep({verification_challenge:state.challenge,...state},state.email);
   }else clearEmailCodeState();
  }catch(_error){clearEmailCodeState();}
 }
}).catch(()=>{});

Object.assign(copy.en,{adminCreateCustomer:"Create customer"});
Object.assign(copy.ar,{adminCreateCustomer:"إنشاء حساب عميل"});

// Count only the resolved public landing, never the shared shell during auth restoration.
function publicPulse(choice){
  return fetch('/api/public/pulse',{body:choice,
    method:'POST',credentials:'omit',referrerPolicy:'no-referrer',keepalive:true,signal:AbortSignal.timeout(10000),redirect:'error'
  });
}
navigationReady.then(()=>{
  if(currentUser || window.passwordRecoveryActive || !publicLandingEntry || location.hash || navigator.webdriver ||
     !['/','/index.html'].includes(location.pathname) ||
     !document.querySelector('#landing.active') || document.querySelector('#authPage.active'))return;
  const source=!document.referrer?'unknown':
    new URL(document.referrer).origin===location.origin?'internal':'external';
  return publicPulse(source);
}).catch(()=>{});

const previewAnswers={
  worked:['Preview worked','اشتغلت المعاينة'],
  start:['Getting started','بدء التجربة'],
  build:['Building the project','إنشاء المشروع'],
  preview:['Opening preview','فتح المعاينة'],
  other:['Something else','سبب آخر']
};
let feedbackClosed=false;
function inviteFeedback(host,attempt=false){
  if(feedbackClosed || !host)return;
  const existing=host.querySelector('.preview-question');
  if(existing && (!attempt || existing.open))return;
  existing?.remove();
  const box=document.createElement('details');
  box.className='preview-question';
  box.style.cssText='width:100%;max-width:32rem;margin:12px auto;padding:8px;box-sizing:border-box;font-size:14px;line-height:1.6;overflow-wrap:anywhere';
  const label=(en,ar)=>lang==='ar'?ar:en;
  const add=(tag,value)=>{
    const node=document.createElement(tag);
    node.textContent=value;box.append(node);return node;
  };
  add('summary',attempt?label('How was the preview?','كيف كانت المعاينة؟'):
    label('Tried it? Share feedback (optional)','جرّبت الموقع؟ شاركنا رأيك (اختياري)')).style.cursor='pointer';
  add('p',label('Did you get to a working preview? If not, what got in your way?','هل وصلت للمعاينة؟ وإذا وقفت عند خطوة، إيش اللي عطّلك؟'));
  add('small',label('Choose one to submit. No personal data, API keys or project code.','اختر إجابة لإرسالها. لا تشارك بيانات شخصية أو مفاتيح API أو كود المشروع.'));
  add('br','');
  const status=document.createElement('span');
  status.setAttribute('role','status');
  function close(){
    feedbackClosed=true;
    document.querySelectorAll('.preview-question').forEach(node=>node.remove());
  }
  for(const [key,pair] of Object.entries(previewAnswers)){
    const button=add('button',label(...pair));
    button.type='button';button.className='button ghost small';button.style.margin='4px';
    button.onclick=async()=>{
      const buttons=box.querySelectorAll('button');
      buttons.forEach(b=>b.disabled=true);
      status.textContent=label('Sending…','جارٍ الإرسال…');
      try{
        const result=await publicPulse(key);
        if(result.status!==204)throw Error();
        box.after(status);close();
        status.textContent=label('Thanks for your feedback!','شكرًا لمشاركتك!');
      }catch{
        status.textContent=label('Submission unconfirmed. Try again later.','لم يتأكد الإرسال. حاول لاحقًا.');
        buttons.forEach(b=>b.disabled=false);
      }
    };
  }
  const skip=add('button',label('Skip','تخطّي'));
  skip.type='button';skip.className='button ghost small';skip.onclick=close;
  box.append(status);host.append(box);
}
const welcomeFeedback=document.createElement('div');
document.getElementById('projectPreviewGuide')?.after(welcomeFeedback);
inviteFeedback(welcomeFeedback);
new MutationObserver(()=>{
  welcomeFeedback.replaceChildren();inviteFeedback(welcomeFeedback);
}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
