/* Workspace-first client interaction. All operational requests use Gateway APIs. */
(() => {
  window.workspaceFirstEnabled=true;
  const q=id=>document.getElementById(id),tr=(en,ar)=>lang==='ar'?ar:en;
  const admin=()=>['admin','owner'].includes(currentUser?.role);
  const texts=[];
  function text(tag,en,ar,cls){const node=textElement(tag,tr(en,ar),cls);texts.push([node,en,ar]);return node;}
  async function deleteOwnedProject(project,workspace){
    if(project.source_type==='github'||project.github_repository_id||project.repository)
      throw Error(tr('Disconnect the repository instead of deleting the project.','افصل المستودع بدلاً من حذف المشروع.'));
    // Browser -> Native for the conversation; Platform owns project metadata only.
    const bindingData=await api('/api/projects/'+encodeURIComponent(project.id)+'/native-binding');
    const binding=bindingData?.binding;
    if(binding){
      if(!window.nativeDirectTest?.active?.())
        throw Error(tr('Pi Native is unavailable; project not deleted.',
          'Pi Native غير متاح؛ لم يُحذف المشروع.'));
      const owned=await api('/api/workspaces/'+encodeURIComponent(binding.workspace_id));
      const directory=owned.native_directory;
      if(owned.project_id!==project.id||!directory)
        throw Error(tr('Native session directory does not match this project.',
          'مجلد جلسة Native لا يطابق هذا المشروع.'));
      const sid=binding.native_session_id;
      const endpoint='session/'+encodeURIComponent(sid);
      let exists=true;
      try{
        const current=await window.nativeDirectTest.direct(endpoint,{directory});
        if(current?.id!==sid||current.directory!==directory)
          throw Error('Native session does not match the project directory');
      }catch(error){
        if(error.status===404)exists=false;
        else throw error;
      }
      if(exists){
        const all=await window.nativeDirectTest.direct('session/status',{directory});
        if(all?.[sid]&&all[sid].type!=='idle'){
          await window.nativeDirectTest.direct(endpoint+'/abort',{method:'POST',value:{},directory});
          for(let attempt=0;attempt<10;attempt++){
            const state=await window.nativeDirectTest.direct('session/status',{directory});
            if(!state?.[sid]||state[sid].type==='idle')break;
            if(attempt===9)throw Error('Native session is still running; retry project deletion');
            await new Promise(resolve=>setTimeout(resolve,350));
          }
        }
        try{await window.nativeDirectTest.direct(endpoint,{method:'DELETE',directory});}
        catch(error){if(error.status!==404)throw error;}
        try{
          const remaining=await window.nativeDirectTest.direct(endpoint,{directory});
          if(remaining?.id===sid)throw Error('Native still reports the session after deletion');
        }catch(error){
          if(error.status!==404)throw error;
        }
      }
    }
    return api('/api/projects/'+encodeURIComponent(project.id),{
      method:'DELETE',body:JSON.stringify({
        confirm_name:project.name,confirmation:'DELETE LOCAL PROJECT'
      })
    });
  }

  function btn(id,en,ar,action,cls='button ghost small'){const node=text('button',en,ar,cls);node.id=id;node.type='button';node.onclick=async()=>{try{await action();}catch(error){toast(error.message);}};return node;}
  function title(en,ar){return text('h2',en,ar);}
  const home=document.createElement('main');home.id='workspaceHomePage';home.className='page portal-page';
  home.innerHTML='<div class="workspace-home portal-content"><div class="work-home-heading"></div><div class="home-actions"></div><section><h2 id="homeProjectsTitle"></h2><div id="homeProjects"><p role="status">Loading projects… / جارٍ تحميل المشاريع…</p></div></section></div>';
  q('app-main').append(home);
  home.querySelector('.work-home-heading').append(text('span','YOUR WORKSPACE','مساحة عملك','eyebrow'),text('h1','What will you build today?','ماذا ستبني اليوم؟'),text('p','Open a project, continue a conversation, or start something new.','افتح مشروعًا، أكمل محادثة، أو ابدأ فكرة جديدة.','lead'));
  home.querySelector('.home-actions').append(btn('homeNewProject','New project','مشروع جديد',()=>page('onboarding'),'button'),btn('homeConnections','Settings · Connections','الإعدادات · الاتصالات',()=>openConnections()));
  texts.push([q('homeProjectsTitle'),'Projects / workspaces','المشاريع / مساحات العمل']);
  const settings=document.createElement('main');settings.id='connectionsPage';settings.className='page portal-page';
  settings.innerHTML='<div class="portal-content connections-content"><div class="connections-heading"></div><div id="connectionsTabs" class="connections-tabs" role="tablist"></div><section id="connectionsProviderPanel" role="tabpanel"><div id="connectionsProviders"></div><div id="connectionsRuntime"></div><section id="connectionsWorkspace" class="manage-card"></section></section><section id="connectionsGithubPanel" role="tabpanel" hidden><div id="connectionsGithub"></div></section></div>';
  q('app-main').append(settings);q('connectionsProviders').innerHTML='<section class="manage-card"><label>Workspace / مساحة العمل<select disabled><option>Restoring workspace… / جارٍ استعادة مساحة العمل…</option></select></label><label>Search providers / البحث عن المزوّدات<input type="search" role="combobox" placeholder="Search providers…"></label><p role="status">Loading Pi providers… / جارٍ تحميل مزوّدي Pi…</p></section>';settings.querySelector('.connections-heading').append(text('h1','Settings · Connections','الإعدادات · الاتصالات'),text('p','Choose a workspace provider and use its Pi authentication method.','اختر مزوّد مساحة العمل واستخدم طريقة المصادقة المتاحة في Pi.','lead'),btn('connectionsReturn','Return to workspace','العودة لمساحة العمل',()=>activeWorkspace?page('workspacePage'):page('workspaceHomePage')));
  protectedPages.add('workspaceHomePage');protectedPages.add('connectionsPage');
  Object.assign(copy.en,{workspaceHome:'Workspace / Home',connectionsSettings:'Settings / Connections'});
  Object.assign(copy.ar,{workspaceHome:'مساحة العمل / الرئيسية',connectionsSettings:'الإعدادات / الاتصالات'});
  Object.assign(copy.en,{ui51:'Local project · shared Gateway quota',ui53:'GitHub-backed project · same quota',githubHintText:'Choose an authorized repository. Both local and GitHub projects share ONE storage quota; connect your own AI model/API.'});
  Object.assign(copy.ar,{ui51:'مشروع محلي · حصة المنصة الموحدة',ui53:'مشروع GitHub · الحصة نفسها',githubHintText:'اختر مستودعًا مصرحًا به. المحلي وGitHub يستخدمان حصة واحدة؛ يربط العميل نماذج AI ومفاتيح API الخاصة به.'});
  Object.assign(copy.en,{accountPageTitle:'My account & profile',accountPageLead:'Your details and preferences, clearly organized.',accountReturnWorkspace:'Return to workspace',accountProfileTab:'My profile',accountSecurityTab:'Security & sign-in',accountDetailsTitle:'My details & preferences',accountDetailsLead:'Contact details and display settings.',accountLanguage:'Language',accountAppearance:'Appearance',accountLight:'Light',accountDark:'Dark',accountAdditional:'Sign-in methods, storage and data policies'});
  Object.assign(copy.ar,{accountPageTitle:'حسابي وملفي الشخصي',accountPageLead:'بياناتك وتفضيلاتك، في مكان واضح وبسيط.',accountReturnWorkspace:'العودة لمساحة العمل',accountProfileTab:'ملفي الشخصي',accountSecurityTab:'الأمان والدخول',accountDetailsTitle:'بياناتي وتفضيلاتي',accountDetailsLead:'معلومات التواصل وإعدادات العرض.',accountLanguage:'اللغة',accountAppearance:'المظهر',accountLight:'فاتح',accountDark:'داكن',accountAdditional:'طرق الدخول والتخزين وسياسات البيانات'});
  Object.assign(copy.en,{adminEmailNav:'Email & Verification',adminEmailCenterTitle:'Email & Verification',adminEmailCenterLead:'Manage email delivery, verification, and support inbox securely.',adminEmailProviders:'Providers',adminEmailServices:'Services',adminEmailInbox:'Support Inbox',adminEmailRefresh:'Refresh status',adminEmailDelivery:'Email Delivery'});
  Object.assign(copy.ar,{adminEmailNav:'البريد والتحقق الإلكتروني',adminEmailCenterTitle:'البريد والتحقق الإلكتروني',adminEmailCenterLead:'إدارة إرسال البريد والتحقق من الحسابات وبريد الدعم بأمان.',adminEmailProviders:'المزوّدون',adminEmailServices:'الخدمات',adminEmailInbox:'بريد الدعم',adminEmailRefresh:'تحديث الحالة',adminEmailDelivery:'إرسال البريد الإلكتروني'});
  Object.assign(copy.en,{
    adminResendWebhookTitle:'Receive new mail from Resend',
    adminResendWebhookHelp:'Add this URL to Resend Webhooks and select email.received. Then save the signing secret shown by Resend.',
    adminResendWebhookSecretLabel:'Webhook signing secret',adminResendWebhookSave:'Save signing secret'
  });
  Object.assign(copy.ar,{
    adminResendWebhookTitle:'استقبال البريد الجديد عبر Resend',
    adminResendWebhookHelp:'أضف هذا الرابط في Webhooks داخل Resend واختر email.received، ثم احفظ سر التوقيع الذي يعرضه Resend.',
    adminResendWebhookSecretLabel:'سر توقيع Webhook',adminResendWebhookSave:'حفظ سر التوقيع'
  });
  Object.assign(copy.en,{
    adminLoadOlderFeedback:'Load older customer messages',adminMailComposeNew:'New message',adminMailComposeTo:'To',adminMailComposeSubject:'Subject',
    adminMailComposeBody:'Message',adminMailComposeSend:'Send',adminMailComposeDraft:'Save draft',
    adminMailComposeCancel:'Cancel',adminMailComposeHint:'Plain text · no attachments'
  });
  Object.assign(copy.ar,{
    adminLoadOlderFeedback:'عرض رسائل العملاء الأقدم',adminMailComposeNew:'رسالة جديدة',adminMailComposeTo:'إلى',adminMailComposeSubject:'الموضوع',
    adminMailComposeBody:'الرسالة',adminMailComposeSend:'إرسال',adminMailComposeDraft:'حفظ مسودة',
    adminMailComposeCancel:'إلغاء',adminMailComposeHint:'رسالة نصية · بدون مرفقات'
  });
  Object.assign(copy.en,{adminMailMessagesTitle:'Email messages',adminMailReceived:'Received',adminMailSent:'Sent',adminMailRefresh:'Refresh messages',adminMailConnection:'Connection diagnostics',adminMailConnectionHelp:'Messages are retrieved from Resend, not fabricated.',adminMailReadKey:'Read-capable Resend API key',adminMailSaveKey:'Save encrypted key'});
  Object.assign(copy.ar,{adminMailMessagesTitle:'رسائل البريد الإلكتروني',adminMailReceived:'الوارد',adminMailSent:'المرسل',adminMailRefresh:'تحديث الرسائل',adminMailConnection:'تفاصيل الاتصال',adminMailConnectionHelp:'تُجلب الرسائل من Resend مباشرة ولا تُعرض بيانات وهمية.',adminMailReadKey:'مفتاح Resend بصلاحية القراءة',adminMailSaveKey:'حفظ المفتاح مشفّرًا'});
  Object.assign(copy.en,{subscriptionNoRefund:'Accepted payments cannot be cancelled or refunded.',clientAccountLead:'Personal details and preferences.'});
  Object.assign(copy.ar,{subscriptionNoRefund:'المدفوعات المقبولة غير قابلة للإلغاء أو الاسترداد.',clientAccountLead:'البيانات الشخصية والتفضيلات.'});
  function navButton(id,key,icon,action){const node=document.createElement('button');node.id=id;node.dataset.go=action;node.innerHTML='<svg class="nav-icon"><use href="'+icon+'"/></svg><span data-i18n="'+key+'">'+t(key)+'</span>';node.onclick=()=>page(action);return node;}
  q('clientNav').insertBefore(navButton('clientWorkspaceHome','workspaceHome','#icon-opencode','workspaceHomePage'),q('clientNav').querySelector('button'));
  q('clientNav').querySelector('[data-client-view=dashboard]')?.remove();
  q('clientNav').querySelector('[data-client-view=ai]')?.remove();q('clientNav').querySelector('[data-client-view=github]')?.remove();
  q('clientNav').append(navButton('clientConnections','connectionsSettings','#icon-settings','connectionsPage'));
  function createSupportHistory(){
    const endpoint='/api/support/feedback';
    const root=textElement('div','','support-history');
    const status=textElement('p','','support-history-status');
    status.setAttribute('role','status');
    const list=textElement('div','','support-history-list');
    const refresh=textElement('button',tr('Refresh','تحديث'),'button ghost small');
    const more=textElement('button',tr('Load older messages','عرض الرسائل الأقدم'),'button ghost small');
    refresh.type=more.type='button';
    more.hidden=true;
    root.append(refresh,status,list,more);
    let revision=0,offset=0;
    const dateFormat=new Intl.DateTimeFormat(lang==='ar'?'ar':'en',{dateStyle:'medium',timeStyle:'short'});
    const dateLabel=value=>{
      const date=new Date(value);
      return value&&!Number.isNaN(date.getTime())?dateFormat.format(date):'';
    };
    async function load(append=false){
      const owner=currentUser?.id, token=++revision;
      const current=()=>root.isConnected&&currentUser?.id===owner&&token===revision;
      if(!current())return;
      if(!append){offset=0;list.replaceChildren();}
      refresh.disabled=more.disabled=true;
      more.hidden=true;
      status.textContent=tr('Loading messages…','جارٍ تحميل الرسائل…');
      try{
        const result=await api(endpoint+'?offset='+offset);
        if(!current())return;
        for(const item of result.items){
          const card=textElement('details','','support-history-card');
          const category=item.category==='complaint'?tr('Complaint','شكوى'):tr('Suggestion','اقتراح');
          const subject=textElement('summary','');
          subject.append(textElement('strong',category),
            textElement('small',dateLabel(item.created_at)),
            textElement('span',item.status==='replied'?tr('Replied','تم الرد'):tr('Received','تم الاستلام'),
              'support-history-state'));
          const preview=textElement('span',item.message.slice(0,110),'support-history-preview');
          subject.append(preview);
          card.append(subject);
          const body=textElement('div','','support-history-body');
          const original=textElement('p',item.message,'support-history-text');
          original.dir='auto';body.append(original);
          if(item.reply){
            const reply=textElement('section','','support-history-reply');
            reply.append(textElement('strong',tr('Support reply','رد الدعم')),
              textElement('small',dateLabel(item.replied_at)));
            const replyText=textElement('p',item.reply,'support-history-text');
            replyText.dir='auto';reply.append(replyText);body.append(reply);
          }
          card.append(body);list.append(card);
        }
        offset+=result.items.length;
        more.hidden=!result.has_more;
        status.textContent=offset?'':tr('No support messages yet.','لا توجد رسائل دعم بعد.');
      }catch{
        if(current()){
          status.textContent=tr('Could not load support messages.','تعذّر تحميل رسائل الدعم.');
          more.hidden=!append;
        }
      }finally{if(current())refresh.disabled=more.disabled=false;}
    }
    refresh.onclick=()=>void load();
    more.onclick=()=>void load(true);
    return {root,load};
  }

  let feedbackPanel=null;
  const quickSupport=q('quickSupportDialog');
  const quickSupportLauncher=q('quickSupportLauncher');
  const quickSupportBody=q('quickSupportBody');
  const quickSupportSteps={
    choices:q('quickSupportChoices'),help:q('quickSupportGuides'),contact:q('quickSupportCompose')
  };
  const quickSupportWidget=q('quickSupportWidget');
  const quickSupportNudge=q('quickSupportNudge');
  const quickSupportSearch=q('quickSupportSearch');
  const canSendSupport=()=>Boolean(currentUser&&currentUser.role!=='guest'&&!admin());
  let supportNudgeTimer,supportNudgeShown=false;
  const assistantGuides=[
    {group:['Account','الحساب'],topics:[
      ['Register and verify your email','التسجيل وتأكيد البريد',
        'Choose Create account, enter your details, then enter the verification code sent to your email. If the code does not arrive, check your spam folder and select “Resend code” on the verification screen. If you return to sign-in with an unverified account, use “Resend verification email”.',
        'اختر «إنشاء حساب»، أدخل بياناتك، ثم اكتب رمز التفعيل المرسل إلى بريدك. إذا لم يصل رمز التفعيل، راجع البريد غير المرغوب فيه واختر «إعادة إرسال الرمز» في شاشة التحقق. إذا عدت إلى شاشة الدخول وحسابك بانتظار التفعيل، استخدم «إعادة إرسال رسالة التفعيل».',
        'signup registration email code resend verification code activation email حساب تسجيل تفعيل رمز بريد جوجل Google إعادة إرسال رمز التفعيل إعادة إرسال رمز التحقق تفعيل الحساب','auth'],
      ['Sign in or recover your account','تسجيل الدخول واستعادة الحساب',
        'Use your registered sign-in method. To reset a password, use the forgotten password option and follow the email instructions.',
        'استخدم طريقة الدخول التي سجّلت بها. إذا نسيت كلمة المرور فاختر «نسيت كلمة المرور» واتبع التعليمات المرسلة إلى بريدك.',
        'login password lost reset security أمان نسيت كلمة مرور دخول استرجاع استعادة','auth'],
      ['Try the guest workspace','التجربة كضيف',
        'Choose Try as guest on the sign-in screen. You can explore an isolated temporary workspace. Create an account to keep your projects.',
        'اختر «جرّب كضيف» من شاشة الدخول لتستخدم مساحة عمل مؤقتة ومعزولة. أنشئ حسابًا للاحتفاظ بمشاريعك.',
        'demo free trial guest مؤقت تجربة مجاني ضيف','auth']
    ]},
    {group:['Plans and payments','الخطط والدفع'],topics:[
      ['Compare plans and subscribe','مقارنة الخطط والاشتراك',
        'Open the plans page to see your current access and compare the available options. Open a plan to review its details before starting a subscription.',
        'افتح صفحة الخطط لمعرفة اشتراكك الحالي ومقارنة الخيارات المتاحة. اختر خطة لمراجعة تفاصيلها قبل بدء الاشتراك.',
        'subscription pricing upgrade تجديد اشتراك باقة ترقية أسعار سعر خطة','plans'],
      ['Payment and order status','طرق الدفع ومتابعة الطلب',
        'Start from your plan to see the payment methods available for that order. If a payment is pending, check the order status before trying again. For an unresolved issue, contact the team with the order reference.',
        'ابدأ من صفحة خطتك للاطلاع على طرق الدفع المتاحة للطلب. إذا بقي الدفع معلّقًا، راجع حالة الطلب قبل المحاولة مرة أخرى. إذا استمرت المشكلة، راسل الإدارة بمرجع الطلب.',
        'billing invoice checkout charge PayPal Stripe فاتورة دفع سداد عملية إيصال رصيد طلب','plans']
    ]},
    {group:['Models and providers','النماذج والمزوّدون'],topics:[
      ['Choose a model','اختيار نموذج',
        'In a project chat, open the model picker by the message box. Choose a model available to your account. For image prompts, select a model that supports images.',
        'افتح قائمة النماذج بجانب خانة الرسالة في محادثة المشروع. اختر نموذجًا متاحًا لحسابك. إذا سترسل صورة، اختر نموذجًا يدعم الصور.',
        'ai chat model model picker نموذج نمادج اختيار تبديل صورة','workspace'],
      ['Connect a provider or replace an API key','ربط مزوّد أو استبدال مفتاح API',
        'Open provider settings and choose Add private provider. Search for a provider such as Ollama Cloud, enter your key in the named field, then choose Verify and link. Use the provider settings to replace an existing key.',
        'في إعدادات المزوّدين اختر «إضافة مزوّد خاص». ابحث عن المزوّد مثل Ollama Cloud، أدخل مفتاحه في الحقل المخصّص ثم اختر «تحقق واربط». يمكنك استبدال المفتاح من إعدادات المزوّد.',
        'Ollama NVIDIA OpenRouter DeepSeek API key provider توكن مزود ربط مفتاح انفيديا أولاما','providers'],
      ['Fix a provider or credit error','حل أخطاء المزوّد والرصيد',
        'If the provider rejects the key, check that it belongs to the selected provider. If the provider reports a usage limit or insufficient credit, check your usage with that provider or choose another available model.',
        'إذا رُفض المفتاح، تأكد أنه صادر للمزوّد الذي اخترته. إذا ظهر حد الاستخدام أو نقص الرصيد، راجع حالة الاستخدام لدى المزوّد أو اختر نموذجًا آخر متاحًا.',
        'credit quota 401 402 429 limit insufficient limit خطأ رفض رصيد معلق لا يعمل','providers']
    ]},
    {group:['Projects and tools','المشاريع والأدوات'],topics:[
      ['Create a project and manage conversations','إنشاء مشروع وإدارة المحادثات',
        'Create a project from the workspace, then open its conversation. Use the conversation controls to start a new conversation or find archived ones.',
        'أنشئ مشروعًا من مساحة العمل ثم افتح محادثته. استخدم أدوات المحادثة لبدء محادثة جديدة أو للرجوع إلى المحادثات المؤرشفة.',
        'workspace chat history archive project مساحة محادثه دردشة ارشيف أرشفة مشاريع','workspace'],
      ['Preview a project','معاينة مشروع',
        'Open the preview panel from your project. If the project needs a GitHub build, follow the approval prompt and wait for the build status. Reload the preview after the build completes.',
        'افتح لوحة المعاينة من المشروع. إذا احتاج المشروع إلى بناء على GitHub، اتبع طلب الموافقة وانتظر حالة البناء، ثم أعد تحميل المعاينة بعد اكتماله.',
        'preview build publish iframe معاينه عرض بناء تشغيل github شاشة سوداء','workspace'],
      ['Connect GitHub','ربط GitHub',
        'Open the GitHub tab in Connections to link your account. Select a repository you are authorized to access when you create or connect a project.',
        'افتح تبويب GitHub في «الاتصالات» واربط حسابك. عند إنشاء مشروع أو ربطه اختر مستودعًا لديك صلاحية الوصول إليه.',
        'git repo repository branch جيت هب جيتهاب مستودع','github'],
      ['Attach files or check storage','المرفقات ومساحة التخزين',
        'Use the paperclip in a project chat to attach supported files. If an attachment is rejected, check the file type and size shown by the uploader. Check the project files panel for storage usage.',
        'استخدم رمز المشبك في محادثة المشروع لإرفاق الملفات المدعومة. إذا رُفض المرفق، راجع نوع الملف والحجم الظاهرين في أداة الرفع. تابع استخدام التخزين من لوحة ملفات المشروع.',
        'upload download attachment image files storage limit pdf صورة رفع تحميل مرفق حصة ملف ملفات مساحة سعة','workspace'],
      ['Follow notifications and support replies','متابعة الإشعارات وردود الدعم',
        'Open the bell to review account notifications. In the platform assistant, choose My messages to follow replies from the team.',
        'افتح رمز الجرس لمراجعة إشعارات الحساب. ومن مساعد المنصة اختر «رسائلي» لمتابعة ردود الإدارة.',
        'alerts notifications ticket support suggestion complaint تنبيه اشعارات إشعارات شكوى اقتراح دعم رسالة رسائل بلاغ','messages']
    ]}
  ];
  const supportSearchKey=value=>value.toLowerCase().normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه');
  const supportActions={
    auth:['Open sign-in','فتح صفحة التسجيل والدخول',()=>page('authPage')],
    plans:['View plans','عرض الخطط',async()=>{
      if(canSendSupport())return window.openClientView('billing');
      await page('landing');q('pricingSection')?.scrollIntoView({block:'start'});
    }],
    workspace:['Open workspace','فتح مساحة العمل',()=>{
      if(!q('workspacePage').classList.contains('active'))return page(activeWorkspace?'workspacePage':'workspaceHomePage');
    }],
    providers:['Open provider settings','فتح إعدادات المزوّدين',()=>openConnections('providers')],
    github:['Open GitHub settings','فتح إعدادات GitHub',()=>openConnections('github')],
    messages:['My messages','رسائلي',()=>openQuickSupportHistory()]
  };
  function renderQuickSupportGuides(){
    const terms=supportSearchKey(quickSupportSearch.value.trim()).split(/\s+/).filter(Boolean);
    const list=q('quickSupportGuideList');
    list.replaceChildren();
    for(const section of assistantGuides){
      const matches=section.topics.filter(topic=>terms.every(term=>supportSearchKey(topic.slice(0,-1).join(' ')).includes(term)));
      if(!matches.length)continue;
      list.append(textElement('h4',tr(...section.group),'quick-support-guide-group'));
      for(const [titleEn,titleAr,bodyEn,bodyAr,,action] of matches){
        const details=document.createElement('details');
        details.setAttribute('name','quick-support-guides');
        details.append(textElement('summary',tr(titleEn,titleAr)),textElement('p',tr(bodyEn,bodyAr)));
        if(terms.length&&matches.length===1)details.open=true;
        if(action!=='messages'||canSendSupport()){
          const [actionEn,actionAr,perform]=supportActions[action];
          const button=textElement('button',tr(actionEn,actionAr),'button ghost small');
          button.type='button';
          button.onclick=async()=>{
            closeQuickSupport();
            try{await perform();}catch(error){toast(error.message);}
          };
          details.append(button);
        }
        list.append(details);
      }
    }
    q('quickSupportSearchStatus').textContent=list.childElementCount?'':tr('No matching articles. Try a different search or contact the team.',
      'لم نجد شرحًا مطابقًا. جرّب عبارة أخرى أو راسل الإدارة.');
  }
  function dismissSupportNudge(){
    window.clearTimeout(supportNudgeTimer);
    quickSupportNudge.hidden=true;
  }
  function updateQuickSupportPosition(){
    const composer=q('promptForm')?.getBoundingClientRect();
    if(q('workspacePage').classList.contains('active')&&composer?.height)
      quickSupportWidget.style.setProperty('--quick-support-above-composer',Math.min(innerHeight*.6,innerHeight-composer.top+8)+'px');
    else quickSupportWidget.style.removeProperty('--quick-support-above-composer');
    if(!quickSupportWidget.getClientRects().length||quickSupport.open){dismissSupportNudge();return;}
    if(supportNudgeShown)return;
    supportNudgeShown=true;
    try{
      if(sessionStorage.getItem('gateway-support-nudge'))return;
      sessionStorage.setItem('gateway-support-nudge','1');
    }catch{/* The in-memory flag still limits the prompt to one display. */}
    quickSupportNudge.hidden=false;
    supportNudgeTimer=window.setTimeout(dismissSupportNudge,5000);
  }
  const supportResizeObserver=new ResizeObserver(updateQuickSupportPosition);
  if(q('promptForm'))supportResizeObserver.observe(q('promptForm'));
  window.addEventListener('resize',updateQuickSupportPosition);
  const supportPageObserver=new MutationObserver(()=>requestAnimationFrame(updateQuickSupportPosition));
  for(const id of ['landing','authPage','workspacePage','workspaceHomePage','clientPage','connectionsPage']){
    const pageElement=q(id);
    if(pageElement)supportPageObserver.observe(pageElement,{attributes:true,attributeFilter:['class']});
  }
  function showQuickSupportStep(step){
    for(const [name,element] of Object.entries(quickSupportSteps))element.hidden=name!==step;
    q('quickSupportBack').hidden=step==='choices';
    q('quickSupportHistory').hidden=!canSendSupport();
    const heading={choices:'quickSupportTitle',help:'quickSupportGuidesTitle',contact:'quickSupportComposeTitle'};
    if(quickSupport.open){quickSupport.scrollTop=0;q(heading[step]).focus({preventScroll:true});}
  }
  function resetQuickSupport(){
    if(quickSupportBody.firstElementChild)feedbackPanel?.restore();
    quickSupportLauncher.setAttribute('aria-expanded','false');
    showQuickSupportStep('choices');
    quickSupportSearch.value='';
  }
  function closeQuickSupport(){
    if(!quickSupport.open)return;
    quickSupport.close();
    resetQuickSupport();
  }
  quickSupport.addEventListener('close',()=>{
    if(!quickSupport.open)resetQuickSupport();
  });
  quickSupportLauncher.onclick=()=>{
    if(admin()||quickSupport.open)return;
    dismissSupportNudge();
    q('quickSupportClose').setAttribute('aria-label',tr('Close platform assistant','إغلاق مساعد المنصة'));
    quickSupport.showModal();
    quickSupportLauncher.setAttribute('aria-expanded','true');
    showQuickSupportStep('choices');
  };
  q('quickSupportHelp').onclick=()=>{renderQuickSupportGuides();showQuickSupportStep('help');};
  quickSupportSearch.addEventListener('input',renderQuickSupportGuides);
  const visitorForm=q('quickSupportVisitorForm'),visitorMessage=q('quickSupportVisitorMessage'),visitorEmail=q('quickSupportVisitorEmail'),
    visitorCategory=q('quickSupportVisitorCategory'),visitorSend=q('quickSupportVisitorSend'),
    visitorStatus=q('quickSupportVisitorStatus');
  const updateVisitorCount=()=>{q('visitorFeedbackCount').textContent=visitorMessage.value.length+' / 4000';};
  if(visitorForm){
  visitorForm.addEventListener('input',()=>{
    updateVisitorCount();
    if(!visitorSend.disabled){visitorStatus.textContent='';delete visitorStatus.dataset.state;}
  });
  visitorForm.onsubmit=async event=>{
    event.preventDefault();
    if(visitorSend.disabled||canSendSupport()||admin())return;
    if(!visitorEmail){visitorStatus.textContent=tr('Refresh the page to use the new form.','حدّث الصفحة لاستخدام النموذج الجديد.');return;}
    if(!visitorEmail.reportValidity())return;
    const email=visitorEmail.value.trim(),value=visitorMessage.value.trim();
    if(value.length<10){
      visitorStatus.textContent=tr('Write at least 10 characters.','اكتب عشرة أحرف على الأقل.');
      visitorMessage.focus();return;
    }
    visitorSend.disabled=visitorMessage.readOnly=visitorEmail.readOnly=visitorCategory.disabled=true;
    delete visitorStatus.dataset.state;
    visitorStatus.textContent=tr('Sending…','جارٍ الإرسال…');
    try{
      // Do not attach an account session to an anonymous submission.
      const response=await fetch('/api/public/feedback',{method:'POST',credentials:'omit',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({
          category:visitorCategory.value,email,message:value
        })});
      if(response.status===429){
        visitorStatus.dataset.state='error';
        visitorStatus.textContent=tr('Too many messages. Try again in ten minutes.','كثرت الرسائل، حاول مرة أخرى بعد عشر دقائق.');
        return;
      }
      if(response.status===422){
        visitorStatus.dataset.state='error';
        visitorStatus.textContent=tr('Enter a valid email and 10–4000 characters without links or attachments.','أدخل بريدًا صحيحًا ورسالة من 10 إلى 4000 حرف دون روابط أو مرفقات.');
        return;
      }
      if(!response.ok||!(await response.json()).accepted)throw Error('Submission unconfirmed');
      visitorEmail.value='';visitorMessage.value='';updateVisitorCount();
      visitorStatus.dataset.state='success';
      visitorStatus.textContent=tr('Thank you. Your message was received. The team can reply by email.','شكرًا لك، وصلت رسالتك إلى الإدارة ويمكننا الرد عبر بريدك الإلكتروني.');
    }catch{
      visitorStatus.dataset.state='error';
      visitorStatus.textContent=tr('Could not confirm sending. Your message is still here.','تعذّر تأكيد الإرسال. رسالتك ما زالت هنا.');
    }finally{visitorSend.disabled=visitorMessage.readOnly=visitorEmail.readOnly=visitorCategory.disabled=false;}
  };
  }
  function openQuickSupportContact(){
    const registered=canSendSupport();
    q('quickSupportSignInPrompt').hidden=registered;
    if(q('quickSupportVisitorBody'))q('quickSupportVisitorBody').hidden=registered;
    quickSupportBody.hidden=!registered;
    if(!registered){showQuickSupportStep('contact');return;}
    window.renderClientSupport();
    if(!feedbackPanel)return;
    feedbackPanel.showView('new');
    feedbackPanel.move(quickSupportBody);
    showQuickSupportStep('contact');
  }
  q('quickSupportContact').onclick=q('quickSupportContactFromHelp').onclick=openQuickSupportContact;
  q('quickSupportBack').onclick=()=>{
    if(quickSupportBody.firstElementChild)feedbackPanel?.restore();
    showQuickSupportStep('choices');
  };
  q('quickSupportSignIn').onclick=()=>{closeQuickSupport();return page('authPage');};
  q('quickSupportClose').onclick=()=>{closeQuickSupport();quickSupportLauncher.focus();};
  async function openQuickSupportHistory(){
    closeQuickSupport();
    await window.openClientView('support');
    feedbackPanel?.showView('history');
  }
  q('quickSupportHistory').onclick=openQuickSupportHistory;
  window.renderClientSupport=function(){
    const userId=currentUser?.id;
    if(!userId||admin())return;
    const previous=feedbackPanel?.userId===userId?feedbackPanel:null;
    if(previous&&(previous.language===lang||previous.sending())){
      previous.refresh();
      return;
    }
    const saved=previous?.draft();
    if(quickSupportBody.firstElementChild)closeQuickSupport();
    const panel=q('clientSupportContent');
    panel.replaceChildren();
    const form=document.createElement('form');
    const category=document.createElement('select');
    category.required=true;
    category.add(new Option(tr('Suggestion','اقتراح'),'suggestion'));
    category.add(new Option(tr('Complaint','شكوى'),'complaint'));
    const categoryLabel=textElement('label',tr('Message type','نوع الرسالة'));
    categoryLabel.append(category);
    const message=document.createElement('textarea');
    message.required=true;message.minLength=10;message.maxLength=4000;message.rows=8;
    message.dir='auto';
    message.placeholder=tr('Tell us what happened or what we could improve…','صف المشكلة أو اقترح تحسينًا…');
    const messageLabel=textElement('label',tr('Your message','رسالتك'));
    const privacyHint=textElement('small',tr('Keep passwords, API keys, and payment details out of your message.',
      'احتفظ بكلمات المرور ومفاتيح API وبيانات الدفع خارج الرسالة.'),'quick-support-message-hint');
    privacyHint.id='customerFeedbackPrivacy';
    message.setAttribute('aria-describedby','customerFeedbackCount customerFeedbackPrivacy');
    const count=textElement('small','','support-character-count');
    count.id='customerFeedbackCount';
    count.dir='ltr';
    const updateCount=()=>{count.textContent=message.value.length+' / '+message.maxLength;};
    messageLabel.append(message,count,privacyHint);
    if(saved){category.value=saved.category;message.value=saved.message;}
    updateCount();
    const status=textElement('p','','support-status');
    status.setAttribute('role','status');
    const submit=textElement('button',tr('Send message','إرسال الرسالة'),'button support-send');
    submit.type='submit';
    const footer=document.createElement('footer');
    footer.append(textElement('small',tr('Track the status and replies in My messages.','تابع حالة رسالتك والردود من «رسائلي».')),submit);
    form.append(categoryLabel,messageLabel,footer,status);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(submit.disabled||currentUser?.id!==userId)return;
      const value=message.value.trim();
      if(value.length<10){
        status.textContent=tr('Write at least 10 characters.','اكتب عشرة أحرف على الأقل.');
        message.focus();
        return;
      }
      submit.disabled=message.readOnly=category.disabled=true;
      delete status.dataset.state;
      status.textContent=tr('Sending…','جارٍ الإرسال…');
      try{
        const result=await api('/api/support/feedback',{method:'POST',body:JSON.stringify({
          category:category.value,message:value
        })});
        if(currentUser?.id!==userId||!form.isConnected)return;
        if(!result.accepted)throw Error('Submission unconfirmed');
        message.value='';
        updateCount();
        status.dataset.state='success';
        status.textContent=tr('We received your message and will get back to you as soon as possible.',
          'تم استلام رسالتك. سنرد عليك في أقرب وقت ممكن.');
      }catch(error){
        if(currentUser?.id!==userId||!form.isConnected)return;
        status.dataset.state='error';
        status.textContent=error.status===429?
          tr('Please try again in ten minutes.','حاول مرة أخرى بعد عشر دقائق.'):
          error.status===503?
          tr('Support email is temporarily unavailable. Your draft is still here.',
            'بريد الدعم غير متاح حاليًا. مسوّدة رسالتك محفوظة هنا.'):
          tr('We couldn’t confirm sending. Your draft is still here.','تعذّر تأكيد الإرسال. مسوّدة رسالتك محفوظة هنا.');
      }finally{submit.disabled=message.readOnly=category.disabled=false;}
    };
    form.addEventListener('input',()=>{
      updateCount();
      if(submit.disabled)return;
      status.textContent='';
      delete status.dataset.state;
    });
    const history=createSupportHistory();
    const tabs=textElement('nav','','support-tabs');
    tabs.setAttribute('aria-label',tr('Support views','أقسام الدعم'));
    const newMessage=textElement('button',tr('New message','رسالة جديدة'),'button ghost small');
    const myMessages=textElement('button',tr('My messages','رسائلي'),'button ghost small');
    newMessage.type=myMessages.type='button';
    const body=textElement('div','','client-support-body');
    const composer=textElement('section','','client-support-composer');
    const heading=textElement('h2',tr('Write to support','أرسل رسالة إلى الدعم'));
    composer.append(heading,form);
    body.append(composer,history.root);
    let view='new';
    function showView(target){
      view=target;
      const showingHistory=view==='history';
      composer.hidden=showingHistory;history.root.hidden=!showingHistory;
      newMessage.setAttribute('aria-pressed',String(!showingHistory));
      myMessages.setAttribute('aria-pressed',String(showingHistory));
      if(showingHistory)void history.load();
    }
    newMessage.onclick=()=>showView('new');
    myMessages.onclick=()=>showView('history');
    tabs.append(newMessage,myMessages);
    panel.append(tabs,body);
    feedbackPanel={userId,language:lang,refresh:()=>{if(view==='history')void history.load();},
      sending:()=>submit.disabled,draft:()=>({category:category.value,message:message.value}),
      showView,move:target=>target.append(form),restore:()=>composer.append(form),
      addCapacityRequest(value){
        if(submit.disabled)return;
        showView('new');
        if(!message.value.includes(value)){
          const draft=message.value.trim();
          const next=draft?draft+'\n\n'+value:value;
          if(next.length<=message.maxLength)message.value=next;
        }
        updateCount();
        message.focus();
      }};
    showView('new');
  };
  window.openPreviewCapacityRequest=async message=>{
    await window.openClientView('support');
    feedbackPanel?.addCapacityRequest(message);
  };
  window.addEventListener('authentication-cleared',()=>{
    closeQuickSupport();
    q('clientSupportContent').replaceChildren();
    quickSupportBody.replaceChildren();
    feedbackPanel=null;
  });
  Object.assign(copy.en,{quickSupportTitle:'Platform assistant',quickSupportHistory:'My messages',
    quickSupportQuestion:'How can we help?',quickSupportHelp:'I need help',quickSupportContact:'Contact the team',
    quickSupportHelpHint:'Search the platform guide',quickSupportContactHint:'Send a suggestion or report a problem',
    quickSupportGuides:'Platform help',quickSupportSearch:'Search help',quickSupportBack:'Back',
    quickSupportNudge:'Need help? Open the platform assistant.',
    quickSupportAccountRequired:'Sign in instead to send a new message and track its replies from your account.',quickSupportSignIn:'Sign in',
    visitorFeedbackIntro:'Send a suggestion or report a problem without signing in.',visitorFeedbackType:'Message type',visitorFeedbackSuggestion:'Suggestion',visitorFeedbackProblem:'Report a problem',visitorFeedbackMessage:'Your message',visitorFeedbackEmail:'Email for our reply (required)',visitorFeedbackEmailHint:'We will use this email to reply to your message. No account is created and no confirmation email is sent.',visitorFeedbackPrivacy:'Text only. No links or attachments. Do not include passwords, payment details or API keys.',visitorFeedbackSend:'Send message',
    clientSupportTitle:'Contact and support',clientSupportLead:'Send feedback and follow its status and replies from your account.',adminProjects:'Customer projects',adminProjectName:'Project',adminProjectSource:'Source',
    adminProjectActivity:'Last workspace activity',feedbackAdminTitle:'Administration emails',
    feedbackRecipientLabel:'Complaints and suggestions recipient',feedbackSave:'Save recipient'});
  Object.assign(copy.ar,{quickSupportTitle:'مساعد المنصة',quickSupportHistory:'رسائلي',
    quickSupportQuestion:'كيف نقدر نساعدك؟',quickSupportHelp:'أحتاج مساعدة',quickSupportContact:'أريد مراسلة الإدارة',
    quickSupportHelpHint:'ابحث في دليل استخدام المنصة',quickSupportContactHint:'أرسل اقتراحًا أو بلّغ عن مشكلة',
    quickSupportGuides:'دليل استخدام المنصة',quickSupportSearch:'ابحث في دليل المساعدة',quickSupportBack:'رجوع',
    quickSupportNudge:'تحتاج مساعدة؟ افتح مساعد المنصة.',
    quickSupportAccountRequired:'سجّل الدخول بدلًا من ذلك لإرسال رسالة جديدة ومتابعة الرد من حسابك.',quickSupportSignIn:'تسجيل الدخول',
    visitorFeedbackIntro:'أرسل اقتراحًا أو بلّغ عن مشكلة دون تسجيل الدخول.',visitorFeedbackType:'نوع الرسالة',visitorFeedbackSuggestion:'اقتراح',visitorFeedbackProblem:'بلاغ عن مشكلة',visitorFeedbackMessage:'رسالتك',visitorFeedbackEmail:'بريدك الإلكتروني للرد (إلزامي)',visitorFeedbackEmailHint:'نستخدم بريدك للرد على رسالتك فقط، دون إنشاء حساب أو إرسال رسالة تأكيد.',visitorFeedbackPrivacy:'رسالة نصية فقط، دون روابط أو مرفقات. لا تذكر كلمات مرور أو مفاتيح API أو بيانات دفع.',visitorFeedbackSend:'إرسال الرسالة',
    clientSupportTitle:'التواصل والدعم',clientSupportLead:'أرسل رسالة إلى الدعم وتابع حالتها والرد عليها من حسابك.',adminProjects:'مشاريع العملاء',adminProjectName:'المشروع',adminProjectSource:'المصدر',
    adminProjectActivity:'آخر نشاط لمساحة العمل',feedbackAdminTitle:'بريد الإدارة',
    feedbackRecipientLabel:'بريد استقبال الشكاوى والاقتراحات',feedbackSave:'حفظ بريد الاستقبال'});
  const oldClientView=window.openClientView;
  window.openClientView=name=>['ai','github'].includes(name)?openConnections(name==='ai'?'providers':'github'):oldClientView(name);
  q('clientNav').querySelectorAll('[data-client-view]').forEach(button=>button.onclick=()=>window.openClientView(button.dataset.clientView));
  q('adminNav').querySelectorAll('[data-admin-view]').forEach(button=>button.onclick=()=>window.openAdminView(button.dataset.adminView));
  Object.assign(copy.en,{adminMailUnanswered:'Awaiting reply'});
  Object.assign(copy.ar,{adminMailUnanswered:'بانتظار الرد'});
  let serviceOwner=null,serviceRevision=0;
  let emailProviderConfig={},emailStatus=null;
  function showEmailProvider(provider){
    const cfg=emailProviderConfig[provider]||{};
    const brevo=provider==='brevo';
    q('adminSmtpHost').value=brevo?'https://api.brevo.com/v3/smtp/email':'smtp.resend.com';
    q('adminSmtpPort').value=brevo?'':'587';q('adminSmtpPort').disabled=brevo;
    q('adminSmtpUsername').value=brevo?'':'resend';q('adminSmtpTls').value=brevo?'https':'starttls';
    q('adminSenderEmail').value=cfg.sender||'no-reply@opencode-gateway.codes';
    q('adminSenderName').value=cfg.sender_name||'Pi Gateway';
    q('adminSmtpSecret').value='';
    q('adminSmtpSave').disabled=!['resend','brevo'].includes(provider)||emailStatus?.settings_schema_ready===false||emailStatus?.credential_storage_ready===false;
    q('adminSmtpTest').disabled=!emailStatus?.configured||provider!==emailStatus.provider;
    if(q('adminEmailTransportNote'))q('adminEmailTransportNote').textContent=brevo?
      tr('Brevo uses its HTTPS API key, not an SMTP key. Sender authorization in Brevo is still required. The mailbox below continues to read Resend; switching senders does not migrate mail.','يستخدم Brevo مفتاح API عبر HTTPS وليس مفتاح SMTP. يجب توثيق المرسل لدى Brevo. يظل صندوق البريد أدناه تابعًا لـResend؛ تبديل الإرسال لا ينقل الرسائل.'):
      tr('Resend SMTP defaults are ready. Add the API key and save. Sending-only keys cannot read mail; mailbox access requires an appropriately authorized read key.','إعدادات Resend SMTP جاهزة. أضف مفتاح API واحفظ. مفتاح الإرسال فقط لا يقرأ البريد؛ القراءة تحتاج مفتاحًا بالصلاحية المناسبة.');
  }

  function renderSavedKeys(keys){
    const host=q('adminSavedKeys');if(!host)return;
    host.replaceChildren();
    const labels={resend:'Resend',brevo:'Brevo'};
    const rows=keys||[];
    for(const k of rows){
      const row=document.createElement('div');row.className='saved-key-row';row.setAttribute('role','listitem');
      const info=textElement('div');
      const name=textElement('strong',(labels[k.provider]||k.provider)+(k.active?tr(' · active',' · نشط'):''));
      const detail=textElement('small',k.configured?tr('Key: ','المفتاح: ')+(k.key_masked||'')+' · '+(k.sender||''):tr('Not configured','غير مهيّأ'));
      info.append(name,detail);
      const actions=textElement('div','','saved-key-actions');
      const edit=document.createElement('button');edit.type='button';edit.className='button ghost small';edit.textContent=tr('Edit','تعديل');
      edit.onclick=()=>{
        q('adminEmailProvider').value=k.provider;showEmailProvider(k.provider);
        q('adminSmtpSecret').focus();
        q('adminServiceNotice').textContent=tr('Enter a new key to replace the saved '+(labels[k.provider]||k.provider)+' key, then save.','أدخل مفتاحًا جديدًا لاستبدال مفتاح '+(labels[k.provider]||k.provider)+' المحفوظ، ثم احفظ.');
      };
      const del=document.createElement('button');del.type='button';del.className='button ghost small';del.textContent=tr('Delete','حذف');del.disabled=!k.configured;
      del.onclick=async()=>{
        const owner=currentUser.id;
        const approved=await window.confirmAction(tr('Delete the saved '+(labels[k.provider]||k.provider)+' API key?','حذف مفتاح API المحفوظ لمزوّد '+(labels[k.provider]||k.provider)+'؟'));
        if(!approved||!admin()||currentUser.id!==owner)return;
        del.disabled=true;
        try{
          await api('/api/admin/service-integrations/provider-keys/'+encodeURIComponent(k.provider),{method:'DELETE'});
          if(!admin()||currentUser.id!==owner)return;
          q('adminServiceNotice').textContent=tr('Deleted the saved '+(labels[k.provider]||k.provider)+' key.','حُذف مفتاح '+(labels[k.provider]||k.provider)+' المحفوظ.');
          await loadServiceCenter();
        }catch(error){if(admin()&&currentUser.id===owner)q('adminServiceNotice').textContent=error.message;}
        finally{if(admin()&&currentUser.id===owner)del.disabled=false;}
      };
      actions.append(edit,del);row.append(info,actions);host.append(row);
    }
    if(!rows.length)host.append(textElement('p',tr('No saved provider keys yet.','لا توجد مفاتيح مزوّد محفوظة بعد.'),'saved-keys-empty'));
  }

  async function loadFeedbackRecipient(owner){
    const form=q('feedbackRecipientForm'),field=q('feedbackRecipient');
    const button=q('feedbackRecipientSave'),status=q('feedbackRecipientStatus');
    const endpoint='/api/admin/service-integrations/feedback-recipient';
    const isOwner=()=>admin()&&currentUser?.id===owner;
    const describe=result=>!result.email?
      tr('Add the inbox that should receive customer messages.','أضف البريد الذي تريد استقبال رسائل العملاء عليه.'):
      result.sender_configured?
      tr('Recipient and sender configured. Send a test message to confirm receipt.',
        'بريد الاستقبال ومزوّد الإرسال مهيّآن. أرسل رسالة تجريبية لتأكيد وصولها.'):
      tr('Recipient saved. Configure an email provider to receive messages.',
        'بريد الاستقبال محفوظ. اضبط مزوّد إرسال البريد لتصلك الرسائل.');
    const feedbackAddress=q('mailboxFeedbackAddress');
    const showAddress=email=>{
      const address=String(email||'').trim();
      feedbackAddress.hidden=!address.toLowerCase().endsWith('@opencode-gateway.codes')||
        address.toLowerCase()==='support@opencode-gateway.codes';
      feedbackAddress.textContent=feedbackAddress.hidden?'':address;
    };
    showAddress('');
    field.value='';status.textContent='';button.disabled=true;
    try{
      const result=await api(endpoint);
      if(!isOwner())return;
      field.value=result.email||'';
      showAddress(result.email);
      status.textContent=describe(result);
      button.disabled=false;
    }catch{
      if(isOwner())status.textContent=tr('Could not load the recipient.','تعذّر تحميل بريد الاستقبال.');
      return;
    }
    form.onsubmit=async event=>{
      event.preventDefault();
      if(!isOwner()||button.disabled)return;
      button.disabled=true;
      try{
        const result=await api(endpoint,{method:'PUT',body:JSON.stringify({email:field.value.trim()})});
        if(!isOwner())return;
        field.value=result.email;
        showAddress(result.email);
        status.textContent=describe(result);
      }catch{
        if(isOwner())status.textContent=tr('Could not save the recipient.','تعذّر حفظ بريد الاستقبال.');
      }finally{if(isOwner())button.disabled=false;}
    };
  }

  async function loadServiceCenter(){
    if(!admin())return;
    const notice=q('adminServiceNotice');if(!notice)return;
    const owner=currentUser.id,revision=++serviceRevision;
    void loadFeedbackRecipient(owner);
    if(serviceOwner!==owner){
      serviceOwner=owner;
      for(const id of ['adminInboxMessages','adminMailReader'])q(id)?.replaceChildren();
      for(const id of ['adminComposeTo','adminComposeSubject','adminComposeBody','adminSmtpSecret','adminInboxApiKey'])if(q(id))q(id).value='';
      if(q('adminMailCompose'))q('adminMailCompose').hidden=true;
      if(q('adminMailComposeBackdrop'))q('adminMailComposeBackdrop').hidden=true;
      if(q('adminMailSendReceipt'))q('adminMailSendReceipt').textContent='';
    }
    try{
      const data=await api('/api/admin/service-integrations');if(!admin()||currentUser.id!==owner||revision!==serviceRevision)return;const e=data.email||{};
      notice.textContent=e.configured?tr('Email configured · delivery not yet tested','البريد مهيّأ · لم يُختبر التسليم بعد'):tr('Email delivery is not configured','إرسال البريد غير مهيّأ');if(e.settings_schema_ready===false)notice.textContent+=' · '+tr('Apply TEST migration 0021 before saving settings','يلزم تطبيق ترحيل TEST رقم 0021 قبل حفظ الإعدادات');
      emailStatus=e;emailProviderConfig=e.provider_configurations||{[e.provider||'resend']:e};
      q('adminEmailProvider').value=['resend','brevo'].includes(e.provider)?e.provider:'smtp';showEmailProvider(q('adminEmailProvider').value);
      renderSavedKeys(e.saved_provider_keys||[]);
      q('adminSmtpTest').title=e.configured?tr('Sends one real test email to the specified recipient','يرسل رسالة اختبار حقيقية واحدة إلى العنوان المحدد'):tr('Save the selected provider API key first','احفظ مفتاح API للمزوّد المختار أولاً');
      if(!e.credentials_configured)notice.textContent+=' · '+tr('Selected provider API key is missing. Verification messages cannot be sent.','مفتاح API للمزوّد المختار غير موجود. لا يمكن إرسال رسائل التفعيل.');
      if(e.credential_storage_ready===false)notice.textContent+=' · '+tr('Gateway credential encryption is not configured.','تشفير اعتمادات Gateway غير مُعدّ.');
      if(!q('adminSmtpTestRecipient').value)q('adminSmtpTestRecipient').value=currentUser.email||'';
      q('adminSmtpTest').onclick=async()=>{
      const button=q('adminSmtpTest'),field=q('adminSmtpTestRecipient'),status=q('adminServiceNotice');
      if(button.disabled||!admin())return;
      const to=field.value.trim();if(!to||!field.reportValidity()){status.textContent=tr('Enter a valid test recipient you control.','أدخل بريد اختبار صحيحًا تملكه.');return;}
      const owner=currentUser.id;button.disabled=true;status.textContent=tr('Sending one test email…','جارٍ إرسال رسالة اختبار واحدة…');
      try{
        const result=await api('/api/admin/service-integrations/send-email',{method:'POST',body:JSON.stringify({to,subject:'Pi Gateway TEST · email delivery test',body:'This is a test email requested from the TEST administration panel. SMTP acceptance does not prove inbox delivery. No action is required.'})});
        if(!admin()||currentUser.id!==owner)return;
        if(!result.sent)throw Error(tr('Sending was not confirmed.','لم يُؤكد الإرسال.'));
        status.textContent=tr('The selected provider accepted the test email. Check the recipient inbox and spam folder to confirm delivery.','قبل المزوّد المختار رسالة الاختبار. تحقق من الوارد والبريد المزعج لدى المستلم لتأكيد وصولها.');
      }catch(error){if(admin()&&currentUser.id===owner)status.textContent=error.message;}
      finally{if(admin()&&currentUser.id===owner)button.disabled=false;}
    };
    q('adminSmtpSecret').value='';
      const captionsAr={registration_verification:'التحقق من الحساب الجديد',password_reset:'استعادة كلمة المرور',github_connection_verification:'التحقق من ربط GitHub',welcome_email:'رسائل الترحيب',subscription_expiry:'انتهاء الاشتراك',low_balance:'انخفاض الرصيد',account_suspension:'تعليق الحساب',payment_receipt:'إيصالات الدفع',renewal_reminder:'تذكير التجديد',system_updates:'تحديث النظام',login_security:'تنبيه دخول جديد',password_changed:'تغيير كلمة المرور',email_changed:'تغيير البريد',payment_failed:'فشل الدفع',trial_expiring:'قرب انتهاء الفترة التجريبية',support_received:'رسالة دعم جديدة',support_unanswered:'رسائل دون رد',service_incident:'أعطال الخدمة',mail_delivery_failure:'فشل تسليم البريد',unusual_activity:'نشاط غير معتاد',backup_status:'حالة النسخ الاحتياطي'};
      const captionsEn={registration_verification:'New account verification',password_reset:'Password reset',github_connection_verification:'GitHub connection verification',welcome_email:'Welcome email',subscription_expiry:'Subscription expiry',low_balance:'Low balance',account_suspension:'Account suspension',payment_receipt:'Payment receipt',renewal_reminder:'Renewal reminder',system_updates:'System updates',login_security:'New sign-in alert',password_changed:'Password changed',email_changed:'Email changed',payment_failed:'Payment failed',trial_expiring:'Trial expiring',support_received:'New support message',support_unanswered:'Unanswered support',service_incident:'Service incidents',mail_delivery_failure:'Mail delivery failure',unusual_activity:'Unusual activity',backup_status:'Backup status'};
      const host=q('adminServiceToggles');
      const metrics=textElement('section','','admin-service-monitoring');
      const grid=textElement('div','','stat-grid admin-report-cards');
      metrics.append(textElement('h2',tr('Support and delivery','متابعة الدعم والإرسال')),grid);
      const monitoring=data.monitoring||{};
      const unanswered=textElement('article','');
      unanswered.append(textElement('small',tr('Support requests awaiting reply','طلبات الدعم بانتظار الرد')),
        textElement('b',String(monitoring.unanswered??'—')));
      const openRequests=textElement('button',tr('Review requests','مراجعة الطلبات'),'button ghost small');
      openRequests.type='button';openRequests.onclick=()=>q('adminMailUnanswered').click();unanswered.append(openRequests);
      const delivery=textElement('article','');
      delivery.append(textElement('small',tr('Unconfirmed operational emails · last 30 days','رسائل التشغيل غير مؤكدة الإرسال · آخر 30 يومًا')),
        textElement('b',String(monitoring.unconfirmed_submissions??'—')),
        textElement('small',tr('Based on Gateway notification receipts.','من سجل إرسال الإشعارات في البوابة.')));
      const deliveryReview=textElement('button',tr('Review submissions','مراجعة محاولات الإرسال'),'button ghost small');
      deliveryReview.type='button';delivery.append(deliveryReview);
      const report=textElement('section','','admin-service-delivery-review');report.hidden=true;
      deliveryReview.setAttribute('aria-expanded','false');
      deliveryReview.onclick=async()=>{
        report.hidden=!report.hidden;deliveryReview.setAttribute('aria-expanded',String(!report.hidden));
        if(report.hidden)return;
        const heading=textElement('h3',tr('Unconfirmed operational emails','رسائل التشغيل غير مؤكدة الإرسال'));
        const reportStatus=textElement('p',tr('Loading submission records…','جارٍ تحميل سجل الإرسال…'),'admin-feedback');
        reportStatus.setAttribute('role','status');report.replaceChildren(heading,reportStatus);
        try{
          const records=await api('/api/admin/service-integrations/notification-receipts');
          if(!report.contains(reportStatus)||!admin()||currentUser.id!==owner)return;
          if(!records.available){reportStatus.textContent=tr('The submission log is unavailable.','سجل الإرسال غير متاح.');return;}
          if(!records.items.length){reportStatus.textContent=tr('No unconfirmed submissions in the last 30 days.','لا توجد محاولات إرسال غير مؤكدة خلال آخر 30 يومًا.');return;}
          reportStatus.textContent=records.has_more?tr('Latest 50 records.','أحدث 50 سجلًا.'):'';
          const list=textElement('ul','','admin-service-list');
          const datetime=new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short'});
          for(const record of records.items){
            const title=(lang==='ar'?captionsAr:captionsEn)[record.service_id]||record.service_id;
            const item=textElement('li','','admin-service-item');
            item.append(textElement('strong',title),textElement('small',datetime.format(new Date(record.created_at))));list.append(item);
          }
          report.append(list);
        }catch{
          if(report.contains(reportStatus))reportStatus.textContent=tr('Could not load submission records.','تعذّر تحميل سجل الإرسال.');
        }
      };
      grid.append(unanswered,delivery);
      metrics.append(report);
      const settings=textElement('section','','admin-service-settings');
      settings.append(textElement('h2',tr('Email notification settings','إعدادات الإشعارات البريدية')));
      const list=textElement('ul','','admin-service-list');settings.append(list);host.replaceChildren(metrics,settings);
      for(const item of data.services||[]){
        const caption=(lang==='ar'?captionsAr:captionsEn)[item.id]||item.id;
        const card=textElement('li','','admin-service-item');
        const info=textElement('div','','admin-service-info');
        const title=textElement('strong',caption),state=textElement('span','','admin-service-state');
        const detail=textElement('small','','admin-service-detail');
        info.append(title,detail);
        const controls=textElement('div','','admin-service-actions');
        controls.append(state);card.append(info,controls);list.append(card);
        const manual=item.reason==='Manual administrator report';
        let reportButton=null;
        const describe=()=>{
          const ready=item.delivery_ready??e.sending_ready;
          const status=!item.available?'unavailable':!item.enabled?'off':ready===false?'warning':'on';
          state.dataset.state=status;
          state.textContent={unavailable:tr('Unavailable','غير متاح'),off:tr('Off','متوقف'),warning:tr('Enabled · sender not ready','مفعّل · المرسل غير جاهز'),on:tr('Enabled','مفعّل')}[status];
          if(item.reason==='Apply migration 0027'||item.reason==='Apply migration 0029')detail.textContent=tr('Database update required.','يلزم تحديث قاعدة البيانات.');
          else if(item.id==='github_connection_verification')detail.textContent=tr('Required to connect a new GitHub account.','مطلوب لربط حساب GitHub جديد.');
          else if(item.id==='support_received')detail.textContent=tr('Requires access to the Resend inbox.','يتطلب صلاحية قراءة صندوق Resend.');
          else if(manual)detail.textContent=tr('Sent manually by an administrator.','يرسله المدير يدويًا.');
          else if(!item.available)detail.textContent=tr('The event source is currently unavailable.','مصدر الحدث غير متاح حاليًا.');
          if(reportButton)reportButton.disabled=!item.enabled||ready===false;
        };
        if(item.editable&&item.available){
          const toggle=document.createElement('input');toggle.type='checkbox';toggle.setAttribute('role','switch');toggle.checked=Boolean(item.enabled);
          toggle.setAttribute('aria-label',caption);controls.prepend(toggle);
          toggle.onchange=async()=>{
            if(!admin()||currentUser.id!==owner)return;
            const previous=Boolean(item.enabled),requested=toggle.checked;toggle.disabled=true;
            try{
              const saved=await api('/api/admin/service-integrations/services/'+encodeURIComponent(item.id),{method:'PUT',body:JSON.stringify({enabled:requested})});
              if(!admin()||currentUser.id!==owner)return;
              item.enabled=Boolean(saved.enabled);toggle.checked=item.enabled;describe();notice.textContent=tr('Service preference saved.','حُفظ إعداد الخدمة.');
            }catch(error){if(admin()&&currentUser.id===owner){toggle.checked=previous;notice.textContent=error.message;}}
            finally{if(admin()&&currentUser.id===owner)toggle.disabled=false;}
          };
        }
        if(item.available&&manual){
          reportButton=textElement('button',tr('Send me a report','أرسل تقريرًا إلى بريدي'),'button ghost small');reportButton.type='button';
          reportButton.onclick=async()=>{
            const detail=await window.requestInput(tr('Report text. The report is sent to your own admin email.','نص التقرير. يُرسل إلى بريد حسابك الإداري.'));
            if(!detail?.trim()||!admin()||currentUser.id!==owner)return;
            reportButton.disabled=true;
            try{
              const result=await api('/api/admin/service-integrations/services/'+encodeURIComponent(item.id)+'/report',{method:'POST',body:JSON.stringify({user_id:owner,event_id:crypto.randomUUID(),detail:detail.trim()})});
              if(currentUser?.id===owner)notice.textContent=result.accepted?tr('Accepted by the email provider.','قبل المزوّد رسالة التقرير.'):tr('Sending was not confirmed.','لم يتأكد إرسال التقرير.');
            }catch(error){if(currentUser?.id===owner)notice.textContent=error.message;}
            finally{if(currentUser?.id===owner)describe();}
          };controls.append(reportButton);
        }
        describe();
      }
    }catch(error){if(admin()&&currentUser.id===owner&&revision===serviceRevision)notice.textContent=error.message;}
  }
  window.gatewayLoadServiceCenter=loadServiceCenter;
  if(q('adminServiceCenter')){
    q('adminServiceRefresh')?.addEventListener('click',loadServiceCenter);
    const serviceTabs=q('adminServiceCenter').querySelectorAll('[data-service-tab]');
    function selectServiceTab(tab){
      q('adminProvidersTab').hidden=tab!=='providers';
      q('adminServicesTab').hidden=tab!=='services';
      q('adminInboxTab').hidden=tab!=='inbox';
      q('feedbackRecipientForm').parentElement.hidden=tab!=='providers';
      for(const button of serviceTabs)button.setAttribute('aria-pressed',String(button.dataset.serviceTab===tab));
      if(tab==='inbox')readSupportInbox();
      if(tab==='services')loadServiceCenter();
    }
    for(const button of serviceTabs)button.addEventListener('click',()=>selectServiceTab(button.dataset.serviceTab));
    let mailFolder='received';
    let currentDraftId=null;
    let composeReturnFocus=null;
    function setComposeOpen(open,focusId){
      const panel=q('adminMailCompose');
      if(open&&panel.hidden)composeReturnFocus=document.activeElement;
      panel.hidden=!open;q('adminMailComposeBackdrop').hidden=!open;
      if(open&&focusId)q(focusId).focus();
      if(!open&&composeReturnFocus?.isConnected)composeReturnFocus.focus();
    }

    let mailRevision=0, readerRevision=0;
    const mailAlive=owner=>admin()&&currentUser?.id===owner&&q('adminInboxTab')?.isConnected;
    function updateMailFolders(){
      for(const [id,folder] of [['adminMailReceived','received'],['adminMailSent','sent'],['adminMailDrafts','drafts'],['adminMailArchive','archive'],['adminMailTrash','trash'],['adminMailComplaints','complaint'],['adminMailSuggestions','suggestion'],['adminMailUnanswered','unanswered']]){
        if(mailFolder===folder)q(id).setAttribute('aria-current','page');else q(id).removeAttribute('aria-current');
      }
      const draftLabel=tr('Drafts','المسودّات');
      q('adminMailDrafts').textContent=draftLabel;
      const title=q('adminMailFolderTitle');
      const labels={received:tr('Inbox','الوارد'),sent:tr('Sent','المرسل'),drafts:draftLabel,
        archive:tr('Archive','الأرشيف'),trash:tr('Trash','المحذوفات'),
        complaint:tr('Complaints','الشكاوى'),suggestion:tr('Suggestions','الاقتراحات'),unanswered:tr('Awaiting reply','بانتظار الرد')};
      q('adminMailArchive').textContent=labels.archive;
      q('adminMailTrash').textContent=labels.trash;
      q('adminMailComplaints').textContent=labels.complaint;
      q('adminMailSuggestions').textContent=labels.suggestion;
      q('adminMailUnanswered').textContent=labels.unanswered;
      title.textContent=labels[mailFolder];
    }
    function filterMail(){
      const term=q('adminMailSearch').value.trim().toLocaleLowerCase();
      for(const row of q('adminInboxMessages').querySelectorAll('[data-mail-search]'))row.hidden=!row.dataset.mailSearch.includes(term);
    }
    function preserveCompose(){
      if(q('adminComposeTo').value||q('adminComposeSubject').value||q('adminComposeBody').value){
        setComposeOpen(true);
        q('adminComposeStatus').textContent=tr('Finish or save the current draft before opening another message.','أكمل المسودة الحالية أو احفظها قبل إنشاء رسالة أخرى.');return false;
      }
      return true;
    }
    const feedbackEndpoint='/api/admin/support/feedback';
    const olderFeedback=q('adminLoadOlderFeedback');
    let incomingFeedback=[];
    function formatMailDate(value){
      const date=new Date(value);
      return !value||Number.isNaN(date.getTime())?value||'':
        new Intl.DateTimeFormat(lang==='ar'?'ar':'en',{dateStyle:'medium',timeStyle:'short'}).format(date);
    }
    function mailMetadata(fields){
      const details=textElement('dl','','mailbox-message-details');
      for(const [label,value] of fields){
        if(!value)continue;
        const entry=textElement('div','');
        entry.append(textElement('dt',label),textElement('dd',value));
        details.append(entry);
      }
      return details;
    }
    const feedbackState=item=>item.status==='replied'?tr('Replied','تم الرد'):tr('Received','تم الاستلام');
    const supportCategory=folder=>folder==='complaint'||folder==='suggestion'?folder:null;
    async function loadIncomingMail(endpoint,folder,older){
      const previous=older?incomingFeedback:[];
      const category=supportCategory(folder);
      const unanswered=folder==='unanswered';
      const placement=category||unanswered?'received':folder;
      const feedbackQuery=new URLSearchParams({folder:placement,offset:String(previous.length)});
      if(category)feedbackQuery.set('category',category);
      if(unanswered)feedbackQuery.set('unanswered','true');
      const externalRequest=category||unanswered?Promise.resolve({configured:true,items:[]}):api(endpoint+'?folder='+placement);
      const feedbackRequest=folder==='received'?Promise.resolve({items:[]}):api(feedbackEndpoint+'?'+feedbackQuery);
      const [mail,feedback]=await Promise.allSettled([externalRequest,feedbackRequest]);
      const support=previous.concat(feedback.status==='fulfilled'?feedback.value.items:[]);
      const external=mail.status==='fulfilled'?mail.value.items:[];
      const items=external.concat(support.map(item=>({
        ...item,feedback:true,from:item.visitor?(item.email?tr('Visitor','زائر')+' · '+item.email:tr('Visitor · no email','زائر · بلا بريد')):item.email,preview:item.message,
        subject:item.visitor?(item.category==='complaint'?tr('Visitor problem report','بلاغ مشكلة من زائر'):tr('Visitor suggestion','اقتراح من زائر')):
          (item.category==='complaint'?tr('Customer complaint','شكوى عميل'):tr('Customer suggestion','اقتراح عميل'))
      })));
      items.sort((left,right)=>(Date.parse(right.created_at)||0)-(Date.parse(left.created_at)||0));
      const errors=[];
      if(mail.status==='rejected')errors.push(tr('Email inbox: ','وارد البريد: ')+mail.reason.message);
      else if(mail.value.warning)errors.push(tr('Resend listing: ','قائمة Resend: ')+mail.value.warning);
      else if(!mail.value.configured)errors.push(tr('Configure the Resend reading key to load email.','اضبط مفتاح قراءة Resend لتحميل البريد.'));
      if(feedback.status==='rejected')errors.push(tr('Customer messages could not be loaded.','تعذّر تحميل رسائل العملاء.'));
      return {configured:true,items,errors,support,hasOlderFeedback:Boolean(feedback.value?.has_more)||
        (older&&feedback.status==='rejected'),has_more:Boolean(mail.value?.has_more||feedback.value?.has_more)};
    }
    function renderFeedbackReply(reader,item,selected,updateRow){
      const section=textElement('section','','support-history-reply');
      function showReply(reply){
        section.replaceChildren(textElement('strong',tr('Support reply','رد الدعم')));
        const message=textElement('p',reply,'support-history-text');
        message.dir='auto';section.append(textElement('small',formatMailDate(item.replied_at)),message);
      }
      reader.append(section);
      if(item.reply){showReply(item.reply);return;}
      const form=document.createElement('form');
      const label=textElement('label',tr('Reply in the customer account','الرد داخل حساب العميل'));
      const field=document.createElement('textarea');
      field.required=true;field.maxLength=4000;field.rows=4;field.dir='auto';
      const publish=textElement('button',tr('Publish reply','نشر الرد'),'button');
      publish.type='submit';label.append(field);
      const status=textElement('p','');status.setAttribute('role','status');
      form.append(label,publish,status);section.append(form);
      form.onsubmit=async event=>{
        event.preventDefault();
        if(!selected()||publish.disabled||!field.value.trim())return;
        publish.disabled=field.readOnly=true;
        try{
          const result=await api(feedbackEndpoint+'/'+encodeURIComponent(item.id)+'/reply',{
            method:'POST',body:JSON.stringify({message:field.value.trim()})});
          Object.assign(item,result);updateRow();
          if(selected()){
            if(mailFolder==='unanswered')await readSupportInbox();
            else showReply(result.reply);
          }
        }catch(error){
          if(selected())status.textContent=error.status===409?
            tr('A reply already exists. Refresh messages.','يوجد رد منشور لهذه الرسالة. حدّث القائمة.'):
            tr('Could not publish the reply.','تعذّر نشر الرد.');
        }finally{publish.disabled=field.readOnly=false;}
      };
    }
    function renderMailActions(reader, item, endpoint, folder, selected){
      const actions=textElement('div','','mailbox-message-actions');
      const status=textElement('p','');status.setAttribute('role','status');
      const choices=[];
      if(folder==='received')choices.push(['archive',tr('Archive','أرشفة')]);
      if(folder!=='received')choices.push(['received',tr('Restore to inbox','استعادة إلى الوارد')]);
      if(folder!=='trash')choices.push(['trash',tr('Move to trash','نقل إلى المحذوفات')]);
      const buttons=[];
      for(const [target,label] of choices){
        const button=textElement('button',label,'button ghost small');button.type='button';
        buttons.push(button);actions.append(button);
        button.onclick=async()=>{
          if(!selected()||button.disabled)return;
          buttons.forEach(action=>{action.disabled=true;});
          try{
            await api((item.feedback?feedbackEndpoint:endpoint)+'/'+encodeURIComponent(item.id)+'/folder',{
              method:'PUT',body:JSON.stringify({folder:target})});
            if(selected())await readSupportInbox();
          }catch(error){if(selected())status.textContent=error.message;}
          finally{buttons.forEach(action=>{action.disabled=false;});}
        };
      }
      reader.append(actions,status);
    }
    async function readSupportInbox(older=false){
      if(!admin())return;
      const owner=currentUser.id,revision=++mailRevision,folder=mailFolder;
      ++readerRevision;updateMailFolders();
      const status=q('adminInboxStatus'),list=q('adminInboxMessages'),reader=q('adminMailReader');
      const current=()=>mailAlive(owner)&&mailRevision===revision&&mailFolder===folder;
      olderFeedback.hidden=true;
      delete status.dataset.state;
      status.textContent=tr('Loading messages…','جارٍ تحميل الرسائل…');list.replaceChildren();reader.replaceChildren();
      q('adminInboxTab').querySelector('.mailbox')?.classList.remove('has-selection');
      reader.append(textElement('p',tr('Select a message to read','اختر رسالة لقراءتها'),'mailbox-empty'));
      try{
        const sent=folder==='sent',drafts=folder==='drafts';
        const endpoint='/api/admin/service-integrations/'+(drafts?'drafts':sent?'sent-emails':'support-inbox');
        const incoming=!sent&&!drafts;
        const result=incoming?await loadIncomingMail(endpoint,folder,older===true):await api(endpoint);
        if(!current())return;
        if(incoming){
          incomingFeedback=result.support;
          olderFeedback.hidden=!result.hasOlderFeedback;
        }else incomingFeedback=[];
        if(!drafts&&!result.configured){status.textContent=tr('Message access needs a read-capable Resend key. See Connection diagnostics.','قراءة الرسائل تحتاج مفتاح Resend بصلاحية القراءة. راجع تفاصيل الاتصال.');return;}
        status.textContent=tr('Messages: ','الرسائل: ')+result.items.length+
          (result.has_more?tr(' · Showing recent messages',' · عرض الرسائل الحديثة'):'');
        if(result.errors?.length){
          status.dataset.state='error';
          status.textContent+=' · '+result.errors.join(' · ');
        }
        for(const msg of result.items){
          const row=document.createElement('button');row.type='button';row.className='mailbox-row';row.setAttribute('aria-pressed','false');
          const subject=msg.subject||tr('(No subject)','(بدون موضوع)');
          const party=drafts?msg.to:(sent?(Array.isArray(msg.to)?msg.to.join(', '):''):msg.from);
          row.dataset.mailSearch=[subject,party,msg.username,msg.preview||''].join(' ').toLocaleLowerCase();
          const avatar=textElement('span',Array.from(String(party||'').trim())[0]?.toUpperCase()||'—','mailbox-avatar');
          avatar.setAttribute('aria-hidden','true');
          const content=textElement('span','','mailbox-row-content');
          const timestamp=formatMailDate(msg.created_at||msg.updated_at);
          content.append(textElement('strong',subject),textElement('small',party||tr('No address','لا يوجد عنوان')),
            textElement('small',timestamp+(sent&&msg.status?' · '+msg.status:''),'mailbox-row-date'));
          if((drafts||msg.feedback)&&msg.preview)content.append(textElement('small',msg.preview.slice(0,120)));
          const state=msg.feedback?textElement('span',feedbackState(msg),'support-history-state'):null;
          if(state)content.append(state);
          row.append(avatar,content);
          row.onclick=async()=>{
            if(!current())return;
            if(drafts&&!preserveCompose())return;
            const token=++readerRevision;
            const selected=()=>current()&&readerRevision===token;
            for(const item of list.querySelectorAll('.mailbox-row'))item.setAttribute('aria-pressed',String(item===row));
            reader.replaceChildren(textElement('p',tr('Loading message…','جارٍ تحميل الرسالة…')));
            q('adminInboxTab').querySelector('.mailbox')?.classList.add('has-selection');
            try{
              const item=msg.feedback?msg:await api(endpoint+'/'+encodeURIComponent(msg.id));
              if(!selected())return;
              if(drafts){
                currentDraftId=item.id;q('adminComposeTo').value=item.to;q('adminComposeSubject').value=item.subject;q('adminComposeBody').value=item.body;
                q('adminComposeStatus').textContent='';setComposeOpen(true);q('adminComposeBody').focus();
              }
              reader.replaceChildren();
              const back=textElement('button',tr('← Back to messages','العودة للرسائل'),'button ghost small');back.type='button';
              back.onclick=()=>{q('adminInboxTab').querySelector('.mailbox')?.classList.remove('has-selection');row.focus();};
              const recipients=Array.isArray(item.to)?item.to.join(', '):item.to;
              const fields=[
                [tr('From','من'),!sent&&!drafts?party:''],
                [tr('To','إلى'),recipients],
                [tr('Received on','التاريخ'),timestamp]
              ];
              if(msg.feedback)fields.push(
                [tr('Username','اسم المستخدم'),item.username],
                [tr('Reply address (not verified)','بريد الرد (غير مؤكد)'),item.visitor?item.email:''],
                [tr('Status','الحالة'),feedbackState(item)],
                [tr('Reference','رقم المتابعة'),item.id],
                [tr('Email notification','إشعار البريد'),item.visitor?tr('Inbox only','صندوق الإدارة فقط'):item.email_accepted?
                  tr('Accepted by provider','قبله مزوّد البريد'):tr('Unconfirmed','لم يتأكد إرساله')]
              );
              const metadata=mailMetadata(fields);
              reader.append(back,textElement('h3',subject),metadata);
              if(incoming)renderMailActions(reader,msg,endpoint,supportCategory(folder)||folder==='unanswered'?'received':folder,selected);
              const body=textElement('div',drafts?item.body:msg.feedback?item.message:(item.text||tr('No plain text body available','لا يوجد نص للرسالة')),'support-mail-text');body.dir='auto';reader.append(body);
              if(drafts){
                const remove=textElement('button',tr('Delete draft','حذف المسودة'),'button ghost');remove.type='button';
                remove.onclick=async()=>{
                  if(!selected())return;
                  if(!await window.confirmAction(tr('Delete this saved draft?','حذف هذه المسودة المحفوظة؟')))return;
                  if(!selected())return;remove.disabled=true;
                  try{
                    await api(endpoint+'/'+encodeURIComponent(msg.id),{method:'DELETE'});if(!selected())return;
                    if(currentDraftId===msg.id)currentDraftId=null;
                    await readSupportInbox();
                  }catch(error){if(selected()){toast(error.message);remove.disabled=false;}}
                };reader.append(remove);
              }
              if(msg.feedback&&!item.visitor&&(folder!=='trash'||item.reply)){
                renderFeedbackReply(reader,item,selected,()=>{
                  state.textContent=feedbackState(item);
                  if(selected())metadata.querySelectorAll('dd').forEach(value=>{
                    if(value.textContent===tr('Received','تم الاستلام'))value.textContent=feedbackState(item);
                  });
                });
              }else if(msg.feedback&&item.visitor&&item.email&&folder!=='trash'){
                const reply=textElement('button',tr('Reply by email','رد عبر البريد الإلكتروني'),'button ghost');reply.type='button';
                reply.onclick=()=>{
                  if(!selected()||!preserveCompose())return;
                  currentDraftId=null;q('adminComposeTo').value=item.email;
                  q('adminComposeSubject').value='Re: '+subject+' ['+item.id+']';q('adminComposeBody').value='';
                  q('adminComposeStatus').textContent=tr('The visitor supplied this address; it has not been verified. Review the recipient before sending.','هذا البريد كتبه الزائر ولم يُتحقق من ملكيته. راجع المستلم قبل الإرسال.');
                  setComposeOpen(true);q('adminComposeBody').focus();
                };reader.append(reply);
              }else if(!msg.feedback&&incoming&&folder!=='trash'){
                const reply=textElement('button',tr('Reply','رد'),'button ghost');reply.type='button';
                reply.onclick=()=>{
                  if(!selected()||!preserveCompose())return;
                  currentDraftId=null;q('adminComposeTo').value=(String(msg.from||'').match(/<([^<>@\s]+@[^<>@\s]+)>/)?.[1]||String(msg.from||'')).trim();
                  q('adminComposeSubject').value=/^re:/i.test(subject)?subject:'Re: '+subject;q('adminComposeBody').value='';
                  q('adminComposeStatus').textContent='';setComposeOpen(true);q('adminComposeBody').focus();
                };reader.append(reply);
              }
            }catch(error){
              if(!selected())return;
              const returnButton=textElement('button',tr('Back to messages','العودة للرسائل'),'button ghost small');
              returnButton.type='button';
              returnButton.onclick=()=>{q('adminInboxTab').querySelector('.mailbox')?.classList.remove('has-selection');row.focus();};
              reader.replaceChildren(returnButton,textElement('h3',subject),textElement('p',error.message));
              if(incoming&&!msg.feedback)renderMailActions(reader,msg,endpoint,folder,selected);
            }
          };
          list.append(row);
        }
        if(!result.items.length)list.append(textElement('p',drafts?tr('No saved drafts.','لا توجد مسودات محفوظة.'):tr('No messages to display.','لا توجد رسائل للعرض.'),'mailbox-empty'));
        filterMail();
      }catch(error){
        if(!current())return;
        status.dataset.state='error';
        status.textContent=tr('Could not load mail. ','تعذّر تحميل البريد. ')+error.message;
      }
    }
    olderFeedback.onclick=()=>void readSupportInbox(true);
    q('adminMailSearch').oninput=filterMail;
    const composePanel=q('adminMailCompose');
    q('adminComposeClose').onclick=()=>setComposeOpen(false);
    q('adminComposeExpand').onclick=()=>{
      const expanded=composePanel.classList.toggle('is-expanded');
      q('adminComposeExpand').setAttribute('aria-pressed',String(expanded));
      q('adminComposeExpand').textContent=expanded?tr('Restore size','حجم عادي'):tr('Expand','تكبير');
    };
    composePanel.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();setComposeOpen(false);return;}
      if(event.key!=='Tab')return;
      const fields=[...composePanel.querySelectorAll('button,input,textarea,select,[tabindex]')].filter(el=>!el.disabled&&el.tabIndex>=0);
      const first=fields[0],last=fields[fields.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    });

    q('adminMailComposeOpen').onclick=()=>{
      if(q('adminComposeTo').value||q('adminComposeSubject').value||q('adminComposeBody').value){setComposeOpen(true);q('adminComposeBody').focus();return;}
      currentDraftId=null;q('adminComposeTo').value='';q('adminComposeSubject').value='';q('adminComposeBody').value='';
      q('adminComposeStatus').textContent='';setComposeOpen(true);q('adminComposeTo').focus();
    };
    q('adminComposeSaveDraft').onclick=async()=>{
      if(!admin())return;const owner=currentUser.id;
      const button=q('adminComposeSaveDraft'),status=q('adminComposeStatus');
      const draft={to:q('adminComposeTo').value.trim(),subject:q('adminComposeSubject').value.trim(),body:q('adminComposeBody').value};
      button.disabled=true;
      try{
        const url='/api/admin/service-integrations/drafts'+(currentDraftId?'/'+encodeURIComponent(currentDraftId):'');
        const result=await api(url,{method:currentDraftId?'PUT':'POST',body:JSON.stringify(draft)});
        if(!mailAlive(owner))return;
        currentDraftId=null;q('adminComposeTo').value='';q('adminComposeSubject').value='';q('adminComposeBody').value='';
        status.textContent=tr('Draft saved securely.','تم حفظ المسودة مشفرة.');
        setComposeOpen(false);
        mailFolder='drafts';await readSupportInbox();
      }catch(error){status.textContent=error.message;}
      finally{button.disabled=false;}
    };
    q('adminComposeCancel').onclick=()=>{setComposeOpen(false);q('adminComposeStatus').textContent='';};
    q('adminComposeSend').onclick=async()=>{
      const send=q('adminComposeSend'),status=q('adminComposeStatus'),receipt=q('adminMailSendReceipt');
      if(!admin()||send.disabled)return;const owner=currentUser.id;
      const to=q('adminComposeTo').value.trim(),subject=q('adminComposeSubject').value.trim(),body=q('adminComposeBody').value;
      if(!to||!q('adminComposeTo').reportValidity()||!subject||!body.trim()){status.textContent=tr('Recipient, subject, and message are required.','المستلم والموضوع والرسالة مطلوبة.');return;}
      const controls=['adminComposeTo','adminComposeSubject','adminComposeBody','adminComposeSaveDraft'].map(q);
      controls.forEach(control=>control.disabled=true);send.disabled=true;status.textContent=tr('Sending…','جارٍ الإرسال…');receipt.textContent='';
      try{
        const result=await api('/api/admin/service-integrations/send-email',{method:'POST',body:JSON.stringify({to,subject,body})});
        if(!mailAlive(owner))return;
        if(!result.sent)throw Error(tr('Sending was not confirmed. Your draft was kept; no automatic retry was made.','لم يُؤكد الإرسال. احتُفظ بالمسودة ولم تُعد المحاولة تلقائيًا.'));
        q('adminComposeTo').value='';q('adminComposeSubject').value='';q('adminComposeBody').value='';
        const savedId=currentDraftId;currentDraftId=null;
        receipt.textContent=tr('✓ Message accepted for sending to ','✓ قُبلت الرسالة للإرسال إلى ')+to+tr('. Inbox delivery is not yet verified.','؛ وصولها إلى الوارد لم يُتحقق منه بعد.');
        receipt.dataset.state='success';setComposeOpen(false);toast(tr('Message accepted for sending','قُبلت الرسالة للإرسال'));
        if(savedId){
          try{await api('/api/admin/service-integrations/drafts/'+encodeURIComponent(savedId),{method:'DELETE'});}
          catch(error){if(mailAlive(owner))receipt.textContent+=' '+tr('The old saved draft could not be removed.','تعذّر حذف المسودة المحفوظة القديمة.');}
        }
        if(mailAlive(owner)){mailFolder='sent';await readSupportInbox();}
      }catch(error){
        if(mailAlive(owner)){status.textContent=error.message;setComposeOpen(true);}
      }finally{if(mailAlive(owner)){send.disabled=false;controls.forEach(control=>control.disabled=false);}}
    };
    q('adminMailReceived').onclick=()=>{mailFolder='received';readSupportInbox();};
    q('adminMailSent').onclick=()=>{mailFolder='sent';readSupportInbox();};
    q('adminMailDrafts').onclick=()=>{mailFolder='drafts';readSupportInbox();};
    q('adminMailArchive').onclick=()=>{mailFolder='archive';readSupportInbox();};
    q('adminMailTrash').onclick=()=>{mailFolder='trash';readSupportInbox();};
    q('adminMailComplaints').onclick=()=>{mailFolder='complaint';readSupportInbox();};
    q('adminMailSuggestions').onclick=()=>{mailFolder='suggestion';readSupportInbox();};
    q('adminMailUnanswered').onclick=()=>{mailFolder='unanswered';selectServiceTab('inbox');};
    q('adminInboxRead').onclick=readSupportInbox;
    const webhookEndpoint='/api/admin/service-integrations/resend-webhook';
    const webhookField=q('adminResendWebhookSecret');
    const webhookSave=q('adminResendWebhookSave');
    const webhookStatus=q('adminResendWebhookStatus');
    const webhookDetails=webhookField.closest('details');
    const describeWebhook=configured=>configured?
      tr('Signing secret saved. Send a test email to verify receipt.','سر التوقيع محفوظ. أرسل بريدًا تجريبيًا للتحقق من الاستقبال.'):
      tr('Signing secret is not configured.','سر التوقيع غير مضبوط.');
    webhookDetails.addEventListener('toggle',async()=>{
      if(!webhookDetails.open||!admin())return;
      const owner=currentUser.id;
      try{
        const result=await api(webhookEndpoint);
        if(mailAlive(owner))webhookStatus.textContent=describeWebhook(result.configured);
      }catch(error){if(mailAlive(owner))webhookStatus.textContent=error.message;}
    });
    webhookSave.onclick=async()=>{
      if(!admin()||webhookSave.disabled)return;
      const owner=currentUser.id;
      const secret=webhookField.value.trim();
      if(!secret){webhookStatus.textContent=tr('Enter the webhook signing secret first.','أدخل سر توقيع Webhook أولًا.');return;}
      webhookSave.disabled=true;
      try{
        const result=await api(webhookEndpoint,{method:'PUT',body:JSON.stringify({secret})});
        if(mailAlive(owner)){
          webhookField.value='';
          webhookStatus.textContent=describeWebhook(result.configured);
        }
      }catch(error){if(mailAlive(owner))webhookStatus.textContent=error.message;}
      finally{webhookSave.disabled=false;}
    };
    window.addEventListener('authentication-cleared',()=>{
      webhookField.value='';webhookStatus.textContent='';webhookDetails.open=false;
    });
    q('adminInboxSaveKey').onclick=async()=>{
      const field=q('adminInboxApiKey'),button=q('adminInboxSaveKey');
      if(!field.value){q('adminInboxStatus').textContent='أدخل مفتاح قراءة البريد أولًا';return;}
      button.disabled=true;
      try{
        await api('/api/admin/service-integrations/inbox-credential',{method:'PUT',body:JSON.stringify({api_key:field.value})});
        q('adminInboxStatus').textContent='تم حفظ مفتاح القراءة مشفرًا';
      }catch(error){q('adminInboxStatus').textContent=error.message;}
      finally{field.value='';button.disabled=false;}
    };
    q('adminSmtpSecret').value='';
    q('adminSmtpSave').onclick=async()=>{
      const button=q('adminSmtpSave'),key=q('adminSmtpSecret');
      const sender=q('adminSenderEmail').value.trim();
      if(!sender){q('adminServiceNotice').textContent='أدخل بريد الإرسال أولًا';return;}
      button.disabled=true;
      try{
        const result=await api('/api/admin/service-integrations/email',{
          method:'PUT',
          body:JSON.stringify({provider:q('adminEmailProvider').value,smtp_from:sender,sender_name:q('adminSenderName').value.trim()||'Pi Gateway',...(key.value?{api_key:key.value}:{})})
        });
        key.value='';
        q('adminServiceNotice').textContent=result.configured?'حُفظ مزوّد الإرسال المختار بأمان · Saved securely':'Configuration not ready';
        if(result.duplicate_of)q('adminServiceNotice').textContent+=' · '+tr('This API key is already saved for provider "'+result.duplicate_of+'".','مفتاح API هذا محفوظ مسبقًا للمزوّد "'+result.duplicate_of+'".');
        await loadServiceCenter();
      }catch(error){q('adminServiceNotice').textContent=error.message;}
      finally{key.value='';button.disabled=false;}
    };
    q('adminEmailProvider').onchange=()=>{
      showEmailProvider(q('adminEmailProvider').value);
      q('adminServiceNotice').textContent=tr('Provider selection is not active until saved. Previously saved provider credentials are preserved.','لا يتفعّل اختيار المزوّد إلا بعد الحفظ. تُحفظ بيانات المزوّد السابق للعودة إليه.');
    };
  }
  let archiveLoadRevision=0;
  async function showArchivedProjects(host=null){
    const owner=currentUser?.id, revision=++archiveLoadRevision;
    if(!owner)return;
    const dialog=host||document.createElement('dialog');
    if(!host)dialog.className='workspace-project-chooser workspace-archives-dialog';
    else dialog.replaceChildren();
    const heading=textElement('h2',tr('Archived projects','المشاريع المؤرشفة'));
    const search=document.createElement('input');search.type='search';
    search.placeholder=tr('Search projects…','البحث عن مشروع...');
    search.setAttribute('aria-label',search.placeholder);
    const status=textElement('p',tr('Loading…','جارٍ التحميل…'));status.setAttribute('role','status');
    const list=document.createElement('div');list.style.overflowX='auto';
    const close=btn('closeProjectArchives','Close','إغلاق',()=>dialog.close());
    dialog.append(heading,search,status,list);
    if(!host){dialog.append(close);document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});}
    const valid=()=> (host?host.isConnected:dialog.open)&&currentUser?.id===owner&&revision===archiveLoadRevision;
    let rows=[],busy=false;
    function render(){
      if(!valid())return;
      const table=document.createElement('table');table.className='data-table';
      const head=document.createElement('thead'),hr=document.createElement('tr');
      for(const title of [tr('Project','المشروع'),tr('File retention remaining','مدة حفظ الملفات المتبقية'),tr('Actions','التحكم')]){
        hr.append(textElement('th',title));
      }
      head.append(hr);table.append(head);
      const body=document.createElement('tbody');
      for(const project of rows.filter(p=>p.name.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase()))){
        const row=document.createElement('tr'),name=document.createElement('td'),date=document.createElement('td'),actions=document.createElement('td');
        name.append(textElement('strong',project.name),textElement('small',project.source_type==='github'?'GitHub':tr('Local / ZIP','محلي / ZIP')));
        const deadlines=project.workspaces.map(w=>Date.parse(w.cache?.expires_at)).filter(Number.isFinite);
        const days=deadlines.length?Math.max(0,Math.ceil((Math.min(...deadlines)-Date.now())/86400000)):null;
        date.textContent=days===null?'—':days+' '+tr('days','يوم');
        date.title=tr('File retention, not automatic project deletion','مدة حفظ الملفات وليست موعد حذف المشروع نهائياً');
        date.style.color=days===null?'':days<=1?'#dc2626':days<=3?'#b45309':'#16803d';
        const workspace=project.workspaces.find(w=>w.files_available)||project.workspaces[0];
        const glyphs={
          rename:'<path d="m16 3 5 5M4 20l4.5-1 12-12a2.1 2.1 0 0 0-3-3l-12 12L4 20Z"/>',
          restore:'<path d="M3 10a9 9 0 1 1 2.6 8.4M3 4v6h6"/><path d="M12 7v5l3 2"/>',
          download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
          delete:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>'
        };
        const controls=document.createElement('div');controls.className='archive-project-actions';actions.append(controls);
        function action(suffix,icon,en,ar,fn){
          const button=btn('archive-'+suffix+'-'+project.id,en,ar,async()=>{
            if(busy||!valid())return;busy=true;
            try{await fn();if(valid())await refresh();}
            finally{busy=false;}
          },'button ghost small');
          button.removeAttribute('data-i18n');button.removeAttribute('data-en');button.removeAttribute('data-ar');
          button.className='archive-project-icon archive-project-icon-'+suffix;
          button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+glyphs[suffix]+'</svg>';
          button.title=tr(en,ar);button.setAttribute('aria-label',button.title);
          controls.append(button);return button;
        }
        action('rename','✎','Rename','تعديل الاسم',async()=>{
          const value=await window.requestInput(tr('New project name','اسم المشروع الجديد'));
          if(!valid()||!value?.trim())return;
          await api('/api/projects/'+encodeURIComponent(project.id),{method:'PATCH',body:JSON.stringify({name:value.trim()})});
        });
        action('restore','↶','Restore','استرجاع المشروع',async()=>{
          await api('/api/projects/'+encodeURIComponent(project.id)+'/restore',{method:'POST'});
          if(valid()){await loadHome();if(host&&window.refreshClientProjectArchiveView)await window.refreshClientProjectArchiveView();}
        });
        const download=action('download','↓','Download ZIP','تنزيل ZIP',async()=>downloadProjectSource(workspace,project));
        download.disabled=!workspace?.files_available;
        if(isRepositoryProject(project)){
          action('delete','×','Disconnect repository','فصل المستودع',()=>detachWorkspaceRepository(project));
        }else{
        const remove=action('delete','×','Delete permanently','حذف نهائي',async()=>{
          const exact=await window.requestInput(tr('Type the exact project name: ','اكتب اسم المشروع حرفياً: ')+project.name);
          if(!valid()||exact!==project.name)return;
          if(!await window.confirmAction(tr('Permanently delete local files and conversation? GitHub repository stays intact.','حذف الملفات المحلية والمحادثة نهائياً؟ يبقى مستودع GitHub الأصلي.')))return;
          if(!valid())return;
          const result=await deleteOwnedProject(project,workspace);
          if(result.deleted!==true)throw Error(tr('Deletion not confirmed','لم يؤكد الخادم الحذف'));
          if(valid()){await loadHome();if(host&&window.refreshClientProjectArchiveView)await window.refreshClientProjectArchiveView();}
        });remove.classList.add('danger');}
        row.append(name,date,actions);body.append(row);
      }
      table.append(body);list.replaceChildren(table);
      if(!body.children.length)list.append(textElement('p',tr('No matching archived projects.','لا توجد مشاريع مؤرشفة مطابقة.')));
    }
    async function refresh(){
      try{
        const result=await api('/api/projects/archived');
        if(!valid())return;
        rows=result;status.textContent=String(rows.length)+' '+tr('archived projects','مشاريع مؤرشفة');render();
      }catch(error){if(valid())status.textContent=error.message;}
    }
    search.oninput=render;
    if(!host)dialog.showModal();await refresh();
  }
  window.renderOwnedArchivedProjects=showArchivedProjects;
  home.querySelector('.home-actions').append(btn('homeArchivedProjects','Archived projects','المشاريع المؤرشفة',showArchivedProjects));
  window.addEventListener('authentication-cleared',()=>{
    archiveLoadRevision++;
    for(const dialog of document.querySelectorAll('dialog.workspace-archives-dialog')){
      if(dialog.querySelector('#closeProjectArchives'))dialog.close();
    }
  });
  function isRepositoryProject(project){return Boolean(project&&(project.source_type==='github'||project.github_repository_id||project.repository));}
  function uniqueRepositoryProjects(projects, preferred){
    const result=[], seen=new Set();
    const ordered=[...projects].sort((a,b)=>Number(b.id===preferred)-Number(a.id===preferred));
    for(const project of ordered){
      if(project.source_type==='github'&&project.repository){
        const key=project.github_repository_id?'id:'+project.github_repository_id:'name:'+project.repository.toLowerCase();
        if(seen.has(key))continue;
        seen.add(key);
      }
      result.push(project);
    }
    return result;
  }
  async function detachWorkspaceRepository(project){
    const owner=currentUser?.id;
    if(!owner||!project?.repository)return;
    if(!await window.confirmAction(tr('Disconnect this repository only? All its working copies and conversations are preserved.','فصل هذا المستودع فقط؟ تبقى جميع نسخ العمل والمحادثات محفوظة.')))return;
    if(currentUser?.id!==owner)return;
    const result=await api('/api/github/linked-repositories/'+encodeURIComponent(project.id),{method:'PUT',body:JSON.stringify({linked:false})});
    if(currentUser?.id!==owner)return;
    if(result.linked!==false||result.files_preserved!==true)throw Error(tr('Repository disconnect was not confirmed','لم يؤكد الخادم فصل المستودع'));
    if((result.affected_project_ids||[project.id]).includes(activeProject?.id)){
      stopEvents();workspaceSelectionRevision++;activeProject=activeWorkspace=activeSession=null;
      try{localStorage.removeItem('og-workspace');localStorage.removeItem('og-context:'+owner);}catch{}
      await page('workspaceHomePage');
    }
    toast(tr('Repository disconnected; files preserved','تم فصل المستودع مع حفظ الملفات'));
    await loadHome();
    if(activeWorkspace)await loadProjectGroups();
  }
  async function loadHome(){
    const data=await api('/api/dashboard');const projects=q('homeProjects');projects.replaceChildren();
    for(const project of uniqueRepositoryProjects(data.projects||[],activeProject?.id)){for(const workspace of project.workspaces){const row=textElement('div','','home-project-row');row.append(textElement('strong',project.name),textElement('small',(project.repository||tr('Local project','مشروع محلي'))+' · '+workspace.status));if(workspace.cache?.warning||workspace.cache?.expired)row.append(textElement('small',window.workspaceRetentionNotice(workspace.cache),'project-retention-warning'));row.append(btn('home-open-'+workspace.id,'Open workspace','فتح مساحة العمل',()=>openWorkspace(project,workspace)));projects.append(row);}}
    if(!projects.children.length)projects.append(text('p','No projects yet. Create your first workspace.','لا توجد مشاريع بعد. أنشئ مساحة عملك الأولى.','home-empty'));
    renderEntitlement();
  }
  function selectConnectionsTab(kind){const github=kind==='github';q('connectionsProviderPanel').hidden=github;q('connectionsGithubPanel').hidden=!github;for(const button of q('connectionsTabs').children){const selected=button.dataset.kind===kind;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;}}
  for(const [kind,en,ar,descriptionEn,descriptionAr] of [['providers','AI providers','ربط المزودين','Models and credentials','النماذج وطرق المصادقة'],['github','GitHub connection','الربط بـ GitHub','Repositories and authorization','المستودعات والتفويض']]){const button=document.createElement('button');button.type='button';button.dataset.kind=kind;button.setAttribute('role','tab');button.setAttribute('aria-controls',kind==='github'?'connectionsGithubPanel':'connectionsProviderPanel');button.append(textElement('strong',tr(en,ar)),textElement('small',tr(descriptionEn,descriptionAr)));button.onclick=()=>selectConnectionsTab(kind);q('connectionsTabs').append(button);}q('connectionsTabs').addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const kind=event.key==='Home'?'providers':event.key==='End'?'github':event.target.dataset.kind==='github'?'providers':'github';selectConnectionsTab(kind);q('connectionsTabs').querySelector('[data-kind="'+kind+'"]').focus();});selectConnectionsTab(new URLSearchParams(location.search).has('github')?'github':'providers');
  async function openConnections(focus){await page('connectionsPage');if(focus)selectConnectionsTab(focus==='github'?'github':'providers');}
  window.openConnections=openConnections;
  async function usableWorkspace(workspace){
    const owner=currentUser?.id;
    let available=false;
    try{const owned=await api('/api/workspaces/'+encodeURIComponent(workspace.id));available=owned.id===workspace.id&&owned.files_available!==false;}
    catch(error){if(![403,404,410].includes(error.status))throw error;}
    if(currentUser?.id!==owner)return false;
    if(!available){
      if(activeWorkspace?.id===workspace.id){stopEvents();workspaceSelectionRevision++;activeWorkspace=activeProject=activeSession=null;}
      try{if(localStorage.getItem('og-workspace')===workspace.id)localStorage.removeItem('og-workspace');}catch(error){}
    }
    return available;
  }
  // Sign-in restores owned context without creating a project or replaying work.
  window.openClientWorkspace=async function(){
    if(!currentUser)return page('authPage');
    return openWorkspaceAfterLogin();
  };
  async function loadConnections(){
    const root=q('connectionsProviders'),query=root.querySelector('input[role=combobox]')?.value;
    if(query)root.dataset.providerQuery=query;
    const providersJob=window.renderManagement(root,'providers').catch(error=>{
      const status=root.querySelector('[role=status]');if(status)status.textContent=error.message;
      root.append(btn('retrySettings','Retry','إعادة المحاولة',()=>loadConnections()));
    });
    // GitHub status is independent from Native provider discovery; never block Connections readiness.
    const githubJob=loadConnectionsGithub().catch(error=>{const section=q('connectionsGithub');if(section) section.append(textElement('p',error.message));});
    const runtime=q('connectionsRuntime');
    const piStatus=text('p','Loading Pi extensions, skills and commands…','جارٍ تحميل إضافات Pi ومهاراته وأوامره…');
    runtime.replaceChildren(title('Installed Pi capabilities','إمكانات Pi المثبتة'),piStatus);
    // Reuse exactly the same Pi inventory used by the existing Workspace
    // selectors. Pi reports its actual extension/skill/prompt commands.
    const runtimeJob=(async()=>{
      const [commands,providers]=await Promise.all([
        window.nativeDirectTest.agents(),
        window.nativeDirectTest.configuredProviders()
      ]);
      if(!Array.isArray(commands)||!Array.isArray(providers?.all))
        throw Error('Invalid installed Pi capabilities response');
      if(!runtime.isConnected)return;
      const sourceLabels={
        extension:tr('Extensions','الإضافات'),
        skill:tr('Skills','المهارات'),
        prompt:tr('Prompt templates','قوالب الأوامر')
      };
      const grouped=['extension','skill','prompt'].map(source=>({
        source,rows:commands.filter(c=>c.source===source)
      }));
      piStatus.textContent=tr('Pi providers: ','مزوّدو Pi: ')+providers.all.length+
        tr(' · Configured: ',' · المهيأة: ')+providers.connected.length+
        tr(' · Pi commands: ',' · أوامر Pi: ')+commands.length;
      const details=document.createElement('details');
      const summary=document.createElement('summary');
      summary.textContent=tr('Show all installed Pi skills, extensions and commands','عرض جميع مهارات Pi وإضافاته وأوامره المثبتة');
      details.append(summary);
      for(const {source,rows} of grouped){
        const heading=document.createElement('h4');
        heading.textContent=sourceLabels[source]+' · '+rows.length;
        details.append(heading);
        for(const row of rows){
          const item=document.createElement('p');
          item.textContent='/'+row.name+(row.description?' · '+row.description:'');
          details.append(item);
        }
      }
      runtime.append(details);
    })().catch(error=>{
      if(runtime.isConnected)piStatus.textContent=
        tr('Pi capability discovery unavailable: ','تعذر قراءة إمكانات Pi: ')+error.message;
    });
    // Let providers determine initial readiness. GitHub and native agents update independently.
    void githubJob;
    void runtimeJob;
    await providersJob;
  }
  let githubConnectionRender=0;
  async function loadConnectionsGithub(){
    const github=q('connectionsGithub'),owner=currentUser?.id,render=++githubConnectionRender;
    github.replaceChildren(title('GitHub account / authorization','حساب GitHub / التفويض'));github.classList.add('connections-github-card');
    const result=new URLSearchParams(location.search).get('github');
    const messages={
      connected:['GitHub authorization accepted. Check the connected account below.','تم قبول تفويض GitHub. تحقق من الحساب المتصل أدناه.'],
      denied:['You declined GitHub authorization; your projects remain unchanged.','لم توافق على تفويض GitHub، ومشاريعك محفوظة دون تغيير.'],
      'install-required':['First choose at least one repository in the GitHub App installation, then reconnect.','اختر مستودعًا واحدًا على الأقل في تثبيت تطبيق GitHub ثم أعد الربط.'],
      'multiple-installations':['More than one installation is available; select the intended installation first.','توجد تثبيتات متعددة؛ حدد التثبيت الصحيح أولًا.'],
      configuration:['GitHub App credentials or encryption are unavailable on Gateway.','بيانات تطبيق GitHub أو مفتاح التشفير غير متاحة على Gateway.'],
      'ownership-review':['An older GitHub connection could not be verified. Ask the administrator to review its connection diagnostics; no account was linked.','تعذر التحقق من ملكية اتصال GitHub قديم. يلزم أن يراجع المدير تشخيص الاتصالات؛ لم يُربط أي حساب.'],
      confirm:['Choose and confirm the GitHub identity below before connecting.','اختر وأكد هوية GitHub أدناه قبل الربط.'],
      'session-mismatch':['This GitHub transaction belongs to a different or expired Gateway session. Start a new connection.','معاملة GitHub تخص جلسة Gateway أخرى أو منتهية. ابدأ ربطًا جديدًا.'],
      'transaction-expired':['This transaction has expired or was already used. Start again.','انتهت المعاملة أو استُخدمت سابقًا. ابدأ من جديد.'],
      'account-conflict':['This GitHub account is already connected to another Pi Gateway account and cannot be connected to two Gateway accounts simultaneously.\n\nPlease sign in to the Gateway account where this GitHub identity is currently connected and disconnect it first, or select a different GitHub account.\n\nLogging out does not disconnect GitHub.','حساب GitHub هذا مرتبط حاليًا بحساب آخر في Pi Gateway، ولا يمكن ربطه بحسابين في الوقت نفسه.\n\nيرجى تسجيل الدخول إلى حساب Gateway المرتبط بهذا GitHub وإجراء Disconnect أولًا، أو اختيار حساب GitHub آخر.\n\nتسجيل الخروج وحده لا يفصل ربط GitHub.'],
      error:['GitHub authorization could not be confirmed; no new repository was imported.','تعذر تأكيد تفويض GitHub؛ لم يُستورد أي مستودع جديد.']
    };
    const status=await api('/api/github/status');if(owner!==currentUser?.id||render!==githubConnectionRender)return;
    window.renderGithubConfirmation(github,status,loadConnectionsGithub);
    if(messages[result]){
      const message=result==='connected'&&!status.connected
        ?tr('This GitHub connection is no longer active. Start a new link to continue.','هذا الربط مع GitHub لم يعد نشطًا. ابدأ ربطًا جديدًا للمتابعة.')
        :tr(...messages[result]);
      const notice=textElement('p',message,'api-message show');notice.setAttribute('role','status');github.append(notice);
    }
    github.append(textElement('p',status.connected?(status.github_login||status.account_login||'GitHub'):tr('Not connected','غير متصل')));
    if(!status.configured)github.append(textElement('p',tr('The administrator must configure GitHub App credentials before customer authorization.','يجب أن تكمل الإدارة بيانات تطبيق GitHub قبل تفويض العملاء.'),'api-message'));
    // User authorization is distinct from App installation. Never reinstall
    // merely because Gateway disconnected or an expiring user token was lost.
    if(!status.connected&&!status.linked)github.append(textElement('p',
      tr('GitHub is disconnected from your Gateway account. Choose New GitHub connection to reconnect this same account or choose another; an installed App alone does not reconnect Gateway.','GitHub مفصول عن حسابك في Gateway. اضغط ربط GitHub جديد لإعادة ربط الحساب نفسه أو اختيار حساب آخر؛ تثبيت التطبيق وحده لا يعيد اتصال Gateway.'),
      'muted-small'));
    const authorize=btn('settingsAuthorizeGithub',status.linked?'Renew GitHub authorization':'New GitHub connection',status.linked?'تجديد تفويض GitHub':'ربط GitHub جديد',async()=>{
      if(authorize.disabled)return;
      if(status.linked){const result=await api('/api/github/reauthorize',{method:'POST'});if(owner===currentUser?.id&&render===githubConnectionRender)location.assign(result.url);return;}
      await window.startFreshGithubConnection({isCurrent:()=>owner===currentUser?.id&&render===githubConnectionRender});
    });
    authorize.disabled=!status.configured;authorize.classList.add('github-renew-button');github.append(authorize);if(status.linked)github.append(textElement('p',status.connected?(status.renewal_available?tr('Automatic renewal enabled','التجديد التلقائي مفعّل'):tr('Renew once to enable automatic renewal','جدّد التفويض مرة واحدة لتفعيل التجديد التلقائي')):tr('Authorization expired. Renew the same account; projects are preserved.','انتهى التفويض. جدّد الحساب نفسه دون حذف المشاريع.'),'github-renew-status'));
    github.append(textElement('p',tr('GitHub may show accounts already signed in on github.com. Choose “Use a different account” to switch. Gateway cannot clear GitHub browser cookies. Every new link clears your previous Gateway authorization first.','قد يعرض GitHub الحسابات المسجلة في متصفحك. اختر «Use a different account» لتغيير الحساب؛ لا يستطيع Gateway مسح جلسة github.com. كل ربط جديد يمسح تفويضك السابق داخل Gateway أولًا.'),'muted-small'));
    if(status.connected){
      github.append(btn('settingsOpenGithubRepository','Choose authorized repository / branch','اختيار مستودع وفرع مصرح بهما',()=>window.openGithubProject()));
      github.append(btn('settingsDisconnectGithub','Disconnect','إلغاء الربط',async()=>{
        if(!await window.disconnectGithubWithReview())return;
        // Forget an old success banner after an explicit disconnect.
        const url=new URL(location.href);url.searchParams.delete('github');
        window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);
        await loadConnectionsGithub();
      }));
      try{
        const linked=await api('/api/github/linked-repositories');if(owner!==currentUser?.id||render!==githubConnectionRender)return;
        const list=textElement('div','','manage-card');list.append(textElement('h3',tr('Linked repositories','المستودعات المرتبطة')));
        for(const entry of linked){
          const line=textElement('div','','manage-actions');line.append(textElement('span',entry.repository+' · '+(entry.detached?tr('Detached','مفصول'):tr('Linked','مربوط'))));
          line.append(btn('repository-link-'+entry.project_id,entry.detached?'Reconnect repository':'Disconnect repository',entry.detached?'إعادة ربط المستودع':'فصل المستودع',async()=>{
            if(!await window.confirmAction(tr('Change repository link only? Files and GitHub account are preserved.','تغيير ربط هذا المستودع فقط؟ تبقى الملفات وحساب GitHub محفوظين.')))return;
            await api('/api/github/linked-repositories/'+entry.project_id,{method:'PUT',body:JSON.stringify({linked:entry.detached})});
            if((entry.project_ids||[entry.project_id]).includes(activeProject?.id)&&!entry.detached){stopEvents();workspaceSelectionRevision++;activeProject=activeWorkspace=activeSession=null;try{localStorage.removeItem('og-workspace');localStorage.removeItem('og-context:'+owner);}catch{}}
            await loadConnectionsGithub();await loadHome();
          }));list.append(line);
        }github.append(list);
        const repos=await api('/api/github/repositories');if(owner!==currentUser?.id||render!==githubConnectionRender)return;
        github.append(textElement('p',repos.length
          ?tr('Authorized repositories: ','المستودعات المصرح بها: ')+repos.length+tr('. Choose one explicitly to open a working copy.','. اختر مستودعًا صراحةً لفتح نسخة عمل.')
          :tr('No authorized repositories. Use GitHub installation settings to select repositories.','لا توجد مستودعات مصرح بها. اختر المستودعات في إعدادات تثبيت GitHub.'),'muted-small'));
      }catch(error){
        if(owner===currentUser?.id&&render===githubConnectionRender)github.append(textElement('p',error.message,'api-message'));
      }
    }
    github.append(text('p','Only repositories explicitly authorized for this customer may be selected. A GitHub project appears in your workspace after you choose a repository, branch and optional working directories.','يمكن اختيار المستودعات التي فوّضها هذا العميل فقط. يظهر مشروع GitHub في مساحة العمل بعد اختيار المستودع والفرع ومجلدات العمل الاختيارية.'));
  }

  window.addEventListener('gateway-github-changed',async event=>{
    if(event.detail?.owner!==currentUser?.id)return;
    const owner=currentUser.id;
    // Never retain an imported workspace in the open file panel after the
    // source account has been disconnected. This is UI cleanup, not deletion.
    if(activeProject?.source_type==='github'){
      stopEvents();
      workspaceSelectionRevision++;
      activeProject=activeWorkspace=activeSession=null;
      try{localStorage.removeItem('og-workspace');localStorage.removeItem('og-context:'+owner);}catch(error){}
      const rows=document.getElementById('workspaceProjectFiles');
      if(rows)rows.replaceChildren();
      if(currentUser?.id===owner)await page('workspaceHomePage');
    }
    if(currentUser?.id===owner)loadHome().catch(error=>toast(error.message));
  });
  let workAccess=false,entitlement=null,workspaceInitialized=false;
  let updateSend=()=>{},refreshChoices=async()=>{},syncWorkspacePolling=()=>{},loadWorkspaceDetails=()=>{},renderStorage=()=>{};
  let createWorkspaceSession=async()=>{initializeWorkspace();return createWorkspaceSession();};
  const homeAccess=textElement('div','','access-notice');homeAccess.id='homeAccessState';home.querySelector('.work-home-heading').append(homeAccess);
  const workspaceAccess=textElement('div','','access-notice');workspaceAccess.id='workspaceAccessState';q('promptForm').before(workspaceAccess);
  const workspaceDays=textElement('span','','workspace-days');workspaceDays.id='workspaceRemainingDays';workspaceDays.hidden=true;
  function renderEntitlement(){
    if(!entitlement)return;
    const access=entitlement.access,days=access.remaining_days;
    const label=(access.kind==='trial'?tr('Core trial · ','تجربة الأساس · '):tr('Subscription · ','الاشتراك · '))+days+tr(' days left',' يومًا متبقيًا');
    homeAccess.replaceChildren(textElement('span',workAccess?label:tr('Your access has expired. Subscribe to continue.','انتهت مدة الوصول. اشترك للمتابعة.')));
    const advanced=access.advanced_trial;
    homeAccess.append(textElement('span',advanced.state==='not_started'?tr(' · Advanced trial: 10 days from first use',' · المتقدمة: 10 أيام من أول استخدام'):tr(' · Advanced trial: ',' · التجربة المتقدمة: ')+advanced.remaining_days+tr(' days remaining',' يوم متبقٍ')));
    workspaceDays.hidden=false;
    workspaceDays.textContent=workAccess?label:tr('Access expired','انتهت مدة الوصول');
    workspaceDays.title=access.ends_at?tr('Expires: ','تنتهي: ')+new Date(access.ends_at).toLocaleString(lang):'';
    const urgent=workAccess&&(days===2||days===1);
    workspaceDays.dataset.urgency=!workAccess?'expired':urgent?String(days):'';
    workspaceAccess.replaceChildren();workspaceAccess.hidden=true;workspaceAccess.dataset.urgency='';
    const subscribe=()=>window.openClientView('billing');
    if(!workAccess||urgent){
      workspaceAccess.hidden=false;workspaceAccess.dataset.urgency=workspaceDays.dataset.urgency;
      workspaceAccess.append(textElement('span',!workAccess?
        tr('Execution and coding access is frozen until renewal. Account data and payment records are preserved; access expiry does not delete project files.','يُجمّد الوصول للتنفيذ والبرمجة حتى التجديد. بيانات الحساب وسجلات الدفع محفوظة؛ انتهاء الصلاحية لا يحذف ملفات المشروع.'):
        days===1?tr('Access expires within one day. Renew to keep coding without interruption.','ينتهي الوصول خلال يوم واحد. جدّد للاستمرار في البرمجة دون انقطاع.'):
        tr('Two days of access remain. Renew soon to keep coding.','متبقي يومان من الوصول. جدّد قريبًا لمتابعة البرمجة.')),
        btn('workspaceSubscribe','Subscribe / Renew','اشترك / جدّد',subscribe));
      if(!workAccess&&access.account_retention){
        const retention=access.account_retention;
        workspaceAccess.append(textElement('small',tr('Account data is retained for at least ','تُحفظ بيانات الحساب لمدة لا تقل عن ')+retention.minimum_days+tr(' days after expiry, then the customer is archived and operational secrets are removed. Project-file storage follows its separate policy.',' يومًا بعد انتهاء الصلاحية، ثم يُؤرشف العميل وتُنظّف بيانات التشغيل الحساسة. تتبع ملفات المشروع سياسة تخزين مستقلة.')));
      }
      if(!workAccess)homeAccess.append(btn('homeSubscribe','Subscribe / Renew','اشترك / جدّد',subscribe));
    }
    if(workAccess&&!access.advanced_integrations){
      workspaceAccess.hidden=false;
      workspaceAccess.append(textElement('span',tr('Advanced integrations expired. Core access and free platform models remain available.','انتهت تجربة التكاملات المتقدمة. يبقى الوصول الأساسي ونماذج المنصة المجانية متاحين.')),btn('workspaceAdvancedUpgrade','View plans','عرض الخطط',subscribe));
    }
    q('homeNewProject').disabled=!workAccess;q('promptInput').disabled=!workAccess;
    document.querySelectorAll('#workspacePage .new-session,#sessionList .session').forEach(n=>n.disabled=!workAccess);
    if(!workAccess){q('sendMessage').disabled=true;q('commitButton').disabled=true;q('pushButton').disabled=true;}
  }
  async function refreshEntitlement(){if(!currentUser||admin())return;entitlement=await api('/api/profile/access');workAccess=entitlement.access.allowed;if(!workAccess){if(activeSession&&!q('stopAgent').disabled){try{await api('/api/sessions/'+activeSession.id+'/stop',{method:'POST'});}catch(error){toast(error.message);}q('stopAgent').disabled=true;}stopEvents();}renderEntitlement();}
  const previousPage=page;page=async function(id){await authReady;await interfaceReady;if(admin()&&['workspaceHomePage','connectionsPage'].includes(id))id='adminPage';if(id==='workspacePage'&&currentUser&&!admin())initializeWorkspace();await previousPage(id);if(!currentUser)return;if(!admin()&&['workspaceHomePage','workspacePage','onboarding'].includes(id))refreshEntitlement().then(()=>updateSend()).catch(error=>toast(error.message));if(!admin()&&id==='workspacePage'&&activeWorkspace){refreshChoices().catch(error=>toast(error.message));loadWorkspaceDetails();}if(admin())return;if(q(id)?.classList.contains('active')){if(id==='workspaceHomePage')loadHome().catch(error=>toast(error.message));if(id==='connectionsPage')loadConnections().catch(error=>toast(error.message));}};
  const previousShow=showPage;showPage=function(id){closeQuickSupport();if(id==='adminPage'&&!admin()){toast('Administrator access required');id=currentUser?'workspaceHomePage':'authPage';}if(admin()&&['workspaceHomePage','connectionsPage','workspacePage'].includes(id))id='adminPage';q('sessionSidebar').classList.remove('open');overlay(false);if(id!=='workspacePage'&&document.querySelector('#workspacePage.active'))window.discardTemporaryPiAttachments?.();previousShow(id);syncWorkspacePolling();q('clientWorkspaceHome').classList.toggle('active',['workspaceHomePage','workspacePage'].includes(id));q('clientConnections').classList.toggle('active',id==='connectionsPage');if(['workspaceHomePage','workspacePage','connectionsPage'].includes(id))q('clientNav').querySelectorAll('[data-client-view]').forEach(n=>n.classList.remove('active'));};
  const lazyOpenWorkspace=async function(project,workspace,options={}){
    if(options.navigate===false&&!workspaceInitialized){
      if(!await usableWorkspace(workspace))return;
      // Composer attachment state does not exist until initializeWorkspace() runs.
      // Do not call clearAttachments() during lightweight workspace restoration;
      // doing so aborts restore/settings with "clearAttachments is not defined".
      stopEvents();workspaceSelectionRevision++;activeProject=project;activeWorkspace=workspace;activeSession=null;
      try{if(currentUser?.role!=='guest')localStorage.setItem('og-workspace',workspace.id);}catch(error){}return;
    }
    initializeWorkspace();if(!workspaceInitialized||openWorkspace===lazyOpenWorkspace)throw new Error('Workspace initialization did not complete');return openWorkspace(project,workspace,options);
  };
  openWorkspace=lazyOpenWorkspace;
  const previousOpenGithubProject=window.openGithubProject;
  window.openGithubProject=(...args)=>{initializeWorkspace();if(typeof previousOpenGithubProject!=='function')throw new Error('GitHub project opener is unavailable');return previousOpenGithubProject(...args);};
  window.chooseNewProject=(...args)=>{
    initializeWorkspace();
    return chooseWorkspaceProject(...args);
  };
  let chooseWorkspaceProject;
  function initializeWorkspace(){
    if(workspaceInitialized)return;
    workspaceInitialized=true;
    try {
  const shell=document.querySelector('#workspacePage .workspace-shell'),center=shell.querySelector('.agent-column'),pane=q('sessionSidebar');
  shell.classList.add('workspace-first','reference-workspace');
  q('manageProviders')?.remove();

  const projectbar=center.querySelector('.project-bar');projectbar.querySelector('.statuses').hidden=true;
  projectbar.prepend(text('h1','Workspace','مساحة العمل','workspace-heading'));
  // Keep the exact selected project visible above the chat, even on mobile.
  const projectBadge=document.createElement('button');
  projectBadge.type='button';projectBadge.id='workspaceProjectBadge';projectBadge.className='workspace-project-badge';
  projectBadge.onclick=()=>window.promptProjectChoice?.();
  window.refreshWorkspaceProjectBadge=()=>{
    const selected=activeProject&&activeWorkspace?.project_id===activeProject.id;
    projectBadge.textContent=selected?
      tr('Project: ','المشروع: ')+activeProject.name+' ▾':
      tr('Choose a project ▾','اختر مشروعًا ▾');
    projectBadge.title=selected?tr('Change project','تغيير المشروع'):tr('Choose or create a project','اختر مشروعًا أو أنشئ واحدًا');
    projectBadge.setAttribute('aria-label',projectBadge.title);
  };
  projectbar.append(projectBadge);window.refreshWorkspaceProjectBadge();
  const executionLockBanner=document.createElement('aside');
  executionLockBanner.className='workspace-execution-lock';
  executionLockBanner.setAttribute('role','status');
  executionLockBanner.hidden=true;
  projectbar.after(executionLockBanner);
  let anotherProjectRunning=false;
  window.addEventListener('pi-execution-status',event=>{
    const current=activeProject?.id;
    const state=event.detail||{};
    anotherProjectRunning=Boolean(state.running&&current&&
      String(state.project_id)!==String(current));
    executionLockBanner.hidden=!anotherProjectRunning;
    if(anotherProjectRunning){
      executionLockBanner.textContent=tr(
        'You cannot start this project while '+(state.project_name||'another project')+
          ' has a running task. Wait or stop that task first.',
        'لا يمكنك تشغيل هذا المشروع بينما هناك مهمة قائمة في المشروع «'+
          (state.project_name||'مشروع آخر')+'». انتظر اكتمالها أو أوقفها أولًا.');
    }else executionLockBanner.textContent='';
    updateSend();
  });
  window.addEventListener('authentication-cleared',()=>{
    anotherProjectRunning=false;executionLockBanner.hidden=true;
    executionLockBanner.textContent='';
  });
  setInterval(()=>{
    if(anotherProjectRunning&&currentUser&&
      document.getElementById('workspacePage')?.classList.contains('active'))
      void window.piExecutionStatus?.().catch(()=>{});
  },8000);
  const cleanContext=document.createElement('button');
  cleanContext.type='button';cleanContext.className='button ghost small workspace-clean-context';
  cleanContext.textContent=tr('Archive · New chat','أرشفة · محادثة جديدة');
  cleanContext.title=tr('Archive the previous Pi chat and start fresh within this project',
    'أرشفة سجل Pi السابق وبدء سياق جديد داخل المشروع نفسه');
  cleanContext.onclick=async()=>{
    if(!activeSession||!window.nativeSession?.active())return;
    const projectName=activeProject?.name||activeSession.title||'Project';
    const targetSession=activeSession.id,targetProject=activeProject?.id,targetUser=currentUser?.id;
    const dialog=document.createElement('dialog');dialog.className='workspace-project-chooser';
    const heading=document.createElement('h2');
    heading.textContent=tr('Archive this conversation and start a new one?','أرشفة هذه المحادثة وبدء محادثة جديدة؟');
    const detail=document.createElement('p');
    detail.textContent=tr('Project: '+projectName+'. The previous conversation is archived. Project files remain untouched. Any running task must be stopped first.',
      'المشروع: '+projectName+'. سيُؤرشف سجل المحادثة السابق وتبقى ملفات المشروع دون تغيير. يجب إيقاف أي مهمة قائمة أولًا.');
    const actions=document.createElement('div');actions.className='workspace-project-chooser-actions';
    const confirm=document.createElement('button');confirm.type='button';
    confirm.className='button';confirm.textContent=tr('Archive and start new chat','أرشفة وبدء محادثة جديدة');
    const cancel=document.createElement('button');cancel.type='button';
    cancel.className='button ghost';cancel.textContent=tr('Cancel','إلغاء');
    cancel.onclick=()=>dialog.close();
    confirm.onclick=async()=>{
      confirm.disabled=cancel.disabled=true;
      try{
        if(activeSession?.id!==targetSession||activeProject?.id!==targetProject||
           currentUser?.id!==targetUser)
          throw Error(tr('The selected project changed. Open the confirmation again.',
            'تغيّر المشروع المحدد. افتح نافذة التأكيد مجددًا.'));
        await window.nativeSession.resetContext(targetSession);
        dialog.close();window.resetWorkspaceQueue?.();window.resetWorkspaceQuestions?.();
        await refreshMessages();await window.refreshWorkspaceTodos?.(true);
        submissionStatus.textContent=tr('Previous chat archived. New conversation ready; project files preserved.',
          'تمت أرشفة المحادثة وبدء محادثة جديدة. ملفات المشروع محفوظة.');
      }catch(error){toast(error.message);confirm.disabled=cancel.disabled=false;}
    };
    actions.append(cancel,confirm);dialog.append(heading,detail,actions);
    document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.showModal();
  };
  projectbar.append(cleanContext);
  const archivedChats=document.createElement('button');
  archivedChats.type='button';archivedChats.className='button ghost small workspace-view-archives';
  archivedChats.textContent=tr('Archived chats','المحادثات المؤرشفة');
  archivedChats.onclick=async()=>{
    if(!activeSession||!window.nativeSession?.active())return;
    const sessionId=activeSession.id,projectId=activeProject?.id,owner=currentUser?.id;
    const dialog=document.createElement('dialog');dialog.className='workspace-project-chooser workspace-archives-dialog';
    const heading=document.createElement('h2');heading.textContent=tr('Archived chats','المحادثات المؤرشفة');
    const list=document.createElement('section');list.className='workspace-archive-list';
    const close=document.createElement('button');close.type='button';close.className='button ghost small';
    close.textContent=tr('Close','إغلاق');close.onclick=()=>dialog.close();
    dialog.append(heading,list,close);document.body.append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
    const valid=()=>dialog.open&&activeSession?.id===sessionId&&activeProject?.id===projectId&&currentUser?.id===owner;
    async function renderList(){
      list.replaceChildren(textElement('p',tr('Loading archives…','جارٍ تحميل الأرشيف…')));
      try{
        const data=await window.nativeSession.archives(sessionId);if(!valid())return;
        list.replaceChildren();
        if(!data.archives?.length){list.append(textElement('p',tr('No archived chats yet.','لا توجد محادثات مؤرشفة بعد.')));return;}
        for(const archive of data.archives){
          const button=document.createElement('button');button.type='button';
          button.className='button ghost small workspace-archive-entry';
          const date=new Date(archive.archived_at);
          button.textContent=date.toLocaleString(lang==='ar'?'ar-YE':'en-GB')+
            ' · '+Math.ceil((Number(archive.bytes)||0)/1024)+' KB';
          button.onclick=async()=>{
            button.disabled=true;
            try{
              const result=await window.nativeSession.readArchive(sessionId,archive.id);if(!valid())return;
              list.replaceChildren();
              const back=document.createElement('button');back.type='button';back.className='button ghost small';
              back.textContent=tr('Back to archives','العودة للأرشيف');back.onclick=()=>void renderList();list.append(back);
              const transcript=document.createElement('div');transcript.className='workspace-archive-transcript';
              for(const message of result.messages||[]){
                const row=document.createElement('article');row.className='workspace-archive-message';
                row.append(textElement('strong',message.role==='user'?tr('You','أنت'):'Pi'));
                const body=document.createElement('p');body.textContent=message.text;body.dir='auto';row.append(body);
                transcript.append(row);
              }
              if(!transcript.childElementCount)transcript.append(textElement('p',
                tr('No readable messages in this archive.','لا توجد رسائل قابلة للعرض في الأرشيف.')));
              if(result.truncated)transcript.append(textElement('small',
                tr('Preview is limited to 250 messages; full archive is preserved.',
                'المعاينة حتى 250 رسالة؛ الأرشيف الكامل محفوظ.')));
              list.append(transcript);
            }catch(error){if(valid())toast(error.message);}
            finally{button.disabled=false;}
          };
          list.append(button);
        }
      }catch(error){if(valid())list.replaceChildren(textElement('p',error.message));}
    }
    void renderList();
  };
  projectbar.append(archivedChats);
  projectbar.querySelector('.repo-title')?.setAttribute('hidden','');
  const context=textElement('div','','composer-context');projectbar.append(context);const workspaceDetails=q('connectionsWorkspace');workspaceDetails.append(title('Workspace details','تفاصيل مساحة العمل'),q('workspaceRepo'),q('workspaceBranch'));const gitState=textElement('span',tr('GitHub: checking…','GitHub: جارٍ التحقق…'));gitState.id='workspaceGithubState';workspaceDetails.append(gitState,q('runtimeStatus'));context.append(workspaceDays);
  const storageChip=textElement('span',tr('Storage: …','التخزين: …'));storageChip.id='workspaceStorage';context.append(storageChip);
  let storageTimer=null,storagePending=null,storageData=null;
  renderStorage=()=>{
    if(!storageData)return;
    const sum=storageData,part=sum.workspace_source==='github'?sum.github_used_mb:sum.local_used_mb;
    storageChip.hidden=false;
    storageChip.title=window.workspaceRetentionNotice(sum.cache)+' · '+tr('Gateway subscription covers the platform, not AI API/models. Connect your own provider.','الاشتراك للمنصة وليس للنماذج أو API. اربط مزودك الخاص.');
    storageChip.textContent=tr('Shared account storage: ','المساحة الموحدة للحساب: ')+sum.used_mb+' / '+sum.limit_mb+' MB · '+tr('Remaining: ','المتبقي: ')+(sum.remaining_bytes/1048576).toFixed(2)+' MB';
    for(const [kind,bucket] of projectBuckets){
      const used=kind==='github'?sum.github_used_mb:sum.local_used_mb;
      const notice=bucket.usageNotice;
      notice.textContent=tr('Same account quota: ','نفس حصة الحساب: ')+sum.used_mb+' / '+sum.limit_mb+' MB · '+tr('Remaining: ','المتبقي: ')+(sum.remaining_bytes/1048576).toFixed(2)+' MB · '+tr('This category: ','هذا القسم: ')+used+' MB';
      notice.title=tr('Both sections use one quota; GitHub remote storage is not counted.','القسمان يستخدمان حصة واحدة؛ لا تدخل مساحة المستودعات البعيدة في GitHub ضمن الحد.');
      notice.classList.toggle('storage-warning',sum.percent_used>=80);
    }
  };
  async function loadStorage(){
    if(!activeWorkspace){storageChip.textContent='';return;}
    const workspaceId=activeWorkspace.id;if(storagePending?.id===workspaceId)return storagePending.promise;
    const promise=(async()=>{try{const s=await api('/api/workspaces/'+workspaceId+'/storage');if(activeWorkspace?.id===workspaceId){storageData=s;renderStorage();}}catch(error){if(activeWorkspace?.id===workspaceId)storageChip.textContent='';}})();
    storagePending={id:workspaceId,promise};try{return await promise;}finally{if(storagePending?.promise===promise)storagePending=null;}
  }
  let dashboardNavReady=false;
  syncWorkspacePolling=function(){
    if(dashboardNavReady)placeDashboardNav();
    const needed=activeWorkspace&&!document.hidden&&q('workspacePage').classList.contains('active');
    if(!needed){clearInterval(storageTimer);storageTimer=null;return;}
    if(!storageTimer)storageTimer=setInterval(()=>loadStorage().catch(()=>{}),15000);
  }
  document.addEventListener('visibilitychange',syncWorkspacePolling);
  const controls=q('promptForm').lastElementChild;controls.classList.add('composer-controls');
  const activity=textElement('section','','workspace-activity');activity.id='workspaceActivity';activity.setAttribute('aria-label',tr('Pi activity','نشاط Pi'));
  const activityStage=textElement('p','','activity-stage');activityStage.setAttribute('role','status');
  const activitySummary=textElement('div','','activity-summary');
  const capabilityView=document.createElement('details');capabilityView.className='agent-capabilities';capabilityView.append(text('summary','Tools & skills','الأدوات والمهارات'));
  const capabilityBody=textElement('div');capabilityView.append(capabilityBody);workspaceDetails.append(capabilityView);activity.append(activityStage,activitySummary);
  const liveSteps=textElement('section','','live-tool-steps');
  liveSteps.hidden=true;liveSteps.setAttribute('aria-label',tr('Live execution steps','خطوات التنفيذ المباشرة'));
  const liveTitle=textElement('p',tr('Live execution steps','خطوات التنفيذ المباشرة'),'activity-stage');
  const liveList=document.createElement('ol');liveList.style.margin='4px 0';liveList.style.paddingInlineStart='24px';
  liveSteps.append(liveTitle,liveList);
  const liveCalls=new Map();let liveSession=null;
  function resetLiveSteps(id){liveCalls.clear();liveList.replaceChildren();liveSteps.hidden=true;liveSession=id;}
  window.resetLiveToolActivity=id=>{if(activeSession?.id===id)resetLiveSteps(id);};
  window.finishLiveToolActivity=id=>{if(liveSession!==id)return;for(const row of liveCalls.values())if(row.status==='running'){row.status='interrupted';row.node.textContent=workLabel(row)+' · '+activityDetail(row);}};
  function recordLiveStep(data){
    if(!activeSession||!data.id||!data.native||data.workspace_id!==activeWorkspace?.id)return;
    if(liveSession!==activeSession.id)resetLiveSteps(activeSession.id);
    let entry=liveCalls.get(data.id);
    if(!entry){entry={node:document.createElement('li')};liveList.append(entry.node);liveCalls.set(data.id,entry);}
    Object.assign(entry,data);
    const causes={file_not_found:tr('File not found','الملف غير موجود'),command_not_found:tr('Required executable missing','برنامج التشغيل غير موجود'),storage_limit:tr('Storage/quota exhausted','المساحة أو الحصة ممتلئة'),permission_denied:tr('Permission denied','رُفضت الصلاحية'),tool_unavailable:tr('Tool unavailable','الأداة غير متاحة'),timeout:tr('Timeout','انتهت المهلة'),invalid_arguments:tr('Invalid arguments','معاملات غير صحيحة'),network_unavailable:tr('Service unavailable','الخدمة غير متاحة'),tool_failed:tr('Cause not confirmed','السبب غير مؤكد')};
    entry.node.textContent=[workLabel(entry),activityDetail(entry),entry.status==='error'?causes[entry.error_kind]:''].filter(Boolean).join(' · ');
    while(liveCalls.size>12){const key=liveCalls.keys().next().value;liveCalls.get(key).node.remove();liveCalls.delete(key);}
    liveSteps.hidden=false;
  }
  let activitySession=null;
  function keepChatActivity(){const feed=q('agentFeed');if(!activeSession)return;
    if(activitySession!==activeSession.id){activitySession=activeSession.id;activity.dataset.state='';activityStage.textContent=activitySummary.textContent='';if(liveSession!==activeSession.id)resetLiveSteps(activeSession.id);}
    if(liveSteps.parentElement!==activity)activity.append(liveSteps);
    const host=liveSteps.hidden?([...feed.querySelectorAll(':scope>.agent-response')].at(-1)||feed):feed;
    if(activity.parentElement!==host)host.append(activity);
  }
  new MutationObserver(keepChatActivity).observe(q('agentFeed'),{childList:true});
  let capabilityWorkspace='',capabilityPending=false;
  capabilityView.addEventListener('toggle',async()=>{
    if(!capabilityView.open||!activeWorkspace||capabilityPending||capabilityWorkspace===activeWorkspace.id)return;
    const id=activeWorkspace.id,owner=currentUser?.id;capabilityPending=true;capabilityBody.textContent=tr('Loading workspace Pi tools and skills…','جارٍ تحميل أدوات ومهارات Pi للمساحة…');
    try{
      if(location.hostname==='opencode-gateway.codes'&&window.nativeSession?.active()){
        // The historical Gateway runtime/capabilities route is absent on Pi
        // LIVE. Use the already-running Pi Native /agent command discovery.
        const workspace=await api('/api/workspaces/'+encodeURIComponent(id));
        if(workspace?.id!==id||typeof workspace.native_directory!=='string')
          throw Error(tr('Owned Pi project directory unavailable','مجلد مشروع Pi المملوك غير متاح'));
        const commands=await window.nativeDirectTest.direct('agent',{
          directory:workspace.native_directory
        });
        if(activeWorkspace?.id!==id||currentUser?.id!==owner)return;
        if(!Array.isArray(commands))throw Error('Invalid Pi installed-command inventory');
        capabilityBody.replaceChildren(text('p',
          'Pi native tools run in this project. The installed coding agent includes read, write, edit and bash. Actual tool execution depends on permissions and project access.',
          'أدوات Pi الأصلية تعمل ضمن هذا المشروع. يتضمن وكيل البرمجة المثبت read وwrite وedit وbash، ويعتمد التنفيذ الفعلي على الصلاحيات والوصول للمشروع.'));
        const items=commands.filter(row=>row&&typeof row.name==='string');
        const skills=items.filter(row=>row.source==='skill');
        const extensions=items.filter(row=>row.source==='extension');
        const prompts=items.filter(row=>row.source==='prompt');
        capabilityBody.append(
          textElement('p',tr('Core tools: read, write, edit, bash; Todo is available when the installed Pi extension registers it.',
            'الأدوات الأساسية: read وwrite وedit وbash؛ تظهر Todo عندما تسجّل إضافة Pi المثبتة أداتها.')),
          textElement('p',tr('Installed skills: ','المهارات المثبتة: ')+(skills.map(row=>row.name).join(', ')||
            tr('None reported','لم يُبلّغ عن مهارات'))),
          textElement('p',tr('Extension commands: ','أوامر الإضافات: ')+(extensions.map(row=>row.name).join(', ')||
            tr('None reported','لم يُبلّغ عن أوامر إضافية'))),
          textElement('p',tr('Prompt templates: ','قوالب الأوامر: ')+(prompts.map(row=>row.name).join(', ')||
            tr('None reported','لم يُبلّغ عن قوالب')))
        );
        capabilityWorkspace=id;
      }else{
        const data=await api('/api/workspaces/'+id+'/runtime/capabilities?view=agent');
        if(activeWorkspace?.id!==id||currentUser?.id!==owner)return;
        capabilityBody.replaceChildren(text('p','Reported by this workspace runtime. Agent permissions and admin policy still apply; the agent chooses tools and skills during execution.','مُعلنة من بيئة هذه المساحة. تبقى صلاحيات الوكيل وسياسة الإدارة مطبّقة؛ يختار الوكيل الأدوات والمهارات أثناء التنفيذ.'));
        const tools=textElement('p',tr('Tools: ','الأدوات: ')+(data.tools||[]).map(tool=>tool+(data.tool_policy?.[tool]===false?tr(' (Restricted)',' (مقيّد)'):'')).join(', '));
        const skills=textElement('p',tr('Skills: ','المهارات: ')+(data.skills||[]).map(skill=>skill.name).join(', '));capabilityBody.append(tools,skills);
        if(!data.tools?.length)tools.textContent=tr('No tools reported by Pi.','لم يعلن Pi عن أدوات.');
        if(!data.skills?.length)skills.textContent=tr('No skills reported by Pi.','لم يعلن Pi عن مهارات.');
        for(const error of Object.values(data.errors||{}))capabilityBody.append(textElement('p',error.detail));
        if(!Object.keys(data.errors||{}).length)capabilityWorkspace=id;
      }
    }catch(error){if(activeWorkspace?.id===id&&currentUser?.id===owner)capabilityBody.textContent=error.message;}
    finally{capabilityPending=false;}
  });
  const stages={submitted:['Request accepted','تم قبول الطلب'],analyzing:['Analyzing project','تحليل المشروع'],tool_activity:['Tool activity','نشاط أداة'],reading_files:['Reading files','قراءة الملفات'],editing:['Editing file','تعديل ملف'],running_command:['Running command','تشغيل أمر'],running_tests:['Running validation','تشغيل الفحص'],waiting_approval:['Waiting for approval','بانتظار الموافقة'],completed:['Completed','اكتمل'],failed:['Failed','فشل'],cancelled:['Cancelled','أُلغي التنفيذ']};
  const toolNames={delete:['Delete project path','حذف ملف أو مجلد من المشروع'],find:['Find files','البحث عن الملفات'],ls:['List files','عرض الملفات'],todo:['Update task list','تحديث المهام'],project_preview:['Check preview','فحص المعاينة'],read:['Read files','قراءة الملفات'],list:['List files','عرض الملفات'],glob:['Search files','البحث عن الملفات'],grep:['Search content','البحث في المحتوى'],write:['Write files','كتابة الملفات'],edit:['Edit files','تعديل الملفات'],apply_patch:['Apply changes','تطبيق التغييرات'],bash:['Run command','تشغيل أمر'],question:['Ask a question','طلب توضيح'],todowrite:['Update task list','تحديث قائمة المهام'],todoread:['Read task list','قراءة قائمة المهام'],webfetch:['Read web page','قراءة صفحة ويب'],websearch:['Search the web','البحث في الويب']};
  const toolName=tool=>tr(...(toolNames[tool]||['Run tool','تشغيل أداة']));
  const statuses={pending:['Waiting','بانتظار التنفيذ'],running:['Running','قيد التشغيل'],completed:['Completed','اكتمل'],error:['Failed','فشل']};
  const operations={inspected:['Inspected','تم فحصه'],changed:['Changed','تم تغييره'],created:['Created','تم إنشاؤه'],deleted:['Deleted','تم حذفه'],moved:['Moved','تم نقله']};
  const activityLabel=(map,value)=>tr(...(map[value]||['Reported','مُعلن']));
  const workLabel=row=>(row.status==='interrupted'?tr('Execution ended; last reported step: ','انتهى التنفيذ؛ آخر خطوة مُعلنة: '):row.status==='running'?tr('In progress: ','جارٍ '):row.status==='completed'?tr('Completed: ','اكتمل: '):row.status==='error'?tr('Failed: ','تعذّر: '):tr('Waiting: ','بانتظار: '))+toolName(row.tool);
  function activityDetail(row){
    const parts=[];
    if(row.command)parts.push(row.command+(row.command_limited?tr(' (arguments hidden)',' (المعاملات مخفية)'):''));
    for(const file of (row.files||[]).slice(0,5))parts.push(file.path);
    if(Number.isInteger(row.exit_code))parts.push(tr('Exit code: ','رمز الخروج: ')+row.exit_code);
    if(Number.isFinite(row.duration_ms)&&row.duration_ms>=0)parts.push((row.duration_ms/1000).toFixed(1)+tr(' s',' ث'));
    return parts.join(' · ');
  }
  window.renderWorkspaceEventLine=(kind,data={})=>{
    if(kind==='activity'&&['todowrite','todoread'].includes(data.tool)){window.refreshWorkspaceTodos?.();return;}
    if(kind==='activity')recordLiveStep(data);
    keepChatActivity();
    const final=typeof activeSession==='undefined'?null:activeSession?.execution_status;
    if(['completed','failed','cancelled'].includes(final))kind=final;
    activity.dataset.state=kind==='activity'?(data.status||'pending'):kind;
    const label=kind==='activity'?[workLabel(data),activityDetail(data)].filter(Boolean).join(' · '):stages[kind]?activityLabel(stages,kind):activityStage.textContent;
    if(activityStage.textContent!==label)activityStage.textContent=label;
  };
  window.renderMessageActivity=(host,rows)=>{
    rows=rows.filter(row=>!['todowrite','todoread'].includes(row.tool));
    const ended=typeof activeSession!=='undefined'&&['completed','failed','cancelled'].includes(activeSession?.execution_status);
    if(ended)rows=rows.map(row=>['pending','running'].includes(row.status)?{...row,status:'interrupted'}:row);
    if(!rows.length)return;
    const details=document.createElement('details');details.className='message-activity'+(rows.some(row=>row.native)?' native-activity':'');
// Native Pi owns tool execution. Keep the UI summary compact;
// show failures by default, but never expose tool arguments automatically.
const failures=rows.filter(row=>row.status==='error').length;
details.open=rows.length<=5&&rows.some(row=>row.status==='error'||row.native&&['pending','running'].includes(row.status));
if(rows.some(row=>row.native))details.dataset.activityId='group';
const count=rows.length;
details.append(textElement('summary',tr('Tool activity','نشاط الأدوات')+' · '+count+
  (failures?' · '+failures+' '+tr('failed','فشل'):'')));const list=document.createElement('ul');
    for(const row of rows){const item=document.createElement('li'),step=document.createElement('details');step.className='tool-execution';step.dataset.state=row.status;step.open=row.status==='error'&&rows.length<=5;
      const heading=textElement('summary',workLabel(row)+(row.native&&row.files?.length?' · '+row.files.slice(0,3).map(f=>f.path).join(', '):''));step.append(heading);
      if(row.native){step.dataset.activityId=row.id;for(const node of [details,step]){if(node.dataset.tracked)continue;node.dataset.tracked='1';const summary=node.querySelector('summary');summary?.addEventListener('click',()=>{node.dataset.userToggled='1';});node.addEventListener('toggle',()=>{if(node.dataset.userToggled)node.dataset.userOpen=String(node.open);});}}
      if(row.command){const pre=textElement('pre','','tool-execution-code'),command=textElement('code',row.command+(row.command_limited?tr(' (arguments hidden)',' (المعاملات مخفية)'):''),'activity-command');pre.dir='ltr';pre.append(command);step.append(pre);}
      const result=textElement('div','','tool-execution-result');
      if(row.status==='error'){
        const explanations={storage_limit:['Workspace storage or quota is exhausted. Review actual usage; do not install packages locally.','مساحة العمل أو حصتها ممتلئة. راجع الاستخدام الفعلي دون تثبيت الحزم محلياً.'],file_not_found:['The requested file/path was not found. Check the project and filename before retrying.','الملف أو المسار المطلوب غير موجود. تحقق من المشروع واسم الملف قبل إعادة المحاولة.'],permission_denied:['Access was denied. Review the requested path and permissions; do not bypass protection.','رُفض الوصول. راجع المسار والصلاحيات دون تجاوز الحماية.'],approval_rejected:['The requested operation was rejected. It was not authorized to continue.','رُفضت الموافقة على العملية؛ لم يُسمح لها بالمتابعة.'],command_not_found:['The required executable was not found in this runtime.','برنامج تشغيل الأمر المطلوب غير موجود في هذه البيئة.'],timeout:['The tool exceeded its time limit. Inspect its result before retrying.','تجاوزت الأداة المهلة. تحقق من نتيجتها قبل إعادة المحاولة.'],unsupported_format:['The tool cannot read this file format. Use a supported format or an authorized reader.','الأداة لا تدعم صيغة هذا الملف. استخدم صيغة مدعومة أو أداة قراءة مناسبة.'],interrupted:['Tool execution was interrupted before it finished. No successful result was confirmed; review the conversation before retrying.','توقف تنفيذ الأداة قبل اكتماله؛ لم تتأكد نتيجة ناجحة. راجع المحادثة قبل إعادة الطلب.'],invalid_arguments:['The tool rejected its input. The agent needs to correct the arguments before trying again.','رفضت الأداة المدخلات؛ يحتاج الوكيل إلى تصحيح معاملات الطلب قبل إعادة المحاولة.'],tool_unavailable:['This tool is unavailable or disabled for the selected agent. Use an available tool without bypassing permissions.','هذه الأداة غير متاحة أو معطلة للوكيل المحدد. استخدم أداة متاحة دون تجاوز الصلاحيات.'],dependency_missing:['A required module or dependency is missing. It must be prepared in the authorized isolated runtime.','وحدة أو اعتمادية مطلوبة غير موجودة؛ يلزم تجهيزها في بيئة التشغيل المعزولة والمصرح بها.'],network_unavailable:['The tool could not reach its required service or resolve its hostname. Check service availability and permitted networking.','تعذر على الأداة الاتصال بالخدمة المطلوبة أو تحديد عنوانها. تحقق من توفر الخدمة والاتصال المسموح به.'],tool_failed:['The operation failed. Pi did not provide a recognized cause that can be displayed here. Ask the agent to inspect this failure before retrying.','فشلت العملية، ولم تتوفر تفاصيل واضحة قابلة للعرض عن سببها. اطلب من الوكيل فحص هذا الفشل قبل إعادة المحاولة.']};
        result.append(textElement('p',tr(...(explanations[row.error_kind]||explanations.tool_failed)),'tool-error-explanation'));
      }
      if(Number.isInteger(row.exit_code))result.append(textElement('small',tr('Exit code: ','رمز الخروج: ')+row.exit_code));
      if(Number.isFinite(row.duration_ms)&&row.duration_ms>=0)result.append(textElement('small',(row.duration_ms/1000).toFixed(1)+tr(' s',' ث')));
      for(const key of ['matches','count'])if(Number.isInteger(row[key]))result.append(textElement('small',(key==='matches'?tr('Matches: ','نتائج: '):tr('Items: ','عناصر: '))+row[key]));
      for(const file of row.files||[]){const text=file.path+' · '+(row.status==='completed'?activityLabel(operations,file.operation):tr('Requested','مطلوب'));
        if(row.native&&file.operation!=='deleted'){
          const owner=currentUser?.id,workspaceId=row.workspace_id,link=textElement('button',text,'native-file-link');link.type='button';link.dir='auto';link.title=tr('Open owned Workspace file','فتح ملف مساحة العمل المملوكة');link.onclick=()=>{if(currentUser?.id===owner&&activeWorkspace?.id===workspaceId)window.openWorkspaceFile?.(file.path,{owner,workspaceId});};result.append(link);
        }else result.append(textElement('div',text));
      }step.append(result);item.append(step);list.append(item);
    }details.append(list);host.append(details);
  };
  window.renderActivitySummary=rows=>{
    if(typeof activeSession!=='undefined'&&['completed','failed','cancelled'].includes(activeSession?.execution_status))window.renderWorkspaceEventLine(activeSession.execution_status);
    const files=new Set(),inspected=new Set(),failures=new Set();
    const currentRows=rows.slice(rows.findLastIndex(row=>row.role==='user')+1);
    for(const row of currentRows)for(const entry of row.activity||[]){if(entry.status==='error')failures.add(toolName(entry.tool));if(entry.status==='completed')for(const file of entry.files||[])(file.operation==='inspected'?inspected:files).add(file.path);}
    const changed=files.size?tr('Reported file changes: ','تغييرات الملفات المُعلنة: ')+[...files].slice(0,20).join(', '):'';
    const read=inspected.size?tr('Files inspected: ','الملفات التي فُحصت: ')+[...inspected].slice(0,20).join(', '):'';
    keepChatActivity();const failed=failures.size?tr('Reported tool failures: ','أخطاء الأدوات المُعلنة: ')+[...failures].join(', ')+tr(' — see the error details above.',' — راجع تفاصيل الخطأ أعلاه.'):'';const summary=[changed,read,failed].filter(Boolean).join(' · ');if(activitySummary.textContent!==summary)activitySummary.textContent=summary;window.refreshWorkspaceTodos?.();
  };
  const agent=q('agentSelect');agent.title=tr('Agent','الوكيل');controls.insertBefore(agent,q('providerSelect'));
  const nativeVariant=document.createElement('select');nativeVariant.id='nativeVariantSelect';nativeVariant.hidden=true;nativeVariant.setAttribute('aria-label',tr('Model variant','خيار النموذج'));controls.insertBefore(nativeVariant,q('modelSelect').nextSibling);
  const manualModel=btn('manualNativeModel','Manual model','اختيار نموذج يدوي',async()=>{
    if(!window.nativeSession?.active()||!activeWorkspace)return;
    const owner=currentUser?.id,id=activeWorkspace.id;
    const values=await window.requestForm(tr('Choose from the complete Native catalog','اختيار من كتالوج Native الكامل'),[{name:'provider',label:tr('Native provider ID','معرّف المزوّد في Native'),value:chosenProvider||'',required:true},{name:'model',label:tr('Native model ID','معرّف النموذج في Native'),value:chosenModel||'',required:true}],tr('Select','اختيار'));
    if(!values||currentUser?.id!==owner||activeWorkspace?.id!==id)return;
    const data=await api('/api/workspaces/'+id+'/providers/'+encodeURIComponent(values.provider)+'/models');
    if(currentUser?.id!==owner||activeWorkspace?.id!==id)return;
    if(!data.connected||data.allowed===false||!data.models?.[values.model]||data.models[values.model].enabled===false)throw Error(tr('Connect this provider to your account and choose an allowed Native model.','اربط هذا المزوّد بحسابك واختر نموذج Native مسموحًا.'));
    chosenProvider=values.provider;chosenModel=values.model;await refreshChoices(chosenProvider,true);saveNativeSelection();
  });controls.append(manualModel);
  function savedBudgetModel(){try{const id=currentUser?.id;if(!id)return null;const v=JSON.parse(localStorage.getItem('og-model-preference:'+id)||'null');return typeof v?.providerID==='string'&&typeof v?.modelID==='string'&&v.providerID&&v.modelID?v:null;}catch{return null;}}
  function persistBudgetModel(providerID,modelID){if(!currentUser?.id||currentUser.role==='guest'||!providerID||!modelID)return;try{localStorage.setItem('og-model-preference:'+currentUser.id,JSON.stringify({providerID,modelID}));localStorage.setItem('og-model-by-provider:'+currentUser.id+':'+providerID,modelID);}catch{}}
  function rememberedProviderModel(providerID){try{return localStorage.getItem('og-model-by-provider:'+currentUser?.id+':'+providerID)||'';}catch{return '';}}
  function saveNativeSelection(){if(window.nativeSession?.active()&&activeSession)window.nativeSession.select(activeSession.id,{providerID:q('providerSelect').value,modelID:q('modelSelect').value,agent:agent.value,variant:nativeVariant.value||undefined});}
  function renderNativeVariants(){
    if(!window.nativeSession?.active()){nativeVariant.hidden=true;return;}
    const snapshot=window.workspaceRuntime.peek(activeWorkspace?.id),provider=snapshot?.providers.find(p=>p.id===q('providerSelect').value),model=provider?.models.find(m=>m.id===q('modelSelect').value);
    const previous=window.nativeSession.selection(activeSession?.id),selected=previous?.providerID===provider?.id&&previous?.modelID===model?.id?previous.variant:'';
    nativeVariant.replaceChildren(new Option(tr('Default variant','الخيار الافتراضي'),''));for(const variant of Object.keys(model?.variants||{}))nativeVariant.add(new Option(variant,variant));nativeVariant.value=selected||'';nativeVariant.hidden=nativeVariant.options.length<2;
  }
  nativeVariant.onchange=saveNativeSelection;
  q('providerSelect').setAttribute('aria-label','Provider');q('modelSelect').setAttribute('aria-label','Model');
  const attach=btn('attachFiles','','',()=>openAttachPicker(),'icon-btn');attach.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.4 11.05 12.3 20.2a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.6 3.6 0 0 1 5.1 5.1l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg>';attach.title=tr('Attach files','إرفاق ملفات');attach.setAttribute('aria-label',attach.title);attach.title=tr(
    'Attach PNG, JPEG, WebP, PDF, TXT or MD. Up to 25 MB total and 256 KB per text file.',
    'إرفاق PNG أو JPEG أو WebP أو PDF أو TXT أو MD. حتى 25 ميجابايت إجمالًا و256 كيلوبايت لكل ملف نصي.');
  controls.prepend(attach);
  const attachmentList=textElement('div','','composer-attachments');attachmentList.id='composerAttachments';attachmentList.setAttribute('aria-live','polite');q('promptInput').before(attachmentList);
  let attachments=[],attachmentRevision=0,attachmentBatch=null;
  const releasePreview=item=>{if(item.preview){URL.revokeObjectURL(item.preview);item.preview=null;}};
  async function cancelUpload(item){
    if(item.cancelling)return;
    item.cancelling=true;item.cancelled=true;item.controller?.abort();
    // A rejected/cancelled inline attachment must leave the composer,
    // including its browser-held Data URL. Do not touch project originals.
    releasePreview(item);item.url=null;item.state='cancelled';
    attachments=attachments.filter(value=>value!==item);
    item.cancelling=false;renderAttachments();saveNativeDraft();
  }
  const clearAttachments=()=>{
    attachmentRevision++;attachmentBatch=null;
    for(const item of attachments){
      item.controller?.abort();
      // Moving to another conversation must not leave an active partial upload
      // behind. Do not remove a ready draft or a Native-leased attachment.

      releasePreview(item);item.url=null;
    }
    attachments=[];attachmentList.replaceChildren();q('promptInput').required=true;
  };
  window.discardTemporaryPiAttachments=()=>{
    if(sending)return;
    const temporary=attachments.filter(item=>item.nativeInline);
    if(!temporary.length)return;
    attachmentRevision++;attachmentBatch=null;
    for(const item of temporary){item.cancelled=true;item.controller?.abort();releasePreview(item);item.url=null;}
    attachments=attachments.filter(item=>!item.nativeInline);
    renderAttachments();saveNativeDraft();
  };
  const renderAttachments=()=>{
    q('promptInput').required=!attachments.some(item=>item.state==='ready'&&!item.cancelled);
    attachmentList.replaceChildren();for(const item of attachments){const card=textElement('div','','composer-attachment');
      if(item.preview){const image=document.createElement('img');image.src=item.preview;image.alt='';card.append(image);}
      const label=textElement('span',item.name);label.dir='auto';label.append(textElement('small',item.error|| (item.path?item.type+' · '+Math.ceil(item.size/1024)+' KB'+(item.optimized?tr(' · compressed',' · مضغوط'):''):item.state==='preparing'?tr('Preparing image…','جارٍ تجهيز الصورة…'):tr('Uploading…','جارٍ رفع الملف…'))));
      const remove=textElement('button',['preparing','uploading'].includes(item.state)?tr('Cancel upload','إلغاء الرفع'):'×');remove.type='button';
      remove.disabled=item.cancelling||(item.state!=='uploading'&&(sending||Boolean(pendingSubmission)));
      remove.setAttribute('aria-label',item.temporary?tr('Cancel temporary attachment','إلغاء المرفق المؤقت'):tr('Remove attachment; keep workspace file','إزالة المرفق مع إبقاء ملف مساحة العمل'));
      remove.onclick=async()=>{if(item.state!=='uploading'&&(sending||pendingSubmission))return;
        if(item.temporary&&!item.cancelled){await cancelUpload(item);return;}
        attachments=attachments.filter(a=>a!==item);releasePreview(item);renderAttachments();saveNativeDraft();
      };card.append(label,remove);attachmentList.append(card);
    }
  };
  window.restoreComposerAttachments=files=>{if(sending||pendingSubmission)return;clearAttachments();attachments=(files||[]).slice(0,10).filter(file=>!file.nativeInline).map(file=>({name:file.name,path:file.path,size:file.size,type:file.mime||file.type||tr('File','ملف'),temporary:file.temporary,id:file.id,owner:currentUser?.id,workspaceId:activeWorkspace?.id,state:'ready'}));renderAttachments();};
  const sentAttachments=payload=>{const paths=new Set((payload?.attachments||[]).map(a=>a.path));for(const item of attachments.filter(a=>paths.has(a.path)))releasePreview(item);attachments=attachments.filter(a=>!paths.has(a.path));renderAttachments();};
  const chatAttachmentLimit=25*1024*1024;
  const chatImageMimes={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'};
  // Bound decoded images before allocating a bitmap and leave animated files intact.
  async function chatImageDimensions(file,mime){
    const data=new DataView(await file.slice(0,256*1024).arrayBuffer());
    const len=data.byteLength;
    const word=(offset,value)=>offset+4<=len&&data.getUint32(offset)===value;
    const dims=(width,height)=>width&&height?{width,height}:null;
    if(mime==='image/png'){
      if(!word(0,0x89504e47)||!word(4,0x0d0a1a0a)||!word(12,0x49484452)||len<24)return null;
      for(let pos=8;pos+12<=len;){
        if(word(pos+4,0x6163544c))return null; // APNG
        if(word(pos+4,0x49444154))return dims(data.getUint32(16),data.getUint32(20));
        pos+=data.getUint32(pos)+12;
      }
    }else if(mime==='image/jpeg'){
      if(len<4||data.getUint16(0)!==0xffd8)return null;
      for(let pos=2;pos+4<len;){
        if(data.getUint8(pos++)!==255)break;
        while(pos<len&&data.getUint8(pos)===255)pos++;
        if(pos+2>=len)break;
        const marker=data.getUint8(pos++);
        if(marker===0xda||marker===0xd9)break;
        if(marker===1||(marker>=0xd0&&marker<=0xd7))continue;
        const length=data.getUint16(pos);
        if(length<2||pos+length>len)break;
        if(length>=8&&[0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))
          return dims(data.getUint16(pos+5),data.getUint16(pos+3));
        pos+=length;
      }
    }else if(mime==='image/webp'){
      if(!word(0,0x52494646)||!word(8,0x57454250)||len<21)return null;
      const u24=pos=>data.getUint16(pos,true)+(data.getUint8(pos+2)<<16);
      if(word(12,0x56503858)&&len>=30){ // VP8X
        if(data.getUint8(20)&2)return null;
        return dims(1+u24(24),1+u24(27));
      }
      if(word(12,0x5650384c)&&len>=25&&data.getUint8(20)===0x2f){ // VP8L
        const bits=data.getUint32(21,true);
        return dims(1+(bits&0x3fff),1+((bits>>>14)&0x3fff));
      }
      if(word(12,0x56503820)&&len>=30&&data.getUint8(23)===0x9d&&data.getUint16(24)===0x012a) // VP8
        return dims(data.getUint16(26,true)&0x3fff,data.getUint16(28,true)&0x3fff);
    }
    return null;
  }
  async function prepareChatImage(file,mime,signal){
    if(typeof createImageBitmap!=='function')return file;
    let image,canvas;
    try{
      const dimensions=await chatImageDimensions(file,mime);
      if(signal.aborted||!dimensions||dimensions.width>12000||dimensions.height>12000||dimensions.width*dimensions.height>32000000)return file;
      const {width,height}=dimensions;
      if(file.size<1024*1024&&width*height<=4000000&&Math.max(width,height)<=2560)return file;
      image=await createImageBitmap(file);
      if(signal.aborted)return file;
      const ratio=Math.min(1,2560/Math.max(image.width,image.height),Math.sqrt(4000000/(image.width*image.height)));
      canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.floor(image.width*ratio));canvas.height=Math.max(1,Math.floor(image.height*ratio));
      const context=canvas.getContext('2d');if(!context)return file;
      context.imageSmoothingQuality='high';context.drawImage(image,0,0,canvas.width,canvas.height);
      const smaller=await new Promise(resolve=>canvas.toBlob(resolve,mime,0.88));
      if(signal.aborted||smaller?.type!==mime||!smaller.size)return file;
      const needsResize=Math.max(width,height)>8192||width*height>16000000;
      return smaller.size<file.size&&(needsResize||smaller.size<=file.size*0.95)?smaller:file;
    }catch{return file;}
    finally{image?.close();if(canvas)canvas.width=canvas.height=0;}
  }
  function openAttachPicker(){
    if(!activeWorkspace||attachmentBatch||window.workspaceSubmissionBlocked?.())return;
    if(!window.nativeSession?.active()){toast(tr('Pi Native is unavailable; no file was sent.','اتصال Pi Native غير متاح؛ لم يُرسل أي ملف.'));return;}
    restoreNativeDraft();
    const workspaceId=activeWorkspace.id,sessionId=activeSession?.id,owner=currentUser?.id,revision=attachmentRevision;
    const sameComposer=()=>q('workspacePage').classList.contains('active')&&revision===attachmentRevision&&
      workspaceId===activeWorkspace?.id&&sessionId===activeSession?.id&&owner===currentUser?.id;
    // Open inside the tap handler. Waiting for a dialog or a session request
    // first loses the browser's user activation on some phones.
    const picker=document.createElement('input');picker.type='file';picker.multiple=true;picker.hidden=true;picker.accept='.png,.jpg,.jpeg,.webp,.pdf,.txt,.md';
    picker.oncancel=()=>picker.remove();picker.onchange=async()=>{
      const files=[...(picker.files||[])];picker.remove();
      if(!sameComposer()||attachmentBatch||!files.length)return;
      if(files.length+attachments.length>10){toast(tr('Attach up to 10 files per message.','أرفق حتى 10 ملفات لكل رسالة.'));return;}
      const batch=Symbol();attachmentBatch=batch;updateSend();
      try{
        for(const file of files){
          if(!sameComposer())break;
          const temporary=true;
          const extension=file.name.split('.').at(-1)?.toLowerCase();
          const pendingBytes=attachments.filter(a=>!a.cancelled&&!a.error)
            .reduce((total,item)=>total+(Number(item.size)||0),0);
          const textFile=extension==='txt'||extension==='md';
          const imageMime=Object.hasOwn(chatImageMimes,extension)?chatImageMimes[extension]:null;
          const imageFile=Boolean(imageMime);
          const imageCount=attachments.filter(a=>!a.cancelled&&!a.error&&a.isImage).length;
          if(imageFile&&imageCount>=8){
            toast(tr('Attach up to 8 images per message.','أرفق حتى 8 صور لكل رسالة.'));continue;
          }
          if((!textFile&&!imageFile&&extension!=='pdf')||!file.size||
             (textFile&&file.size>256*1024)||file.size>chatAttachmentLimit||(!imageFile&&file.size+pendingBytes>chatAttachmentLimit)){
            toast(tr('Pi supports PNG/JPEG/WebP/PDF up to 25 MB combined per message; TXT/MD up to 256 KB per file.',
              'Pi يدعم الصور وPDF بحد 25 ميجابايت إجمالًا لكل رسالة، وTXT/MD حتى 256 كيلوبايت لكل ملف.'));continue;
          }
          const controller=new AbortController();
          const item={name:file.name,size:file.size,type:file.type||'application/octet-stream',
            temporary,owner,workspaceId,state:imageFile?'preparing':'uploading',controller,nativeInline:true,isImage:imageFile,
            preview:['image/png','image/jpeg','image/webp'].includes(file.type)?URL.createObjectURL(file):null};
          attachments.push(item);renderAttachments();
          const valid=()=>sameComposer()&&!item.cancelled;
          try{
            const upload=imageFile?await prepareChatImage(file,imageMime,controller.signal):file;
            if(!valid())continue;
            if(upload.size+pendingBytes>chatAttachmentLimit)throw Error(tr('Attachments exceed 25 MB combined.','إجمالي المرفقات يتجاوز 25 ميجابايت.'));
            item.optimized=upload!==file;item.size=upload.size;item.state='uploading';
            if(item.optimized){releasePreview(item);item.preview=URL.createObjectURL(upload);}
            renderAttachments();
            // Gateway checks file security and ownership ONLY before Pi receives
            // the bytes; it never evaluates the user's prompt or Pi's response.
            const form=new FormData();form.append('file',upload,file.name);
            const checked=await api('/api/workspaces/'+encodeURIComponent(workspaceId)+
              '/attachments/pi-preflight',{method:'POST',body:form,signal:controller.signal});
            if(!valid())continue;
            if(!checked?.accepted||!checked.mime)throw Error('Pi attachment preflight was not confirmed');
            if(checked.antivirus==='not_installed')submissionStatus.textContent=tr(
              'Basic structural screening passed, but antivirus scanning is unavailable. Malware-free status is NOT guaranteed.',
              'نجح الفحص الأساسي للملف لكن فحص الفيروسات غير متاح؛ لا يمكن ضمان خلوه من البرامج الخبيثة.');
            // The validated bytes are then sent directly to Pi Native.
            const dataUrl=await new Promise((resolve,reject)=>{
              const reader=new FileReader();
              reader.onload=()=>resolve(reader.result);
              reader.onerror=()=>reject(reader.error||Error('Cannot read attachment'));
              reader.readAsDataURL(upload);
            });
            if(!valid())continue;
            // FileReader uses the browser MIME (sometimes empty or wrong);
            // the security preflight verified the actual file type.
            if(!/^data:[^;,]*;base64,/i.test(dataUrl))
              throw Error('Unsupported attachment encoding');
            const nativeDataUrl=dataUrl.replace(/^data:[^;,]*;base64,/i,
              'data:'+checked.mime+';base64,');
            const data={path:'__native_inline__/'+crypto.randomUUID()+'/'+file.name,
              url:nativeDataUrl,size:upload.size,mime:checked.mime,name:file.name};
            if(!valid())continue;item.path=data.path;item.url=data.url;item.size=data.size;item.type=data.mime||item.type;item.state='ready';
            if(data.mime==='application/pdf')submissionStatus.textContent=tr(
              'PDF attached. Pi must read its actual content using tools; if unable, it must say so clearly.',
              'تم إرفاق PDF. يجب على Pi قراءة المحتوى بأدواته؛ وإن تعذرت القراءة يوضح السبب.');
            else if(data.mime.startsWith('image/'))submissionStatus.textContent=tr(
              'Image attached. The selected Pi model must support image input.',
              'تم إرفاق صورة. يجب أن يدعم نموذج Pi المختار إدخال الصور.');
          }catch(error){
            if(valid()){
              item.state='failed';
              item.error=tr('Upload failed: ','فشل رفع الملف: ')+error.message;
            }
          }
          finally{delete item.controller;if(sameComposer()){renderAttachments();saveNativeDraft();}}
        }
      }finally{
        if(attachmentBatch===batch)attachmentBatch=null;
        updateSend();
      }
      if(sameComposer())loadStorage().catch(()=>{});
    };document.body.append(picker);picker.click();
  }

  q('openTools').onclick=()=>window.openConnections('providers');q('openTools').title=tr('Open Pi provider and workspace setup','\u0641\u062a\u062d \u0625\u0639\u062f\u0627\u062f \u0645\u0632\u0648\u062f Pi \u0648\u0645\u0633\u0627\u062d\u0629 \u0627\u0644\u0639\u0645\u0644');q('chatGithub').onclick=()=>openConnections('github');
  // Project files and preview share the single persistent Project conversation.
  let sessionRows=[],sessionListPending=null,sessionCreating=null,sending=false,queuing=false,queueCount=0,queueSignature='',queueRevision=0,historyRevision=0,pendingSubmission=null,cancelRequested=false,statusPending=null;
  const submissionStatus=textElement('p','','muted-small');submissionStatus.id='submissionStatus';submissionStatus.setAttribute('role','status');q('promptForm').before(submissionStatus);
  const piLiveActivity=textElement('p','','muted-small');piLiveActivity.id='piLiveActivity';piLiveActivity.hidden=true;submissionStatus.after(piLiveActivity);
  const recoverConversation=btn('recoverNativeConversation','Recover Conversation','استعادة المحادثة',async()=>{
    const id=activeSession?.id,owner=currentUser?.id;if(!id||!window.nativeSession?.active())return;
    recoverConversation.disabled=true;
    try{
      let result=await window.nativeSession.recover(id);
      if(activeSession?.id!==id||currentUser?.id!==owner)return;
      if(result.blocked&&result.status==='idle'&&await window.confirmAction(tr('Native has no receipt for the previous prompt and is idle. Clear only the local block? Nothing will be sent. Your draft stays saved.','لا يوجد تأكيد للطلب السابق وNative متوقف الآن. إزالة الحظر المحلي فقط؟ لن يُرسل شيء وستبقى المسودة محفوظة.'))){result=await window.nativeSession.recover(id,{release:true});}
      if(activeSession?.id!==id||currentUser?.id!==owner)return;
      await refreshMessages();await window.refreshWorkspaceQuestions?.();await refreshPermissions();
      submissionStatus.textContent=result.blocked?tr('Receipt still uncertain. Draft preserved; no prompt resent.','الاستلام ما زال غير مؤكد. المسودة محفوظة ولم يُعد إرسال الطلب.'):tr('Conversation recovered. Review history; no prompt was resent.','استُعيدت المحادثة. راجع السجل؛ لم يُعد إرسال أي طلب.');
    }catch(error){if(activeSession?.id===id&&currentUser?.id===owner){submissionStatus.textContent=error.message;toast(error.message);}}
    finally{recoverConversation.disabled=false;updateSend();}
  });
  // Exceptional receipt-reconciliation action, not a full-width conversation control.
  const forceStopConversation=btn('forceStopNativeConversation','Stop and recover','إيقاف واستعادة',async()=>{
    const id=activeSession?.id,user=currentUser?.id;if(!id||!window.nativeSession?.active())return;
    forceStopConversation.disabled=true;
    try{await window.nativeSession.forceStop(id);if(activeSession?.id!==id||currentUser?.id!==user)return;await refreshMessages();await window.refreshWorkspaceQuestions?.();await refreshPermissions();submissionStatus.textContent=tr('Native confirmed this conversation is stopped. History and draft are preserved; nothing was resent.','أكد Native توقف هذه المحادثة. السجل والمسودة محفوظان؛ لم يُعد إرسال شيء.');}catch(error){if(activeSession?.id===id&&currentUser?.id===user)submissionStatus.textContent=error.message;}finally{forceStopConversation.disabled=false;updateSend();}
  });
  const recoveryAction=document.createElement('div');
  recoveryAction.hidden=true;
  recoveryAction.style.cssText='width:fit-content;max-width:100%;margin:4px 0 8px auto;';
  recoverConversation.classList.add('small');
  recoverConversation.style.cssText='width:auto;max-width:100%;min-height:32px;padding:5px 12px;white-space:normal;text-align:center;';
  recoveryAction.append(recoverConversation,forceStopConversation);
  q('promptForm').before(recoveryAction);
  const cancelAttachment=btn('cancelPendingAttachment','Cancel pending attachment','إلغاء طلب المرفق',async()=>{
    const id=activeSession?.id,owner=currentUser?.id;
    if(!id||!window.nativeSession?.pendingAttachment(id))return;
    const confirmed=await window.confirmAction(tr('Cancel the current attachment task in this conversation? Pi will stop this session only. Temporary files will be removed once Native is idle; chat history remains saved.','هل تريد إلغاء مهمة قراءة المرفق في هذه المحادثة؟ سيتوقف تنفيذ هذه الجلسة فقط، ستُنظّف الملفات المؤقتة بعد توقف Native، ويبقى سجل المحادثة محفوظًا.'));
    if(!confirmed)return;
    cancelAttachment.disabled=true;
    try{
      await window.nativeSession.cancelPendingAttachment(id);
      if(activeSession?.id!==id||currentUser?.id!==owner)return;
      submissionStatus.textContent=tr('Native processing stopped. Temporary cleanup waits for confirmed idle.','توقفت معالجة Native. ينتظر تنظيف المرفق المؤقت تأكيد التوقف.');
      await refreshMessages();await refreshSessionStatus();
    }catch(error){
      if(activeSession?.id===id&&currentUser?.id===owner){
        // Never silently swallow a Native abort failure or imply the file
        // stopped. Keep the recover/stop controls available.
        submissionStatus.textContent=tr('Pi has not confirmed cancellation. The conversation and draft are preserved: ','لم يؤكد Pi إلغاء المرفق. بقيت المحادثة والمسودة محفوظتين: ')+error.message;
        toast(submissionStatus.textContent);
      }
    }finally{cancelAttachment.disabled=false;updateSend();}
  });
  cancelAttachment.style.cssText='width:auto;min-height:32px;padding:5px 12px;font-size:12px;';
  recoveryAction.append(cancelAttachment);

  const retrySubmission=btn('retrySubmission','Check / retry same submission','تحقق / أعد نفس الطلب',()=>submitPending());retrySubmission.hidden=true;q('promptForm').before(retrySubmission);
  const filesSection=document.createElement('details');filesSection.className='workspace-side-section workspace-files';filesSection.open=true;
  const filesSummary=text('summary','Project files','ملفات المشروع');
  const filesRefresh=btn('refreshWorkspaceFiles','Refresh files','حدّث الملفات',()=>loadFiles());filesRefresh.classList.add('icon-btn','files-refresh');filesRefresh.title=tr('Refresh files','حدّث الملفات');filesRefresh.setAttribute('aria-label',filesRefresh.title);
  filesRefresh.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();});
  filesSummary.append(filesRefresh);
  // The project folder itself expands the tree; keep the existing refresh control.
  filesSummary.hidden=true;
  const filesTree=textElement('div','','files-tree');filesTree.id='workspaceFilesTree';
  const filesStatus=textElement('p',tr('Open a workspace to see its files.','افتح مساحة عمل لعرض ملفاتها.'),'muted-small');
  const filesBody=textElement('div','','section-body');filesBody.append(filesTree,filesStatus);
  filesSection.append(filesSummary,filesBody);
  const FILE_ICONS={directory:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',file:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2h8l4 4v16H6z"/><path d="M14 2v4h4"/></svg>'};
  function renderFileRows(host,rows,context={workspaceId:activeWorkspace?.id,owner:currentUser?.id,root:filesTree,status:filesStatus}){
    const valid=()=>currentUser?.id===context.owner&&context.root.isConnected&&(context.detachedProject||activeWorkspace?.id===context.workspaceId);
    host.replaceChildren();
    if(!rows.length){host.append(textElement('p',tr('Empty folder','مجلد فارغ'),'muted-small'));return;}
    const sorted=[...rows].sort((a,b)=>(a.type==='directory'?0:1)-(b.type==='directory'?0:1)||a.name.localeCompare(b.name,lang,{numeric:true,sensitivity:'base'}));
    for(const row of sorted){
      const item=textElement('div','','file-item');
      const rowButton=textElement('button','','file-row'+(row.type==='directory'?' is-directory':''));
      rowButton.type='button';rowButton.title=row.path;rowButton.dataset.path=row.path;
      rowButton.innerHTML=FILE_ICONS[row.type==='directory'?'directory':'file']+'<span></span>';rowButton.querySelector('span').textContent=row.name;
      if(row.type==='directory'){
        const children=textElement('div','','file-children');children.hidden=true;rowButton.setAttribute('aria-expanded','false');
        rowButton.onclick=async()=>{if(!valid())return;const opening=children.hidden;children.hidden=!opening;rowButton.setAttribute('aria-expanded',String(opening));if(!opening||children.dataset.loaded)return;children.dataset.loaded='1';try{const childRows=await api('/api/workspaces/'+context.workspaceId+'/files?path='+encodeURIComponent(row.path));if(!valid()||!children.isConnected)return;renderFileRows(children,childRows,context);}catch(error){if(valid()){delete children.dataset.loaded;children.replaceChildren();children.append(textElement('p',error.message,'muted-small'));}}};
        item.append(rowButton,children);
      }else{
        rowButton.onclick=()=>{if(!valid())return;context.root.querySelectorAll('.file-row.selected').forEach(node=>node.classList.remove('selected'));rowButton.classList.add('selected');context.status.textContent=row.path;if(window.nativeSession?.active())window.openWorkspaceFile?.(row.path,{owner:context.owner,workspaceId:context.workspaceId});};
        item.append(rowButton);
      }
      host.append(item);
    }
  }
  let fileLoad=null,fileViewRevision=0,fileView=null;
  window.closeNativeFile=()=>{fileViewRevision++;if(fileView){fileView.close();fileView.remove();fileView=null;}};
  window.addEventListener('authentication-cleared',window.closeNativeFile);
  window.openWorkspaceFile=async(path,expected={owner:currentUser?.id,workspaceId:activeWorkspace?.id})=>{
    if(!window.nativeSession?.active()||currentUser?.id!==expected.owner||activeWorkspace?.id!==expected.workspaceId)return;
    if(typeof path!=='string'||path.startsWith('/')||path.includes('\\')||path.split('/').some(p=>!p||p==='..'||p.startsWith('.env')||['.git','.ssh','.opencode','opencode.json','opencode.jsonc'].includes(p)))return;
    window.closeNativeFile();const revision=fileViewRevision;
    try{
      const value=await api('/api/workspaces/'+encodeURIComponent(expected.workspaceId)+'/files/content?path='+encodeURIComponent(path));
      if(revision!==fileViewRevision||currentUser?.id!==expected.owner||activeWorkspace?.id!==expected.workspaceId)return;
      const dialog=document.createElement('dialog');dialog.className='action-form-dialog native-file-dialog';fileView=dialog;
      const heading=textElement('h2',path);heading.id='nativeFileHeading';dialog.setAttribute('aria-labelledby',heading.id);
      const close=textElement('button',tr('Close','إغلاق'),'button ghost small');close.type='button';close.onclick=()=>window.closeNativeFile();
      const content=textElement('pre',value.content);content.dir='auto';content.tabIndex=0;
      dialog.append(heading,close,content);
      if(location.hostname==='opencode-gateway.codes'&&currentUser?.role!=='guest'){
        dialog.classList.add('native-source-editor');
        dialog.style.cssText='width:min(1100px,96vw);max-width:96vw;max-height:92vh;padding:16px;overflow:hidden;';
        const toolbar=textElement('div','','native-source-toolbar');
        toolbar.style.cssText='display:flex;align-items:center;gap:8px;flex-wrap:wrap;position:sticky;top:0;z-index:1;padding:8px 0;';
        toolbar.append(heading);heading.style.cssText='flex:1;min-width:0;overflow-wrap:anywhere;margin:0;';
        let original=value.content,saving=false;
        const edit=textElement('button',tr('Edit file','تعديل الملف'),'button ghost small'),save=textElement('button',tr('Save changes','حفظ التغييرات'),'button small'),cancel=textElement('button',tr('Cancel edit','إلغاء التعديل'),'button ghost small');
        const editor=document.createElement('textarea');editor.value=original;editor.dir='ltr';editor.spellcheck=false;editor.setAttribute('aria-label',tr('File source code','الكود المصدري للملف'));editor.style.cssText='display:block;box-sizing:border-box;width:100%;height:min(62vh,680px);min-height:180px;font:13px/1.65 Consolas,monospace;white-space:pre;overflow:auto;resize:vertical;tab-size:2;text-align:left;';
        const status=textElement('p','','activity-stage');status.setAttribute('role','status');
        const valid=()=>fileView===dialog&&revision===fileViewRevision&&currentUser?.id===expected.owner&&activeWorkspace?.id===expected.workspaceId;
        function editing(on){
          content.hidden=on;content.style.display=on?'none':'block';editor.hidden=!on;editor.style.display=on?'block':'none';
          save.hidden=!on;cancel.hidden=!on;edit.hidden=on;
        }
        function dirty(){return editor.value!==original;}
        function updateDirty(){save.disabled=saving||!dirty();}
        editor.addEventListener('input',updateDirty);
        editor.addEventListener('keydown',event=>{
          if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();if(!save.disabled)save.click();}
          if(event.key==='Tab'&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey){
            event.preventDefault();editor.setRangeText('  ',editor.selectionStart,editor.selectionEnd,'end');updateDirty();
          }
        });
        const requestClose=async()=>{
          if(saving)return;
          if(dirty()&&!await window.confirmAction(tr('Discard unsaved source changes?','تجاهل تعديلات الكود غير المحفوظة؟')))return;
          if(valid())window.closeNativeFile();
        };
        close.onclick=requestClose;
        dialog.addEventListener('cancel',event=>{event.preventDefault();void requestClose();});
        edit.type=save.type=cancel.type='button';
        edit.onclick=()=>{if(!valid())return;editor.value=original;status.textContent='';editing(true);updateDirty();editor.focus();};
        cancel.onclick=async()=>{if(saving)return;if(dirty()&&!await window.confirmAction(tr('Discard unsaved source changes?','تجاهل تعديلات الكود غير المحفوظة؟')))return;if(!valid())return;editor.value=original;status.textContent='';updateDirty();};
        save.onclick=async()=>{if(!valid()||saving||!dirty())return;saving=true;save.disabled=cancel.disabled=close.disabled=true;const submitted=editor.value;editor.readOnly=true;status.textContent=tr('Saving source file…','جارٍ حفظ الملف المصدري…');
          try{
            const updated=await api('/api/workspaces/'+encodeURIComponent(expected.workspaceId)+'/files/content?path='+encodeURIComponent(path),{method:'POST',body:JSON.stringify({original,content:submitted})});
            if(!valid())return;
            if(updated?.saved!==true||updated.path!==path)throw Error(tr('Save was not confirmed','لم يتأكد الحفظ'));
            original=updated.content;content.textContent=original;editor.value=original;status.textContent=tr('File saved. Rebuild the preview to see changes.','تم حفظ الملف. أعد بناء المعاينة لإظهار التعديلات.');void loadFiles();
          }catch(error){if(valid())status.textContent=error.message;}
          finally{saving=false;editor.readOnly=false;cancel.disabled=close.disabled=false;updateDirty();}
        };
        toolbar.append(save,cancel,close,edit);dialog.prepend(toolbar);
        dialog.append(editor,status);editing(true);updateDirty();
      }
      q('workspacePage').append(dialog);
      dialog.addEventListener('close',()=>{dialog.remove();if(fileView===dialog)fileView=null;});dialog.showModal();
    }catch(error){if(revision===fileViewRevision&&currentUser?.id===expected.owner&&activeWorkspace?.id===expected.workspaceId)toast(error.message);}
  };
  async function loadFiles(){
    if(!activeWorkspace){filesTree.replaceChildren();filesStatus.textContent=tr('Open a workspace to see its files.','افتح مساحة عمل لعرض ملفاتها.');return;}
    const workspaceId=activeWorkspace.id,owner=currentUser?.id,key=owner+':'+workspaceId;
    if(fileLoad?.key===key)return fileLoad.promise;
    const expanded=[...filesTree.querySelectorAll('.file-row.is-directory[aria-expanded="true"]')].map(n=>n.dataset.path).sort((a,b)=>a.split('/').length-b.split('/').length);
    const selected=filesTree.querySelector('.file-row.selected')?.dataset.path;
    filesStatus.textContent=tr('Loading files…','جارٍ تحميل الملفات…');
    const valid=()=>activeWorkspace?.id===workspaceId&&currentUser?.id===owner;
    const promise=(async()=>{
      try{
        const rows=await api('/api/workspaces/'+workspaceId+'/files');if(!valid())return;
        renderFileRows(filesTree,rows);
        for(const path of expanded){if(!valid())return;const button=[...filesTree.querySelectorAll('.file-row.is-directory')].find(n=>n.dataset.path===path);if(button)await button.onclick();}
        if(!valid())return;const button=[...filesTree.querySelectorAll('.file-row')].find(n=>n.dataset.path===selected);button?.classList.add('selected');
        filesStatus.textContent=rows.length?'':tr('This workspace is empty.','مساحة العمل فارغة.');
      }catch(error){if(valid())filesStatus.textContent=error.message;}
    })();fileLoad={key,promise};try{return await promise;}finally{if(fileLoad?.promise===promise)fileLoad=null;}
  }
  window.refreshNativeFiles=({workspaceId,owner})=>{if(activeWorkspace?.id===workspaceId&&String(currentUser?.id)===String(owner))return loadFiles();};
  const modes=textElement('nav','','workspace-panel-modes');modes.setAttribute('aria-label',tr('Workspace panel','لوحة مساحة العمل'));
  const changesMode=btn('workspaceChanges','Project files','ملفات المشروع',()=>setPanel('changes'));
  const previewMode=btn('workspacePreview','Preview','المعاينة',()=>setPanel('preview'));
  modes.append(changesMode,previewMode);
  const close=q('closeSessions');modes.append(close);
  const changesPanel=textElement('section','','workspace-changes'),previewPanel=textElement('section','','workspace-preview');
  changesPanel.id='workspaceChangesPanel';previewPanel.id='workspacePreviewPanel';previewPanel.hidden=true;
  const approvalsList=document.createElement('details');approvalsList.className='chat-approval-settings';workspaceDetails.append(approvalsList);
  const questionView=textElement('section','','chat-questions');questionView.hidden=true;let questionSession=null,questionOwner=null,questionSignature='',questionSending=false,questionRevision=0,questionError='';
  window.resetWorkspaceQuestions=()=>{questionRevision++;questionSession=null;questionOwner=null;questionSignature='';questionView.hidden=true;questionView.replaceChildren();};
  function keepQuestions(){if(!questionView.hidden&&activeSession?.id===questionSession&&currentUser?.id===questionOwner&&!questionView.isConnected)q('agentFeed').append(questionView);}
  new MutationObserver(keepQuestions).observe(q('agentFeed'),{childList:true});
  window.refreshWorkspaceQuestions=async()=>{if(!activeSession||questionSending)return;const sessionId=activeSession.id,owner=currentUser?.id,revision=++questionRevision;
    try{const data=await api('/api/sessions/'+sessionId+'/questions');if(revision!==questionRevision||activeSession?.id!==sessionId||currentUser?.id!==owner)return;questionError='';const signature=lang+JSON.stringify(data.requests||[]);
      if(questionSession===sessionId&&questionOwner===owner&&signature===questionSignature){keepQuestions();return;}
      const retained=questionSession===sessionId&&questionOwner===owner?new Map([...questionView.children].map(form=>[form.dataset.requestId,form])):new Map();
      questionSession=sessionId;questionOwner=owner;questionSignature=signature;questionView.hidden=!data.requests?.length;const nextForms=[];
      for(const request of [...new Map((data.requests||[]).map(row=>[row.id,row])).values()]){
        const shape=lang+JSON.stringify(request.questions),old=retained.get(request.id);if(old?.dataset.questionShape===shape){nextForms.push(old);continue;}
        const form=document.createElement('form');form.className='chat-approval';form.dataset.requestId=request.id;form.dataset.questionShape=shape;form.append(textElement('strong',tr('The agent needs your answer','الوكيل ينتظر إجابتك')));const groups=[];
        for(const [index,question] of request.questions.entries()){const fieldset=document.createElement('fieldset');fieldset.append(textElement('legend',question.question||question.header||tr('Choose an answer','اختر إجابة')));if(question.header&&question.question){fieldset.append(textElement('p',question.header,'question-heading'));}const inputs=[];
          for(const option of question.options){const label=document.createElement('label'),input=document.createElement('input');input.type=question.multiple?'checkbox':'radio';input.name='q'+index;input.value=option.label;label.append(input,textElement('span',option.label));if(option.description)label.append(textElement('small',option.description));if(option.recommended===true){const hint=textElement('span',tr('Recommended by agent','موصى به من الوكيل'),'question-recommended');label.append(hint);if(option.description)hint.title=option.description;}fieldset.append(label);inputs.push(input);}
          let custom=null;if(question.custom){custom=document.createElement('input');custom.type='text';custom.maxLength=2000;custom.placeholder=tr('Other — write your choice…','خيار آخر — اكتب إجابتك…');custom.setAttribute('aria-label',custom.placeholder);fieldset.append(custom);if(!question.multiple){custom.oninput=()=>{if(custom.value.trim())inputs.forEach(input=>input.checked=false);};for(const input of inputs)input.onchange=()=>{if(input.checked)custom.value='';};}}groups.push({inputs,custom,multiple:question.multiple});form.append(fieldset);
        }
        const actions=textElement('div','','chat-approval-actions'),submit=textElement('button',tr('Choose and Continue','اختر وتابع'),'button ghost small'),reject=textElement('button',tr('Cancel question','إلغاء السؤال'),'button ghost small');submit.type='submit';reject.type='button';actions.append(submit,reject);form.append(actions);
        const draftKey='og-native-question:'+owner+':'+sessionId+':'+request.id;
        const saveAnswers=()=>{try{sessionStorage.setItem(draftKey,JSON.stringify({shape,groups:groups.map(g=>({values:g.inputs.filter(i=>i.checked).map(i=>i.value),custom:g.custom?.value||''}))}));}catch{}};
        try{const saved=JSON.parse(sessionStorage.getItem(draftKey)||'null');if(saved?.shape===shape)groups.forEach((g,index)=>{const answer=saved.groups?.[index];if(answer){g.inputs.forEach(i=>i.checked=answer.values?.includes(i.value));if(g.custom)g.custom.value=String(answer.custom||'').slice(0,2000);}});}catch{}
        form.addEventListener('input',saveAnswers);form.addEventListener('change',saveAnswers);
        async function send(rejected){if(questionSending||activeSession?.id!==sessionId||currentUser?.id!==owner)return;const answers=groups.map(g=>{const selected=g.inputs.filter(i=>i.checked).map(i=>i.value),custom=g.custom?.value.trim();return [...new Set(custom?(g.multiple?[...selected,custom]:[custom]):selected)];});if(!rejected&&answers.some(a=>!a.length)){toast(tr('Answer every question.','أجب عن كل سؤال.'));return;}
          questionSending=true;form.setAttribute('aria-busy','true');form.querySelectorAll('input,button').forEach(n=>n.disabled=true);
          try{await api('/api/sessions/'+sessionId+'/questions/'+encodeURIComponent(request.id),{method:'POST',body:JSON.stringify({reject:rejected,answers:rejected?[]:answers})});try{sessionStorage.removeItem(draftKey);}catch{}questionSignature='';if(activeSession?.id===sessionId&&currentUser?.id===owner){await refreshSessionStatus();await refreshMessages();}}
          catch(error){if(activeSession?.id===sessionId&&currentUser?.id===owner){toast(error.status===404?tr('This question expired. Refreshing the conversation…','انتهت صلاحية السؤال. جارٍ تحديث المحادثة…'):error.message);if(error.status===404)questionSignature='';form.removeAttribute('aria-busy');form.querySelectorAll('input,button').forEach(n=>n.disabled=false);}}finally{questionSending=false;await window.refreshWorkspaceQuestions();}
        }
        form.onsubmit=event=>{event.preventDefault();send(false);};reject.onclick=()=>send(true);nextForms.push(form);
      }
      for(const form of [...questionView.children])if(!nextForms.includes(form))form.remove();
      let cursor=questionView.firstChild;for(const form of nextForms){if(form===cursor)cursor=cursor.nextSibling;else questionView.insertBefore(form,cursor);}
      if(!questionView.hidden)q('agentFeed').append(questionView);
    }catch(error){if(revision===questionRevision&&activeSession?.id===sessionId&&currentUser?.id===owner&&questionError!==error.message){questionError=error.message;toast(error.message);}}
  };
  const approvalBusy=new Set();let approvalOwner=null,approvalSession=null;
  const inlineApprovals=q('approvalBox');inlineApprovals.classList.add('chat-approvals');inlineApprovals.hidden=true;
  function keepInlineApprovals(){if(!inlineApprovals.hidden&&approvalOwner===currentUser?.id&&approvalSession===activeSession?.id&&!inlineApprovals.isConnected)q('agentFeed').append(inlineApprovals);}
  new MutationObserver(keepInlineApprovals).observe(q('agentFeed'),{childList:true});
  let approvalRenderRevision=0,approvalSignature='';
  async function renderApprovals(rows,sessionId){
    if(window.nativeSession?.active()){approvalOwner=currentUser?.id;approvalSession=sessionId;approvalsList.hidden=true;await window.nativeSession.permissions(inlineApprovals,rows);if(!inlineApprovals.hidden)q('agentFeed').append(inlineApprovals);return;}
    const revision=++approvalRenderRevision;
    // A runtime request has one identity; never duplicate its controls.
    rows=[...new Map(rows.map(request=>[request.id,request])).values()];
    const owner=currentUser?.id;approvalOwner=owner;approvalSession=sessionId;
    if(!activeSession||activeSession.id!==sessionId){approvalSignature='';inlineApprovals.hidden=true;inlineApprovals.replaceChildren();approvalsList.hidden=true;approvalsList.replaceChildren();return;}
    const metadata=await Promise.allSettled([api('/api/sessions/'+sessionId+'/permissions/routine'),api('/api/sessions/'+sessionId+'/permissions/remembered')]);
    if(revision!==approvalRenderRevision||activeSession?.id!==sessionId||currentUser?.id!==owner)return;
    const routineData=metadata[0].status==='fulfilled'?metadata[0].value:null,rememberedData=metadata[1].status==='fulfilled'?metadata[1].value:null;
    const signature=JSON.stringify([owner,sessionId,lang,rows,routineData,rememberedData]);
    if(approvalSignature===signature){if(!inlineApprovals.hidden&&!inlineApprovals.isConnected)q('agentFeed').append(inlineApprovals);return;}
    inlineApprovals.replaceChildren();approvalsList.replaceChildren(textElement('summary',tr('Approval settings for this conversation','إعدادات الموافقة لهذه المحادثة')));approvalsList.hidden=false;
    let routineToggle=null;
    try{if(!routineData)throw new Error('Permission settings unavailable');const routine=routineData;
      const label=document.createElement('label');label.className='routine-permissions';const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=routine.enabled===true;
      routineToggle=toggle;
      toggle.onchange=async()=>{if(activeSession?.id!==sessionId||currentUser?.id!==owner)return;toggle.disabled=true;try{await api('/api/sessions/'+sessionId+'/permissions/routine',{method:'PUT',body:JSON.stringify({enabled:toggle.checked})});await loadApprovals();}catch(error){toggle.checked=!toggle.checked;toast(error.message);}finally{toggle.disabled=false;}};
      label.append(toggle,textElement('span',tr('Allow routine project-file work; ask before running commands','السماح بأعمال ملفات المشروع المعتادة؛ الموافقة قبل تشغيل الأوامر')));approvalsList.append(label);
    }catch(error){}
    approvalsList.append(textElement('p',tr('Review permission requests directly in the conversation.','راجع طلبات الموافقة مباشرة داخل الدردشة.')));
    if(routineToggle&&!routineData.enabled&&rows.some(request=>request.reviewable&&['read','list','glob','grep','write','edit'].includes(request.permission))){
      const notice=textElement('section','','chat-approval routine-permission-notice');
      notice.append(textElement('strong',tr('Allow existing project-file edits for this conversation','السماح بتعديل ملفات المشروع الموجودة لهذه المحادثة')));
      notice.append(textElement('p',tr('Ordinary reads and new files proceed automatically. Optionally allow edits to existing project files too. Commands, scripts, deletion and protected paths still require review.','القراءة وإنشاء الملفات الجديدة تتم مباشرة. يمكنك السماح أيضًا بتعديل الملفات الموجودة. الأوامر والسكربتات والحذف والمسارات المحمية تبقى للمراجعة.')));
      const routineButton=textElement('button',tr('Allow routine files and continue','السماح بأعمال الملفات والمتابعة'),'button ghost small routine-permission-shortcut');routineButton.type='button';
      routineButton.onclick=async()=>{if(activeSession?.id!==sessionId||currentUser?.id!==owner||routineToggle.disabled)return;routineButton.disabled=true;routineToggle.checked=true;try{await routineToggle.onchange();}finally{routineButton.disabled=false;}};
      notice.append(routineButton,textElement('small',tr('This conversation only. Revoke in Connections → Workspace.','لهذه المحادثة فقط. الإلغاء من الاتصالات ← مساحة العمل.')));inlineApprovals.append(notice);
    }
    for(const request of rows){const key=owner+':'+sessionId+':'+request.id;
      const section=textElement('section','','chat-approval');section.append(textElement('strong',tr('Permission requested: ','طلب موافقة: ')+(toolNames[request.permission]?toolName(request.permission):(request.permission||tr('Operation','عملية')))),textElement('pre',(request.patterns||[]).join('\n')));
      if(!request.reviewable)section.append(textElement('p',tr('Full details are unavailable. Reject this request.','التفاصيل الكاملة غير متاحة. ارفض هذا الطلب.')));
      const buttons=textElement('div','','chat-approval-actions');
      for(const [reply,en,ar,icon] of [['reject','Reject','رفض','×'],['once','Allow once','موافقة مرة واحدة','✓'],['similar','Allow this exact request again','السماح بتكرار هذا الطلب فقط','✓✓']]){
        const button=textElement('button','','button ghost small');button.type='button';button.dataset.reply=reply;
        const mark=textElement('span','','approval-symbol');mark.innerHTML={"reject":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/></svg>","once":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M20 6 9 17l-5-5\"/></svg>","similar":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M18 6 7 17l-5-5\"/><path d=\"m22 10-7.5 7.5L13 16\"/></svg>"}[reply];button.append(mark,textElement('span',tr(en,ar)));button.disabled=approvalBusy.has(key)||(reply!=='reject'&&!request.reviewable)||(reply==='similar'&&!request.rememberable);
        button.onclick=async()=>{if(approvalBusy.has(key)||activeSession?.id!==sessionId||currentUser?.id!==owner)return;approvalBusy.add(key);buttons.querySelectorAll('button').forEach(b=>b.disabled=true);
          try{await api('/api/sessions/'+sessionId+'/permissions/'+encodeURIComponent(request.id),{method:'POST',body:JSON.stringify({reply})});if(activeSession?.id!==sessionId||currentUser?.id!==owner)return;await refreshSessionStatus();await refreshMessages();}
          catch(error){if(currentUser?.id===owner)toast(error.message);}finally{approvalBusy.delete(key);if(activeSession?.id===sessionId&&currentUser?.id===owner)await loadApprovals().catch(()=>{});}
        };buttons.append(button);
      }
      section.append(buttons,textElement('small',tr('This repeat approval covers only the exact reviewed request in this conversation.','هذا السماح بالتكرار يخص الطلب المطابق الذي راجعته في هذه المحادثة فقط.')));
      inlineApprovals.append(section);
    }
    inlineApprovals.hidden=!rows.length;if(rows.length)q('agentFeed').append(inlineApprovals);
    try{const remembered=rememberedData;
      if(remembered?.count){const note=textElement('div','','remembered-approvals');note.append(textElement('span',tr('Matching repeats approved in this conversation.','تم السماح بالطلبات المماثلة في هذه المحادثة.')));
        const clear=btn('clearRememberedApprovals','Clear remembered approvals','إلغاء الموافقات المحفوظة',async()=>{if(activeSession?.id!==sessionId||currentUser?.id!==owner)return;await api('/api/sessions/'+sessionId+'/permissions/remembered',{method:'DELETE'});await loadApprovals();});note.append(clear);approvalsList.append(note);}
    }catch(error){}
    approvalSignature=signature;
  }
  window.renderWorkspaceApprovals=renderApprovals;
  async function loadApprovals(){if(!activeSession){await renderApprovals([],null);return;}return refreshPermissions();}
  const paneResizer=document.createElement('div');paneResizer.className='pane-resizer';paneResizer.title=tr('Drag to resize','اسحب لتغيير الحجم');paneResizer.setAttribute('role','separator');paneResizer.setAttribute('aria-label',paneResizer.title);paneResizer.setAttribute('aria-orientation','vertical');paneResizer.tabIndex=0;
  let paneDragging=false,paneCustomized=false;
  const dashboardWidth=()=>Math.min(290,Math.max(210,innerWidth*.19));
  const defaultPanelWidth=()=>drawer()?Math.round(Math.min(620,innerWidth*.85)):
    Math.round(Math.min(400,Math.max(270,innerWidth*.19)));
  let panelWidth=defaultPanelWidth();
  function panelBounds(){const width=shell.getBoundingClientRect().width||innerWidth,min=drawer()?Math.min(210,Math.max(180,width-120)):210,rail=dashboardWidth();return {min,max:Math.max(min,Math.min(width*(drawer()?.85:.72),width-(drawer()?Math.min(120,width*.15):rail+340)))};}
  function setPanelWidth(value){const {min,max}=panelBounds();panelWidth=Math.round(Math.min(Math.max(min,value),Math.max(min,max)));shell.style.setProperty('--panel-w',panelWidth+'px');paneResizer.setAttribute('aria-valuenow',String(panelWidth));paneResizer.setAttribute('aria-valuemin',String(Math.round(min)));paneResizer.setAttribute('aria-valuemax',String(Math.round(Math.max(min,max))));shell.style.gridTemplateColumns='';}
  paneResizer.addEventListener('pointerdown',event=>{if(event.button!==0)return;paneDragging=true;paneResizer.setPointerCapture(event.pointerId);document.body.style.userSelect='none';event.preventDefault();});
  paneResizer.addEventListener('pointermove',event=>{if(!paneDragging)return;paneCustomized=true;const rect=shell.getBoundingClientRect();setPanelWidth(getComputedStyle(shell).direction==='rtl'?event.clientX-rect.left:rect.right-event.clientX);});
  const paneDragEnd=()=>{paneDragging=false;document.body.style.userSelect='';};paneResizer.addEventListener('pointerup',paneDragEnd);paneResizer.addEventListener('pointercancel',paneDragEnd);paneResizer.addEventListener('lostpointercapture',paneDragEnd);
  paneResizer.addEventListener('dblclick',()=>{paneCustomized=false;setPanelWidth(defaultPanelWidth());});
  paneResizer.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key))return;event.preventDefault();paneCustomized=true;setPanelWidth(panelWidth+(event.key==='ArrowRight'?-20:20)*(getComputedStyle(shell).direction==='rtl'?-1:1));});
  function clampPanelWidth(){setPanelWidth(paneCustomized?panelWidth:defaultPanelWidth());if(drawer()&&!pane.classList.contains('open'))shell.style.gridTemplateColumns='';}
  window.addEventListener('resize',clampPanelWidth);setPanelWidth(panelWidth);

  const gitSummary=q('gitSummary'),gitActions=pane.querySelector('.git-actions'),changedFiles=textElement('div','','changed-file-list'),diffView=textElement('pre','','workspace-diff');
  diffView.id='workspaceFileDiff';
  const sourceControl=textElement('section','','workspace-source-control');
  sourceControl.id='workspaceSourceControl';sourceControl.hidden=true;
  const sourceHeader=textElement('div','','source-control-header'),sourceBranch=textElement('strong','—','source-control-branch');
  const sourceTitle=textElement('div','','source-control-title');sourceTitle.append(textElement('strong',tr('Publish changes','نشر التعديلات')),textElement('small','GitHub · Source Control'));sourceHeader.append(sourceTitle,btn('refreshWorkspaceChanges','↻','↻',()=>loadChanges()));
  const commitMessage=document.createElement('textarea');commitMessage.id='workspaceCommitMessage';commitMessage.rows=2;commitMessage.maxLength=500;commitMessage.placeholder=tr('Commit message','رسالة الحفظ');commitMessage.setAttribute('aria-label',commitMessage.placeholder);
  const sourceNotice=textElement('small','','source-control-notice');sourceNotice.setAttribute('aria-live','polite');
  const publishToggle=btn('publishWorkspaceChanges','Publish changes','نشر التعديلات',()=>{if(sourceForm.hidden){sourceForm.hidden=false;publishToggle.setAttribute('aria-expanded','true');positionSourcePopover();sourceClose.focus();loadChanges();}else closeSourcePopover(true);},'button workspace-publish-toggle');
  publishToggle.setAttribute('aria-expanded','false');publishToggle.setAttribute('aria-controls','workspaceSourceForm');
  const sourceForm=textElement('div','','workspace-source-form');sourceForm.id='workspaceSourceForm';sourceForm.hidden=true;
  sourceForm.setAttribute('role','dialog');sourceForm.setAttribute('aria-label',tr('Publish changes','نشر التعديلات'));publishToggle.setAttribute('aria-haspopup','dialog');
  const sourceClose=btn('closeSourcePopover','×','×',()=>closeSourcePopover(true),'button ghost small source-close');sourceClose.setAttribute('aria-label',tr('Close','إغلاق'));sourceHeader.append(sourceClose);
  const sourceStats=textElement('div','','source-control-stats'),sourceRepo=textElement('div','','source-control-repo');
  const sourceBody=textElement('div','','source-control-body');
  const sourceIdentity=textElement('div','','source-control-identity');sourceIdentity.append(sourceRepo,sourceBranch);const sourceFooter=textElement('div','','source-control-footer');sourceFooter.append(gitActions,sourceNotice);sourceBody.append(sourceIdentity,sourceStats,gitSummary,changedFiles,diffView,commitMessage);
  sourceForm.append(sourceHeader,sourceBody,sourceFooter);sourceControl.append(publishToggle);changesPanel.append(sourceControl);
  function closeSourcePopover(restore=false){sourceForm.hidden=true;publishToggle.setAttribute('aria-expanded','false');if(restore&&publishToggle.getClientRects().length)publishToggle.focus();}
  function positionSourcePopover(){if(sourceForm.hidden)return;const p=pane.getBoundingClientRect(),a=publishToggle.getBoundingClientRect(),v=window.visualViewport, vw=v?.width||innerWidth,vh=v?.height||innerHeight,left=v?.offsetLeft||0,top=v?.offsetTop||0;const x=Math.max(left+8,p.left+8),right=Math.min(left+vw-8,p.right-8);if(right-x<100||!publishToggle.getClientRects().length){closeSourcePopover();return;}const upper=Math.max(top+8,p.top+8),lower=Math.min(top+vh-8,p.bottom-8),available=Math.max(0,lower-upper);if(available<120){closeSourcePopover();return;}const height=Math.min(680,available);const y=Math.max(upper,Math.min(a.top-height-8,lower-height));sourceForm.style.left=x+'px';sourceForm.style.top=y+'px';sourceForm.style.width=(right-x)+'px';sourceForm.style.maxHeight=height+'px';sourceForm.style.height=height+'px';}
  const sourceResizeObserver=new ResizeObserver(positionSourcePopover);sourceResizeObserver.observe(pane);
  pane.addEventListener('scroll',positionSourcePopover,{passive:true});window.addEventListener('resize',positionSourcePopover);window.visualViewport?.addEventListener('resize',positionSourcePopover);window.visualViewport?.addEventListener('scroll',positionSourcePopover);
  document.addEventListener('pointerdown',event=>{if(sourceForm.hidden||sourceGitBusy||sourceForm.contains(event.target)||publishToggle.contains(event.target)||paneResizer.contains(event.target))return;closeSourcePopover();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!sourceForm.hidden&&!sourceGitBusy){closeSourcePopover(true);}});

  let sourceGitState=null,sourceGitBusy=false,sourceGitWorkspace=null;
  function updateSourceButtons(){
    const state=sourceGitState,valid=state&&sourceGitWorkspace===activeWorkspace?.id&&activeProject?.source_type==='github'&&!sourceGitBusy;
    q('commitButton').disabled=!valid||state.clean||!commitMessage.value.trim();
    q('pushButton').disabled=!valid||!state.push_available;
    syncGit.disabled=!valid||!state.clean||!state.github_access;
    undoGit.disabled=!valid||!state.clean||!state.push_available;
    commitPush.disabled=!valid||!state.github_access||state.branch!==state.remote_branch||!!state.behind||(state.clean?!state.push_available:!commitMessage.value.trim());
  }
  commitMessage.addEventListener('input',updateSourceButtons);
  const previewProjectSelect=document.createElement('select');
  previewProjectSelect.setAttribute('aria-label',tr('Select project to preview','اختر المشروع للمعاينة'));
  previewProjectSelect.style.cssText='display:block;box-sizing:border-box;width:100%;max-width:100%;min-width:0;min-height:40px;border-radius:8px;padding:6px 28px 6px 9px;overflow:hidden;text-overflow:ellipsis;background:var(--input-bg,#fff);color:inherit';
  const previewProjectTargets=new Map();
  previewProjectSelect.addEventListener('change',()=>{
    const target=previewProjectTargets.get(previewProjectSelect.value);
    if(target&&target.workspace.id!==activeWorkspace?.id)openWorkspace(target.project,target.workspace);
  });
  const previewIdentity=textElement('div','','preview-project-identity');
  previewIdentity.style.cssText='box-sizing:border-box;min-width:0;width:100%;max-width:100%;padding:10px 12px;margin:8px 0;border:1px solid var(--border-color,#d4d9e1);border-radius:10px;display:flex;flex-direction:column;gap:6px;overflow:hidden;overflow-wrap:anywhere';
  previewIdentity.setAttribute('aria-live','polite');
  function updatePreviewIdentity(){
    const name=activeProject?.name||activeProject?.repository;
    previewIdentity.replaceChildren();
    const heading=document.createElement('strong');
    heading.textContent=name||tr('No project selected','لم يتم تحديد مشروع');
    const details=document.createElement('small');
    details.textContent=activeProject?.branch?tr('Branch: ','الفرع: ')+activeProject.branch:'';
    details.hidden=!activeProject?.branch;
    heading.style.cssText='display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    details.style.cssText='display:block;max-width:100%;overflow-wrap:anywhere';
    previewIdentity.append(heading,details,previewProjectSelect);
    const allowed=Boolean(activeWorkspace?.id&&activeProject?.id);
    requestRuntimeLibrary.hidden=!allowed||currentUser?.role==='guest';
    if(!allowed){
      previewStatus.textContent=tr('Select a project and workspace to preview.','اختر مشروعًا ومساحة عمل قبل تشغيل المعاينة.');
    }
  }
  const previewPath=document.createElement('input');previewPath.value='index.html';previewPath.setAttribute('aria-label',tr('Preview HTML entry','ملف HTML للمعاينة'));
  const previewStatus=text('p','Select Start to check this project’s preview availability.','اختر التشغيل للتحقق من توفر معاينة هذا المشروع.');
  const capacityNotice=textElement('section','','preview-capacity-notice');
  capacityNotice.hidden=true;
  previewStatus.className='preview-status';previewStatus.setAttribute('role','status');previewStatus.setAttribute('aria-live','polite');
  const frame=document.createElement('iframe');frame.title=tr('Project preview','معاينة المشروع');frame.setAttribute('sandbox','allow-scripts allow-forms');frame.setAttribute('referrerpolicy','no-referrer');frame.hidden=true;
  let previewRevision=0,previewResourceMode=null;
  function setPreviewState(state){
    previewPanel.dataset.state=state;
    if(currentUser?.role==='guest' && ['blocked','ready','error'].includes(state))inviteFeedback(previewPanel,true);
    const control=(id,disabled)=>{const button=previewActions.querySelector('#'+id);if(button)button.disabled=disabled;};
    control('startWorkspacePreview',state==='loading');
    control('refreshWorkspacePreview',state==='loading');
    control('stopWorkspacePreview',state!=='ready'&&state!=='loading');
    control('expandWorkspacePreview',state!=='ready');
    control('openWorkspacePreviewTab',state!=='ready');
    previewPanel.setAttribute('aria-busy',String(state==='loading'));
  }
  let pendingPreviewConsent=null;
  function requestExternalPreviewConsent(){
    if(pendingPreviewConsent)pendingPreviewConsent(false);
    return new Promise(resolve=>{
      const card=textElement('section','','preview-external-consent');
      card.setAttribute('role','group');
      card.setAttribute('aria-label',tr('Preview via GitHub','المعاينة عبر GitHub'));
      const heading=textElement('h3','','preview-consent-heading');
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');
      svg.setAttribute('class','ui-icon');svg.setAttribute('aria-hidden','true');use.setAttribute('href','#icon-github');svg.append(use);
      heading.append(svg,textElement('span',tr('Preview via GitHub','المعاينة عبر GitHub')));
      const note=textElement('p',tr('GitHub Actions builds previews for projects that need a build.','يجهّز GitHub Actions معاينات المشاريع التي تحتاج إلى بناء.'));
      const question=textElement('p',tr('Do you agree to prepare the preview via GitHub Actions? If your repository cannot run the approved preview workflow, a temporary copy of the required build files may be sent to Gateway’s private build repository. Your original files remain in Gateway.','هل توافق على تجهيز المعاينة عبر GitHub Actions؟ إذا تعذر تشغيل قالب المعاينة المعتمد في مستودعك، فقد تُرسل نسخة مؤقتة من ملفات البناء اللازمة إلى مستودع البناء الخاص بالمنصة. ستبقى ملفاتك الأصلية محفوظة في Gateway.'));
      const actions=textElement('div','','preview-consent-actions');
      const proceed=textElement('button',tr('Continue preview','متابعة المعاينة'),'button preview-consent-continue');
      const cancel=textElement('button',tr('Cancel','إلغاء'),'button ghost preview-consent-cancel');
      proceed.type=cancel.type='button';
      const finish=approved=>{if(pendingPreviewConsent!==finish)return;pendingPreviewConsent=null;card.remove();previewStatus.hidden=false;resolve(approved);};
      pendingPreviewConsent=finish;
      proceed.onclick=()=>finish(true);cancel.onclick=()=>finish(false);
      card.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();finish(false);}});
      actions.append(proceed,cancel);card.append(heading,note,question,actions);
      previewStatus.hidden=true;previewCanvas.prepend(card);proceed.focus({preventScroll:true});
    });
  }
  let previewBuildCard=null;
  function showPreviewBuilding(external=false){
    previewBuildCard?.remove();
    const card=textElement('section','','preview-build-progress');card.setAttribute('role','status');card.setAttribute('aria-live','polite');
    const heading=textElement('div','','preview-build-heading'),spinner=textElement('span','','preview-build-spinner');spinner.setAttribute('aria-hidden','true');
    heading.append(spinner,textElement('strong',tr('Building your project…','جارٍ بناء مشروعك…')));
    const description=textElement('p',external?tr('GitHub Actions is preparing your preview. This may take a few minutes depending on the project and its dependencies.','يجري تجهيز معاينتك عبر GitHub Actions. قد تستغرق العملية بضع دقائق حسب حجم المشروع والمكتبات المطلوبة.'):tr('The preview service is preparing your project. This may take a short while.','تعمل خدمة المعاينة على تجهيز مشروعك. قد تستغرق العملية بعض الوقت.'));
    const progress=textElement('div','','preview-build-track');progress.setAttribute('aria-hidden','true');progress.append(textElement('span'));
    card.append(heading,description,progress,textElement('small',tr('Work is in progress. The preview will appear automatically when the build is complete.','العمل جارٍ الآن، وستظهر المعاينة تلقائيًا عند اكتمال البناء.')));
    previewStatus.hidden=true;previewCanvas.prepend(card);previewBuildCard=card;
  }
  function hidePreviewBuilding(){previewBuildCard?.remove();previewBuildCard=null;previewStatus.hidden=false;}
  function clearPreview(){previewCompatibilityResult.replaceChildren();hidePreviewBuilding();if(pendingPreviewConsent)pendingPreviewConsent(false);previewStatus.hidden=false;previewRevision++;previewResourceMode=null;capacityNotice.hidden=true;capacityNotice.replaceChildren();frame.hidden=true;frame.removeAttribute('srcdoc');frame.removeAttribute('src');setPreviewState('idle');}
  async function previewBrowserURL(id){
    const access=await api('/api/workspaces/'+id+'/preview/access',{method:'POST'});
    const url=new URL(access.url),gateway=new URL(location.href);
    if(url.protocol!=='https:'||url.hostname===gateway.hostname||url.username||url.password||!url.pathname.startsWith('/preview/'))throw new Error(tr('A separate secure Preview origin is required.','يلزم عنوان HTTPS مستقل للمعاينة.'));
    return url.href;
  }
  async function startPreview({fresh=false,attachOnly=false}={}){
    updatePreviewIdentity();
    if(!activeWorkspace?.id||!activeProject?.id){setPreviewState('blocked');return;}
    clearPreview();setPreviewState('loading');const revision=previewRevision,id=activeWorkspace.id;
    const stopControl=previewActions.querySelector('#stopWorkspacePreview');
    if(stopControl)stopControl.disabled=true;
    previewStatus.textContent=tr('Detecting project…','جارٍ اكتشاف نوع المشروع…');
    try{
      const compatibility=await api('/api/workspaces/'+id+'/preview/compatibility');
      if(activeWorkspace?.id!==id||previewRevision!==revision)return;
      previewCompatibilityResult.replaceChildren();
      const findings=compatibility.findings||[];
      previewCompatibilityResult.textContent=findings.length?tr('Possible external runtime dependencies detected. These connections are blocked; use local assets or mock services.','تم رصد اعتمادات خارجية محتملة أثناء التشغيل. هذه الاتصالات محظورة؛ استخدم ملفات محلية أو خدمات تجريبية.')+' '+findings.map(item=>item.path).join(', '):tr('No external references detected in checked entry files. This is not a complete security scan.','لم تُرصد روابط تشغيل خارجية في ملفات الدخول المفحوصة. هذا ليس فحصاً أمنياً شاملاً.');
      const state=await api('/api/workspaces/'+id+'/preview/status');
      if(activeWorkspace?.id!==id||previewRevision!==revision)return;
      previewPath.hidden=state.mode!=='static';
      if(fresh&&state.state==='running'){
        previewStatus.textContent=tr('Preparing a fresh preview of the current files…','جارٍ تجهيز معاينة جديدة للملفات الحالية…');
        await api('/api/workspaces/'+id+'/preview/stop',{method:'POST'});
        if(activeWorkspace?.id!==id||previewRevision!==revision)return;
      }
      if(state.mode!=='static'){
        let launched;
        if(attachOnly){
          if(!['running','building'].includes(state.state)){
            setPreviewState('blocked');
            previewStatus.textContent=tr('The agent preview is no longer running.','معاينة الوكيل لم تعد قيد التشغيل.');
            return;
          }
          launched={...state,url:state.state==='running'?'/api/workspaces/'+id+'/preview/live/':null};
        }else{
          const endpoint='/api/workspaces/'+id+'/preview/start';
          const query=new URLSearchParams();
          if(fresh)query.set('fresh','true');
          const launch=()=>api(endpoint+(query.size?'?'+query.toString():''),{method:'POST'});
          try{launched=await launch();}
          catch(error){
            if(error.detail?.code!=='external_preview_consent_required')throw error;
            const approved=await requestExternalPreviewConsent();
            if(activeWorkspace?.id!==id||previewRevision!==revision)return;
            if(!approved){
              setPreviewState('blocked');
              previewStatus.textContent=tr('Preview cancelled.','أُلغيت المعاينة.');
              return;
            }
            query.set('external_approved','true');
            showPreviewBuilding(true);
            launched=await launch();
          }
        }
        if(activeWorkspace?.id!==id||previewRevision!==revision){
          if(!attachOnly&&launched.state==='building')try{await api('/api/workspaces/'+id+'/preview/stop',{method:'POST'});}catch(_){}
          return;
        }
        if(launched.state==='building'){
          if(stopControl)stopControl.disabled=false;
          previewStatus.textContent=tr('Preparing your project preview…','جارٍ تجهيز معاينة مشروعك…');
          const externalBuild=launched.mode==='external_static';
          showPreviewBuilding(externalBuild);
          const deadline=Date.now()+(externalBuild?600000:180000);
          while(Date.now()<deadline){
            await new Promise(resolve=>setTimeout(resolve,externalBuild?5000:1200));
            if(activeWorkspace?.id!==id||previewRevision!==revision)return;
            const built=await api('/api/workspaces/'+id+'/preview/status');
            if(activeWorkspace?.id!==id||previewRevision!==revision)return;
            if(built.state==='building')continue;
            if(built.state!=='running')throw new Error(tr('Preview build failed. Check the dependency lockfile and build script.','تعذر بناء المعاينة. تحقق من ملف قفل الاعتماديات وأمر البناء في المشروع.'));
            launched={...built,url:'/api/workspaces/'+id+'/preview/live/',mode:built.mode||'built_static',execution_enabled:built.execution_enabled===true||built.mode==='sandbox'||built.mode==='dynamic'};break;
          }
          if(!launched.url){
            if(!attachOnly)try{await api('/api/workspaces/'+id+'/preview/stop',{method:'POST'});}catch(_){}
            throw new Error(tr('Preview build exceeded its time limit.','تجاوز بناء المعاينة المهلة المحددة.'));
          }
        }
        if(activeWorkspace?.id!==id||previewRevision!==revision)return;
        if(launched.url){
          const browserURL=state.browser_access_required?await previewBrowserURL(id):launched.url;
          if(activeWorkspace?.id!==id||previewRevision!==revision)return;
          hidePreviewBuilding();
          previewResourceMode=launched.mode||null;
          frame.src=browserURL;frame.hidden=false;setPreviewState('ready');
          if(previewResourceMode==='sandbox'){
            previewStatus.textContent=tr('Sandbox ready · Test database and local API available. Supported external fetch requests are simulated; other integrations are blocked.','المعاينة التجريبية جاهزة · قاعدة بيانات وAPI محليان. تُحاكى بعض الطلبات الخارجية المدعومة، وتظل بقية الاتصالات محظورة.');
            return;
          }
          if(state.launch?.source_subdir==='frontend'){
            previewStatus.textContent=tr('Frontend build complete. Backend, database and external integrations are not connected in this preview; some pages may remain blank or unavailable.','اكتمل بناء الواجهة الأمامية. خادم API وقاعدة البيانات والتكاملات الخارجية غير متصلة في هذه المعاينة؛ قد لا تظهر بعض الصفحات أو الوظائف.');
            return;
          }
          previewStatus.textContent=['external_static','prebuilt_static','built_static'].includes(previewResourceMode)?tr('Frontend preview is ready. Refresh to include source changes.','معاينة الواجهة جاهزة. حدّث المعاينة لإظهار تغييرات المصدر.'):state.browser_access_required?tr('Running application preview · Read link lasts up to 5 minutes; Refresh renews access.','معاينة التطبيق تعمل · رابط القراءة صالح حتى 5 دقائق؛ زر التحديث يجدّد الوصول.'):tr('Running application preview','معاينة التطبيق تعمل');
          return;
        }
        throw new Error(tr('Container started, but no preview URL was returned.','بدأت الحاوية دون رابط معاينة صالح.'));
      }
      previewStatus.textContent=tr('Loading HTML entry…','جارٍ تحميل صفحة HTML…');
      const result=await api('/api/workspaces/'+id+'/preview?path='+encodeURIComponent(previewPath.value));
      if(activeWorkspace?.id!==id||previewRevision!==revision)return;
      frame.srcdoc=result.html;frame.hidden=false;setPreviewState('ready');
      previewStatus.textContent=tr('HTML preview · ','معاينة HTML · ')+result.path;
    }catch(error){
      if(activeWorkspace?.id!==id||previewRevision!==revision)return;
      clearPreview();setPreviewState('error');
      const code=error.detail?.code;
      if(code==='preview_dependency_limit')showPreviewCapacity(error.detail,previewRevision);
      else if(code==='github_preview_profile_unsupported')previewStatus.textContent=tr('GitHub Actions does not support previews for this project type yet.','معاينة هذا النوع من المشاريع غير مدعومة حاليًا عبر GitHub Actions.');
      else if(code==='github_preview_unavailable')previewStatus.textContent=tr('GitHub Actions preview is currently unavailable.','خدمة المعاينة عبر GitHub Actions غير متاحة حاليًا.');
      else if(code==='github_preview_build_failed'){
        const runId=error.detail?.run_id;
        previewStatus.textContent=tr('The build failed in GitHub Actions.','فشل البناء في GitHub Actions.')+
          (runId?' '+tr('Run ID: ','رقم التشغيل: ')+runId:'');
      }
      else previewStatus.textContent=error.message;
    }
  }
  function showPreviewCapacity(limit, revision){
    const count=limit.metric==='packages';
    const detail=count
      ?tr(`Your plan allows ${limit.limit} packages per preview. This project needs ${limit.required}.`,
          `تسمح خطتك بـ ${limit.limit} حزمة لكل معاينة. يحتاج هذا المشروع إلى ${limit.required} حزمة.`)
      :tr(`The project's packages exceed the ${limit.limit} MiB build allowance for your plan.`,
          `تتجاوز حزم المشروع حد البناء في خطتك البالغ ${limit.limit} MiB.`);
    previewStatus.textContent=detail;
    capacityNotice.hidden=false;
    const projectName=activeProject?.name||'';
    const guidance=text('p',
      'Remove unused and duplicate dependencies. Prefer built-in features and lightweight libraries. For simple sites, HTML, CSS and JavaScript often need few or no packages.',
      'راجع الحزم واحذف ما لا يستخدمه المشروع أو ما يكرر وظيفة موجودة. فضّل الميزات المدمجة والمكتبات الخفيفة. للمواقع البسيطة، غالبًا تكفي HTML وCSS وJavaScript مع حزم قليلة أو دون حزم.');
    const quote=text('p',
      'Request a quote from administration for extra packages or storage. The price depends on the requested capacity.',
      'يمكنك طلب زيادة حد الحزم أو المساحة من الإدارة. تحدد الإدارة سعر الإضافة بحسب السعة المطلوبة.');
    const price=textElement('p');
    const request=btn('', 'Request extra capacity and pricing','اطلب زيادة السعة والسعر',()=>{
      const draft=tr(
        `Preview capacity request for ${projectName}. ${detail} Please quote the extra packages or storage needed for this project.`,
        `أطلب زيادة سعة المعاينة لمشروع ${projectName}. ${detail} يرجى تزويدي بسعر زيادة الحزم أو المساحة المطلوبة.`);
      void window.openPreviewCapacityRequest?.(draft);
    },'button ghost small');
    capacityNotice.replaceChildren(guidance,quote,price,request);
    void api('/api/plans').then(plans=>{
      if(previewRevision!==revision||!price.isConnected||!Array.isArray(plans))return;
      const eligible=plans.filter(plan=>{
        const allowance=plan.preview_dependency_limits?.[limit.metric];
        return Number.isFinite(allowance)&&(count?allowance>=limit.required:allowance>limit.limit);
      }).sort((a,b)=>a.storage_mb-b.storage_mb);
      const plan=eligible[0];
      if(!plan)return;
      const amount=new Intl.NumberFormat(lang==='ar'?'ar':'en',{style:'currency',currency:plan.currency}).format(plan.price_cents/100);
      price.textContent=tr(
        `Plan option: ${plan.name} · ${amount} for ${plan.duration_days} days.`,
        `خيار الاشتراك ${plan.name} بسعر ${amount} لكل ${plan.duration_days} يومًا.`);
    }).catch(()=>{});
  }
  async function refreshPreview(){
    if(['external_static','prebuilt_static','built_static'].includes(previewResourceMode)){await startPreview({fresh:true});return;}
    if(!frame.hidden && frame.getAttribute('src')){
      const current=new URL(frame.getAttribute('src'),location.href);
      if(current.hostname===new URL(location.href).hostname){
        current.searchParams.set('_preview_refresh',String(Date.now()));frame.src=current.href;
        previewStatus.textContent=tr('Refreshing running preview…','جارٍ تحديث المعاينة الحالية…');return;
      }
      const id=activeWorkspace?.id,revision=previewRevision;
      previewStatus.textContent=tr('Refreshing running preview…','جارٍ تحديث المعاينة الحالية…');
      try{
        const url=await previewBrowserURL(id);
        if(activeWorkspace?.id!==id||previewRevision!==revision)return;
        frame.src=url;
        previewStatus.textContent=tr('Running application preview · Read link lasts up to 5 minutes; Refresh renews access.','معاينة التطبيق تعمل · رابط القراءة صالح حتى 5 دقائق؛ زر التحديث يجدّد الوصول.');
      }catch(error){if(activeWorkspace?.id===id&&previewRevision===revision)previewStatus.textContent=error.message;}
      return;
    }
    await startPreview();
  }
  async function stopPreview(){
    const localHTML=frame.hasAttribute('srcdoc')&&!frame.hasAttribute('src');
    clearPreview();const revision=previewRevision,id=activeWorkspace?.id;
    previewStatus.textContent=tr('Stopping preview…','جارٍ إيقاف المعاينة…');
    if(!id||localHTML){previewStatus.textContent=tr('Preview stopped.','تم إيقاف المعاينة.');return;}
    try{const result=await api('/api/workspaces/'+id+'/preview/stop',{method:'POST'});if(result.state!=='stopped')throw new Error(tr('Preview shutdown was not confirmed.','لم يتأكد إيقاف المعاينة.'));if(activeWorkspace?.id===id&&previewRevision===revision)previewStatus.textContent=tr('Preview stopped.','تم إيقاف المعاينة.');}
    catch(error){if(activeWorkspace?.id===id&&previewRevision===revision)previewStatus.textContent=error.message;}
  }
  const previewActions=textElement('div','','preview-actions');
  const fullPreview=btn('expandWorkspacePreview','Full screen','تكبير للشاشة',async()=>{if(frame.hidden){toast(tr('Start the preview first.','ابدأ المعاينة أولًا.'));return;}await frame.requestFullscreen();});
  const newTabPreview=btn('openWorkspacePreviewTab','Open in new tab','فتح في تبويب جديد',async()=>{
    if(frame.hidden){toast(tr('Start the preview first.','ابدأ المعاينة أولًا.'));return;}
    const id=activeWorkspace?.id,revision=previewRevision;
    const path=frame.getAttribute('src'),html=frame.srcdoc;
    // Open synchronously during the click, before requesting a new short-lived
    // grant. A trusted blank wrapper avoids blob-origin framing failures.
    const tab=window.open('about:blank','_blank');
    if(!tab){toast(tr('Allow pop-ups to open the preview.','اسمح بالنوافذ المنبثقة لفتح المعاينة.'));return;}
    try{
      tab.opener=null;
      const doc=tab.document;
      doc.title=tr('Project preview','معاينة المشروع');
      const referrer=doc.createElement('meta');referrer.name='referrer';referrer.content='no-referrer';doc.head.append(referrer);
      doc.body.style.cssText='margin:0;height:100vh';
      doc.body.textContent=tr('Opening preview…','جارٍ فتح المعاينة…');
      const isolated=doc.createElement('iframe');
      isolated.title=doc.title;
      isolated.setAttribute('sandbox','allow-scripts allow-forms');
      isolated.referrerPolicy='no-referrer';
      isolated.style.cssText='display:block;width:100%;height:100%;border:0';
      if(path){
        const current=new URL(path,location.href),gateway=new URL(location.href);
        if(current.origin===gateway.origin){
          if(!id||!current.pathname.startsWith('/api/workspaces/'+id+'/preview/live/'))throw new Error(tr('Invalid preview link.','رابط المعاينة غير صالح.'));
          isolated.src=current.href;
        }else{
          isolated.src=await previewBrowserURL(id);
        }
      }else{
        isolated.srcdoc=html;
      }
      if(tab.closed)return;
      if(activeWorkspace?.id!==id||previewRevision!==revision){tab.close();return;}
      doc.body.replaceChildren(isolated);
    }catch(error){
      if(!tab.closed)try{tab.document.body.textContent=tr('Could not open preview. Refresh it in the workspace and try again.','تعذر فتح المعاينة. حدّثها داخل مساحة العمل ثم حاول مجدداً.');}catch(_){}
      toast(error.message);
    }
  });
  previewActions.append(btn('startWorkspacePreview','Start preview','ابدأ المعاينة',startPreview),btn('refreshWorkspacePreview','Refresh preview','حدّث المعاينة',refreshPreview),btn('stopWorkspacePreview','Stop preview','إيقاف المعاينة',stopPreview),fullPreview,newTabPreview);
  let chatPreviewPending=false;
  window.renderWorkspaceMessageActions=(host,actions,context)=>{
    if(!Array.isArray(actions))return;
    const valid=action=>action?.kind==='preview'&&context.owner===currentUser?.id&&context.sessionId===activeSession?.id&&
      action.session_id===context.sessionId&&action.workspace_id===activeWorkspace?.id&&action.project_id===activeProject?.id&&action.message_id===context.messageId;
    const action=actions.find(valid);if(!action)return;
    const card=textElement('section','','message-preview-action'),status=textElement('small');status.setAttribute('aria-live','polite');
    const button=btn('', 'View changes', 'عرض التغييرات',async()=>{
      if(!valid(action)||chatPreviewPending||window.workspaceSubmissionBlocked?.())return;
      chatPreviewPending=true;button.disabled=true;
      try{
        await setPanel('preview');if(!valid(action))return;
        if(shell.classList.contains('sessions-collapsed')||(drawer()&&!pane.classList.contains('open')))togglePane();
        status.textContent=tr('Opening isolated project preview…','جارٍ فتح المعاينة المعزولة للمشروع…');
        await startPreview({fresh:true});if(valid(action))status.textContent=previewStatus.textContent;
      }catch(error){if(valid(action))status.textContent=error.message;}
      finally{chatPreviewPending=false;button.disabled=!valid(action)||Boolean(window.workspaceSubmissionBlocked?.());}
    },'button ghost small');
    button.disabled=Boolean(window.workspaceSubmissionBlocked?.());card.append(button,status);host.append(card);
  };
  window.openAgentProjectPreview=async(workspaceId,sessionId,needsConsent=false)=>{
    const current=()=>document.contains(previewPanel)&&activeWorkspace?.id===workspaceId&&activeSession?.id===sessionId;
    if(!current())return;
    await setPanel('preview');
    if(!current())return;
    if(shell.classList.contains('sessions-collapsed')||(drawer()&&!pane.classList.contains('open')))togglePane();
    await startPreview({attachOnly:!needsConsent});
  };
  const previewIcons=['<path d="m9 5 10 7-10 7Z"/>','<path d="M4 7h16v13H4zM4 7l3-4h10l3 4M9 13l2 2 4-4"/>','<path d="M20 7v5h-5M20 12a8 8 0 1 0-2 6"/>','<rect x="6" y="6" width="12" height="12" rx="1"/>','<path d="M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5"/>','<path d="M14 3h7v7M21 3 10 14M10 3H3v18h18v-7"/>'];
  [...previewActions.children].forEach((button,index)=>{const label=button.textContent;button.title=label;button.setAttribute('aria-label',label);button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+previewIcons[index]+'</svg>';});
  const previewToolbar=textElement('div','','preview-toolbar');previewToolbar.style.cssText='min-width:0;max-width:100%;box-sizing:border-box;flex-wrap:wrap;overflow:visible';previewToolbar.append(previewPath,previewActions);
  const previewCanvas=textElement('div','','preview-canvas');previewCanvas.append(previewStatus,capacityNotice,frame);
  previewPanel.style.minWidth='0';previewPanel.style.overflowX='hidden';
  const previewPolicy=textElement('details','','preview-compatibility-policy');
  previewPolicy.style.cssText='padding:10px;border:1px solid var(--line);border-radius:8px;margin-block:8px;font-size:12px;line-height:1.6';
  previewPolicy.append(textElement('summary',tr('Preview policy · Local runtime only','سياسة المعاينة · تشغيل محلي معزول')),textElement('p',tr('External APIs, databases, CDN scripts, fonts and assets are blocked during preview. Use local supported packages or mock services. Production integrations may remain in your project but will not be connected here.','تُحظر اتصالات المعاينة بخدمات API وقواعد البيانات والمكتبات والخطوط والملفات الخارجية. استخدم المكتبات المحلية المدعومة أو الخدمات التجريبية. يمكن إبقاء تكاملات الإنتاج في مشروعك لكنها لن تتصل هنا.')));
  const previewCompatibilityResult=textElement('p','');previewCompatibilityResult.setAttribute('role','status');previewPolicy.append(previewCompatibilityResult);
  const requestRuntimeLibrary=btn('requestRuntimeLibrary','Request Node runtime packages','طلب مكتبات تشغيل Node',async()=>{
    const workspace=activeWorkspace?.id, owner=currentUser?.id;
    if(!workspace||!owner||currentUser.role==='guest')return;
    const form=await window.requestForm(tr('Request runtime packages','طلب مكتبات تشغيل'),[
      {name:'reason',label:tr('Why are the locked packages needed at runtime?','لماذا تحتاج الحزم المحددة أثناء التشغيل؟'),
        required:true,maxLength:1000},
    ],tr('Send request','إرسال الطلب'));
    if(!form||currentUser?.id!==owner||activeWorkspace?.id!==workspace)return;
    const reason=form.reason.trim();
    if(!reason)return;
    requestRuntimeLibrary.disabled=true;
    try{
      const result=await api('/api/workspaces/'+encodeURIComponent(workspace)+'/preview/package-approval',{
        method:'POST',body:JSON.stringify({reason}),
      });
      if(currentUser?.id!==owner||activeWorkspace?.id!==workspace)return;
      const translations={
        pending:['Runtime package request is pending review.','طلب مكتبات التشغيل بانتظار المراجعة.'],
        rejected:['The administrator declined this revision’s request.','رفض المدير طلب هذا الإصدار.'],
        approved:['The runtime package request was approved.','تم اعتماد طلب مكتبات التشغيل.'],
        available:['The central library has the required runtime packages.','حزم التشغيل المطلوبة متوفرة في المكتبة المركزية.'],
      };
      previewCompatibilityResult.textContent=tr(...(translations[result.state]||['Library request status is unavailable.','حالة طلب المكتبة غير متاحة.']));
    }catch(error){
      if(currentUser?.id===owner&&activeWorkspace?.id===workspace)previewCompatibilityResult.textContent=error.message;
    }finally{requestRuntimeLibrary.disabled=false;}
  });
  requestRuntimeLibrary.hidden=true;
  previewPolicy.append(requestRuntimeLibrary);
  previewPanel.append(text('h3','Project Preview','معاينة المشروع'),previewToolbar,previewCanvas,previewIdentity,previewPolicy);
  setPreviewState('idle');
  const projectRoot=document.createElement('details');projectRoot.className='sidebar-project-root';projectRoot.open=true;
  const projectSummary=document.createElement('summary'),projectName=textElement('strong'),projectKind=textElement('small'),projectBranch=textElement('span','','sidebar-project-branch');
  const projectIcon=textElement('span','','sidebar-project-icon');projectIcon.innerHTML=FILE_ICONS.directory;const projectIdentity=textElement('span','','sidebar-project-identity');projectIdentity.append(projectName,projectKind);projectSummary.append(projectIcon,projectIdentity);projectRoot.append(projectSummary,projectBranch);
  const changesSection=document.createElement('section');changesSection.className='workspace-side-section workspace-change-group';changesSection.append(changesPanel);
  projectRoot.append(filesSection,changesSection);
  let exportSource,deleteActiveProject;
  const sourceDownloads=new Set();
  async function downloadProjectSource(workspace,project){
    const owner=currentUser?.id,id=workspace?.id;
    if(!owner||!id||sourceDownloads.has(id))return;
    sourceDownloads.add(id);
    try{
      toast(tr('Preparing project ZIP…','جارٍ تجهيز ملف المشروع ZIP…'));
      const response=await fetch('/api/workspaces/'+encodeURIComponent(id)+'/export',{credentials:'same-origin'});
      if(currentUser?.id!==owner)return;
      if(!response.ok){let detail='';try{detail=(await response.json()).detail;}catch(error){}throw new Error(typeof detail==='string'&&detail?detail:tr('Project download failed.','تعذر تنزيل المشروع.'));}
      if(!response.headers.get('Content-Type')?.includes('application/zip'))throw new Error(tr('The server did not return a project ZIP. Sign in and retry.','لم يُرجع الخادم ملف ZIP للمشروع. سجل الدخول وأعد المحاولة.'));
      const blob=await response.blob();if(currentUser?.id!==owner)return;
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download=String(project?.name||project?.repository||'project').replace(/[\\/\x00-\x1f\x7f]/g,'-').slice(0,100)+'.zip';
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    }finally{sourceDownloads.delete(id);}
  }
  function projectKindControls(){const github=activeProject?.source_type==='github';changesSection.hidden=!github;if(exportSource){exportSource.hidden=!activeWorkspace;exportSource.disabled=!activeWorkspace;}if(deleteActiveProject){deleteActiveProject.hidden=isRepositoryProject(activeProject)||!activeProject;}const detach=document.getElementById('detach-active-repository');if(detach)detach.hidden=!isRepositoryProject(activeProject);sourceControl.hidden=!github;if(!github)closeSourcePopover();gitActions.hidden=!github;gitActions.querySelector('#commitButton').hidden=!github;gitActions.querySelector('#pushButton').hidden=!github;}

  function updateProjectIdentity(){updatePreviewIdentity();projectKindControls();projectName.textContent=activeProject?.repository||activeProject?.name||tr('Project','المشروع');projectKind.textContent=activeProject?.source_type==='github'?tr('GitHub working copy','نسخة عمل GitHub'):tr('Local project','مشروع محلي');projectBranch.textContent=tr('Branch: ','الفرع: ')+(activeProject?.branch||'—');projectBranch.hidden=!activeProject?.branch;}
  const projectGroups=textElement('div','','workspace-project-groups'),projectBuckets=new Map();
  for(const [kind,en,ar] of [['local','Workspace','مساحة العمل'],['github','GitHub projects','مشاريع GitHub']]){
    const group=document.createElement('details');group.className='project-source-group';group.open=true;group.dataset.source=kind;
    const list=textElement('div','','project-source-list'),summary=document.createElement('summary'),heading=textElement('span','','project-source-heading'),meta=textElement('span','','project-source-meta');
    const usageNotice=textElement('div',tr('Loading shared storage…','جارٍ تحميل المساحة الموحدة…'),'muted-small shared-storage-notice');
    usageNotice.style.cssText='padding:4px 12px 8px;line-height:1.7;white-space:normal;overflow-wrap:anywhere';
    heading.append(text('span',en,ar),meta);summary.append(heading);group.append(summary,usageNotice,list);projectGroups.append(group);projectBuckets.set(kind,{group,list,meta,summary,usageNotice});
  }
  const linkGithub=btn('linkWorkspaceGithubProject','Open a GitHub project','فتح مشروع GitHub',()=>window.openGithubProject(),'icon-btn');
  linkGithub.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';linkGithub.title=tr('Open a GitHub project','فتح مشروع GitHub');linkGithub.setAttribute('aria-label',linkGithub.title);
  linkGithub.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();});projectBuckets.get('github').summary.append(linkGithub);
  async function importZipProject(name,file){
    const dialog=document.createElement('dialog');
    dialog.className='workspace-project-chooser project-upload-dialog';
    const title=textElement('h2',tr('Project upload','رفع المشروع'));
    title.id='project-upload-title';
    dialog.setAttribute('aria-labelledby',title.id);
    const label=textElement('p',name+' · '+file.name,'project-upload-name');
    const stage=textElement('strong',tr('Uploading file…','جارٍ رفع الملف…'));
    stage.setAttribute('role','status');
    const bar=document.createElement('progress');
    bar.max=100;bar.value=0;
    bar.setAttribute('aria-label',tr('Upload progress','تقدّم الرفع'));
    const metrics=textElement('p','','project-upload-metrics');
    const controller=new AbortController();
    let finished=false;
    const close=textElement('button',tr('Cancel upload','إلغاء الرفع'),'button');
    close.type='button';
    close.onclick=()=>{
      if(finished)dialog.close();
      else if(!close.disabled)controller.abort();
    };
    dialog.addEventListener('cancel',event=>{
      if(finished)return;
      event.preventDefault();
      close.click();
    });
    dialog.append(title,label,stage,bar,metrics,close);
    document.body.append(dialog);
    dialog.showModal();
    const started=performance.now();
    let loaded=0,total=0,checking=false;
    const duration=value=>Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0');
    function updateMetrics(){
      const elapsed=(performance.now()-started)/1000;
      const percent=total?Math.min(100,Math.floor(loaded*100/total)):0;
      const remaining=loaded&&total>loaded&&elapsed>1?duration(elapsed*(total-loaded)/loaded):null;
      metrics.textContent=tr('Elapsed: ','الوقت المنقضي: ')+duration(elapsed)+
        (checking?'':' · '+percent+'%'+(remaining?' · '+tr('Estimated remaining: ','المتبقي تقريبًا: ')+remaining:''));
    }
    updateMetrics();
    const clock=setInterval(updateMetrics,1000);
    try{
      const maxZipBytes=40*1024*1024-16*1024;
      if(!file.size||file.size>maxZipBytes)throw new Error(tr(
        'Choose a non-empty ZIP smaller than 40 MiB.','اختر ملف ZIP غير فارغ وحجمه أقل من 40 MiB.'));
      const form=new FormData();
      form.append('project_name',name);
      form.append('file',file);
      const created=await api('/api/projects/import',{method:'POST',body:form,signal:controller.signal,
        onUploadProgress(bytes,maximum){
          if(bytes===null){
            checking=true;
            close.disabled=true;
            stage.textContent=tr('File sent. The server is checking quota and extracting. Cancellation is no longer available.',
              'اكتمل إرسال الملف. يجري الخادم فحص الحصة وفك الضغط، ولا يمكن الإلغاء في هذه المرحلة.');
            bar.removeAttribute('value');
          }else{
            loaded=bytes;total=maximum;
            if(total)bar.value=100*loaded/total;
            else bar.removeAttribute('value');
          }
          updateMetrics();
        }
      });
      dialog.dataset.result='success';
      stage.textContent=tr('Project imported successfully','تم استيراد المشروع بنجاح');
      bar.value=100;
      return created;
    }catch(error){
      dialog.dataset.result=controller.signal.aborted?'cancelled':'error';
      stage.textContent=controller.signal.aborted
        ?tr('Upload cancelled','تم إلغاء الرفع')
        :(error.status===413
        ?tr('Storage or upload limit exceeded. ','تجاوز الملف حد الرفع أو المساحة المتاحة. ')
        :tr('Project import failed. ','تعذّر استيراد المشروع. '))+error.message;
      bar.hidden=true;
      return null;
    }finally{
      clearInterval(clock);
      checking=true;updateMetrics();
      finished=true;
      close.textContent=tr('Close','إغلاق');
      close.disabled=false;
      close.focus();
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    }
  }
  async function createLocalWorkspace(payload,owner){
    const create=()=>api('/api/projects',{method:'POST',body:JSON.stringify(payload)});
    const pending=error=>error.status===503&&
      error.detail==='Project storage is being provisioned or updated. Please retry shortly.';
    try{return await create();}
    catch(error){if(currentUser?.id!==owner||currentUser?.role!=='guest'||!pending(error))throw error;}

    const dialog=document.createElement('dialog');
    dialog.className='workspace-project-chooser project-upload-dialog';
    const title=textElement('h2',tr('Preparing project storage','جارٍ تهيئة مساحة المشروع'));
    title.id='guest-project-storage-title';
    dialog.setAttribute('aria-labelledby',title.id);
    const status=textElement('p',tr('Your project will open when storage is ready.',
      'سنفتح مشروعك تلقائيًا بمجرد أن تصبح المساحة جاهزة.'));
    status.setAttribute('role','status');
    const cancel=textElement('button',tr('Cancel','إلغاء'),'button');
    cancel.type='button';
    cancel.onclick=()=>dialog.close();
    dialog.addEventListener('cancel',event=>{if(cancel.disabled)event.preventDefault();});
    dialog.append(title,status,cancel);
    document.body.append(dialog);
    dialog.showModal();

    try{
      const deadline=Date.now()+75000;
      while(dialog.open&&currentUser?.id===owner&&Date.now()<deadline){
        await new Promise(resolve=>setTimeout(resolve,5000));
        if(!dialog.open||currentUser?.id!==owner)return null;
        cancel.disabled=true;
        try{return await create();}
        catch(error){if(!pending(error))throw error;}
        finally{cancel.disabled=false;}
      }
      if(!dialog.open||currentUser?.id!==owner)return null;
      throw new Error(tr('Project storage is still being prepared. Try creating the project again shortly.',
        'لم تكتمل تهيئة المساحة بعد. حاول إنشاء المشروع مرة أخرى بعد قليل.'));
    }finally{
      dialog.close();
      dialog.remove();
    }
  }
  chooseWorkspaceProject=async(preferredSource='blank')=>{
    if(linkLocal.disabled)return;
    const owner=currentUser?.id;
    const choice=preferredSource==='demo'?{source:'demo'}:await window.requestForm(tr('New project','مشروع جديد'),[{
      name:'source',value:preferredSource,label:tr('Project source','مصدر المشروع'),options:[
        {value:'blank',label:tr('Blank project','مشروع فارغ')},
        ...(currentUser?.role==='guest'?[]:[
          {value:'github',label:tr('GitHub project','مشروع GitHub')},
          {value:'zip',label:tr('Upload a ZIP project','رفع مشروع ZIP')}
        ]),
        {value:'demo',label:tr('Explore the Aden Café demo','جرّب نموذج مقهى عدن')}
      ]
    }],tr('Continue','متابعة'));
    if(!choice||currentUser?.id!==owner)return;
    if(choice.source==='github')return window.openGithubProject();
    const fields=[{name:'name',label:tr('Project name','اسم المشروع'),value:choice.source==='demo'?tr('Aden Café','مقهى عدن'):pendingIdea.slice(0,120),required:true,maxLength:120}];
    if(choice.source==='zip')fields.push({
      name:'file',label:tr('Project ZIP archive','ملف المشروع ZIP'),type:'file',
      accept:'.zip,application/zip',required:true
    });
    const result=await window.requestForm(tr('New project','مشروع جديد'),fields,
      choice.source==='zip'?tr('Upload project','رفع المشروع'):tr('Create project','إنشاء مشروع'));
    if(!result||currentUser?.id!==owner)return;
    const name=String(result.name||'').trim();if(!name)return;
    linkLocal.disabled=true;
    try{
      const created=choice.source==='zip'
        ?await importZipProject(name,result.file)
        :await createLocalWorkspace(choice.source==='demo'
          ?{source_type:'template',template:'aden-cafe-demo',project_name:name}
          :{source_type:'blank',project_name:name},owner);
      if(created&&currentUser?.id===owner){
        if(window.nativeSession?.active())await window.nativeDirectTest.ensureSession({force:true});
        if(currentUser?.id===owner){
          if(choice.source==='demo')pendingIdea=tr(
            'Add an opening hours section and check the café page on mobile.',
            'أضف قسمًا لساعات العمل وراجع عرض صفحة المقهى على الجوال.'
          );
          await openWorkspace(created.project,created.workspace);
        }
      }
    }catch(error){toast(error.message);}
    finally{linkLocal.disabled=false;}
  };
  const linkLocal=btn('linkWorkspaceLocalProject','New project','مشروع جديد',()=>window.chooseNewProject(),'icon-btn');
  linkLocal.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';linkLocal.title=tr('New project','مشروع جديد');linkLocal.setAttribute('aria-label',linkLocal.title);
  linkLocal.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();});projectBuckets.get('local').summary.append(linkLocal);
  function projectFileFolder(project,workspace){
    const folder=document.createElement('details');folder.className='sidebar-project-root';
    const summary=document.createElement('summary'),icon=textElement('span','','sidebar-project-icon');icon.innerHTML=FILE_ICONS.directory;
    const identity=textElement('span','','sidebar-project-identity');identity.append(textElement('strong',project.repository||project.name),textElement('small',project.source_type==='github'?tr('GitHub working copy','نسخة عمل GitHub'):tr('Local project','مشروع محلي')));summary.append(icon,identity);
    const body=textElement('div','','section-body'),tree=textElement('div','','files-tree'),status=textElement('p','','muted-small');
    const open=btn('project-folder-'+project.id,'Open workspace','فتح مساحة العمل',()=>openWorkspace(project,workspace));open.className='project-folder-link';
    const download=btn('download-project-'+project.id,'Download ZIP','تنزيل ZIP',()=>downloadProjectSource(workspace,project));
    body.append(open,download);
    if(isRepositoryProject(project)){
      body.append(btn('detach-repository-'+project.id,'Disconnect repository','فصل المستودع',()=>detachWorkspaceRepository(project)));
    }else{
      const remove=btn('delete-local-project-'+project.id,'Delete project','حذف المشروع',async()=>{
        const owner=currentUser?.id;
        if(!owner||owner!==projectOwner)return;
        const exact=await window.requestInput(tr(
          'Delete this project and its Native conversation permanently? Download ZIP first. Type the project name: '+project.name+'. Any remote GitHub repository will remain untouched.',
          'هل تريد حذف المشروع ومحادثته في Native نهائيًا؟ حمّل ZIP أولًا واكتب اسم المشروع حرفيًا: '+project.name+'. لن يُحذف أي مستودع GitHub بعيد.'
        ));
        if(exact!==project.name)return;
        if(!await window.confirmAction(tr(
          'Confirm permanent deletion of local project '+project.name+' and its working files. This cannot be undone.',
          'تأكيد نهائي لحذف المشروع المحلي '+project.name+' وملفاته. لا يمكن التراجع عن ذلك.'
        )))return;
        remove.disabled=true;
        try{
          const result=await deleteOwnedProject(project,workspace);
          if(currentUser?.id!==owner)return;
          if(result.deleted!==true)throw Error(tr('Project deletion was not confirmed.','لم يؤكد الخادم حذف المشروع.'));
          toast(tr('Project deleted. Its Native session and local worktree were removed.','حُذف المشروع وجلسة Native وملفات العمل المحلية.'));
          if(activeProject?.id===project.id){
            stopEvents();activeProject=activeWorkspace=activeSession=null;
            try{localStorage.removeItem('og-workspace');localStorage.removeItem('og-context:'+owner);}catch(error){}
            await page('workspaceHomePage');
          }
          await loadHome();
          if(activeWorkspace)await loadProjectGroups();
        }catch(error){toast(error.message);}
        finally{remove.disabled=false;}
      });
      remove.classList.add('danger');
      body.append(remove);
    }
    body.append(tree,status);folder.append(summary,body);let loaded=false,pending=false;
    const owner=currentUser?.id,projectOwner=owner,context={workspaceId:workspace.id,owner,root:tree,status,detachedProject:true};
    folder.addEventListener('toggle',async()=>{
      if(!folder.open||loaded||pending||currentUser?.id!==owner)return;
      pending=true;status.textContent=tr('Loading files…','جارٍ تحميل الملفات…');
      try{const rows=await api('/api/workspaces/'+workspace.id+'/files');if(currentUser?.id!==owner||!folder.isConnected)return;renderFileRows(tree,rows,context);loaded=true;status.textContent='';}
      catch(error){if(currentUser?.id===owner&&folder.isConnected)status.textContent=error.message;}
      finally{pending=false;}
    });
    return folder;
  }
  let projectListRevision=0;
  function placeCurrentProject(){
    const kind=activeProject?.source_type==='github'?'github':'local',bucket=projectBuckets.get(kind);bucket.list.prepend(projectRoot);bucket.meta.append(storageChip);bucket.summary.append(filesRefresh);
    if(storageChip.dataset.workspaceId!==activeWorkspace?.id){storageChip.dataset.workspaceId=activeWorkspace?.id||'';storageChip.hidden=true;storageChip.textContent='';}
    updateProjectIdentity();
  }
  async function loadProjectGroups(){
    const id=activeWorkspace?.id,owner=currentUser?.id,revision=++projectListRevision;if(!id)return;placeCurrentProject();
    try{const data=await api('/api/dashboard');if(activeWorkspace?.id!==id||currentUser?.id!==owner||revision!==projectListRevision)return;
      for(const {list} of projectBuckets.values())list.replaceChildren();placeCurrentProject();
      previewProjectTargets.clear();
      previewProjectSelect.replaceChildren();
      const uniqueProjects=uniqueRepositoryProjects(data.projects||[],activeProject?.id);
      for(const project of uniqueProjects){
        const workspace=project.workspaces?.find(w=>w.status==='ready')||project.workspaces?.[0];
        if(!workspace)continue;
        previewProjectTargets.set(workspace.id,{project,workspace});
        const option=document.createElement('option');
        option.value=workspace.id;
        option.textContent=project.name||project.repository||tr('Project','مشروع');
        previewProjectSelect.append(option);
      }
      previewProjectSelect.value=activeWorkspace?.id||'';
      previewProjectSelect.disabled=!previewProjectTargets.size;
      for(const project of uniqueProjects){if(project.id===activeProject?.id)continue;const workspace=project.workspaces?.find(w=>w.status==='ready')||project.workspaces?.[0];if(!workspace)continue;projectBuckets.get(project.source_type==='github'?'github':'local').list.append(projectFileFolder(project,workspace));}
      for(const [kind,bucket] of projectBuckets){
        if(bucket.list.children.length)continue;
        if(kind==='github'){
          bucket.list.append(textElement('p',tr('No GitHub working copy imported yet. Select an authorized repository and branch.','لم تُستورد نسخة عمل من GitHub بعد. اختر مستودعًا وفرعًا مصرحًا بهما.'),'muted-small'));
          bucket.list.append(btn('selectAuthorizedGithubProject','Choose a GitHub repository','اختيار مستودع GitHub',()=>window.openGithubProject(),'button ghost small'));
        }else bucket.list.append(textElement('p',tr('No projects in this section.','لا توجد مشاريع في هذا القسم.'),'muted-small'));
      }
    }catch(error){if(activeWorkspace?.id===id&&revision===projectListRevision)placeCurrentProject();}
  }
  const projectPanelBrand=textElement('div','','workspace-project-brand');projectPanelBrand.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-github"/></svg>';projectPanelBrand.append(text('span','Projects & Preview','المشاريع والمعاينة'));
  const projectArchiveShortcut=btn('sidebarArchivedProjects','Archived projects','المشاريع المؤرشفة',()=>showArchivedProjects());
  placeCurrentProject();pane.replaceChildren(projectPanelBrand,modes,projectArchiveShortcut,projectGroups,previewPanel,sourceForm);
  projectGroups.hidden=false;
  pane.append(paneResizer);
  // Reuse the actual Dashboard navigation and its handlers, never duplicate it.
  const dashboardMenu=document.createElement('dialog');dashboardMenu.className='workspace-dashboard-menu';dashboardMenu.setAttribute('aria-label',tr('Dashboard menu','قائمة لوحة التحكم'));
  const dashboardNav=q('clientNav'),dashboardParent=dashboardNav.parentNode,dashboardNext=dashboardNav.nextSibling;
  const dashboardRail=textElement('aside','','workspace-dashboard-rail');dashboardRail.id='workspaceDashboardRail';const dashboardBrand=textElement('div','Pi Gateway','workspace-dashboard-brand');dashboardBrand.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 16 20" aria-hidden="true"><use href="#icon-opencode"/></svg>');dashboardRail.append(dashboardBrand);shell.prepend(dashboardRail);
  function placeDashboardNav(){if(dashboardMenu.open)return;if(q('workspacePage').classList.contains('active')&&!drawer()&&currentUser)dashboardRail.append(dashboardNav);else if(dashboardNav.parentNode!==dashboardParent)dashboardParent.insertBefore(dashboardNav,dashboardNext);}
  window.addEventListener('resize',placeDashboardNav);
  const closeDashboard=btn('closeWorkspaceDashboard','Close dashboard','إغلاق لوحة التحكم',()=>dashboardMenu.close(),'icon');closeDashboard.textContent='×';dashboardMenu.append(closeDashboard);document.body.append(dashboardMenu);
  dashboardMenu.addEventListener('close',placeDashboardNav);
  dashboardNav.addEventListener('click',event=>{if(event.target.closest('button')&&dashboardMenu.open)dashboardMenu.close();});
  const dashboardToggle=btn('openWorkspaceDashboard','Dashboard','لوحة التحكم',()=>{if(!currentUser)return;dashboardMenu.append(dashboardNav);dashboardMenu.showModal();},'workspace-dashboard-toggle');dashboardToggle.innerHTML='<svg class="ui-icon" aria-hidden="true"><use href="#icon-menu"/></svg>';dashboardToggle.setAttribute('aria-label',tr('Open dashboard menu','فتح قائمة لوحة التحكم'));dashboardToggle.title=tr('Dashboard','لوحة التحكم');projectbar.prepend(dashboardToggle);dashboardNavReady=true;placeDashboardNav();

  let panelMode='changes',changesStamp=0;
  async function loadChanges(){
    if(!activeWorkspace)return;updateProjectIdentity();const id=activeWorkspace.id,stamp=++changesStamp;if(sourceGitWorkspace!==id){sourceGitState=null;sourceGitWorkspace=id;closeSourcePopover();commitMessage.value='';sourceNotice.textContent='';changedFiles.replaceChildren();}if(activeProject?.source_type!=='github')return;updateSourceButtons();diffView.textContent=tr('Loading changes…','جارٍ تحميل التغييرات…');
    try{const [state,sessionDiff]=await Promise.all([api('/api/workspaces/'+id+'/git/status'),activeSession?api('/api/sessions/'+activeSession.id+'/diff').catch(()=>[]):Promise.resolve([])]);if(stamp!==changesStamp||activeWorkspace?.id!==id)return;
      projectBranch.textContent=tr('Branch: ','الفرع: ')+(state.branch||activeProject?.branch||'—');projectBranch.hidden=!state.branch&&!activeProject?.branch;gitSummary.textContent=state.changes.length+' '+tr('working tree changes','تغييرات نسخة العمل')+' · '+(state.branch||'—')+(state.ahead!==undefined?' · '+state.ahead+tr(' unpushed commits',' commits غير مرسلة'):'');gitState.textContent=state.repository?'GitHub · '+state.repository+' → '+state.remote_branch:tr('Local project · stored on Gateway','مشروع محلي · محفوظ في Gateway');syncGit.hidden=reviewPR.hidden=!state.repository;syncGit.disabled=!state.clean||!state.github_access;reviewPR.href=state.repository?'https://github.com/'+state.repository+'/compare/'+encodeURIComponent(state.remote_branch):'#';changedFiles.replaceChildren();
      sourceGitState=state;sourceBranch.textContent=state.branch||'—';sourceRepo.textContent=state.repository||'';sourceStats.replaceChildren();for(const [value,label] of [[state.changes.length,tr('Changed files','ملفات معدلة')],[state.ahead??'—',tr('Unpushed','بانتظار الرفع')],[state.behind??'—',tr('Behind','تحديثات بعيدة')]]){const stat=textElement('div','','source-stat');stat.append(textElement('strong',String(value)),textElement('small',label));if(label===tr('Unpushed','بانتظار الرفع'))stat.classList.add('source-stat-pending');sourceStats.append(stat);}const accessMessages={authorization_expired:tr('GitHub authorization expired. Reauthorize the same account.','انتهت صلاحية تفويض GitHub. أعد تفويض الحساب نفسه.'),not_connected:tr('GitHub account not connected.','حساب GitHub غير متصل.'),installation_mismatch:tr('Original GitHub installation does not match.','ربط GitHub الحالي لا يطابق الربط الأصلي للمشروع.'),repository_mismatch:tr('Repository identity does not match.','هوية المستودع لا تطابق المشروع المرتبط.'),remote_missing:tr('Repository or branch is missing.','المستودع أو الفرع غير محدد.'),repository_unavailable:tr('Repository is not authorized by this GitHub installation.','المستودع غير مصرح به في ربط GitHub الحالي.'),github_denied:tr('GitHub denied access. Check App permissions.','رفض GitHub الوصول. تحقق من صلاحيات التطبيق.'),plan_required:tr('Your plan does not include GitHub operations.','الخطة الحالية لا تسمح بعمليات GitHub.'),github_check_failed:tr('GitHub verification failed. Retry.','تعذر التحقق من GitHub. أعد المحاولة.')};sourceNotice.textContent=state.github_access?tr('GitHub connected · Nothing is sent automatically.','GitHub متصل · لا إرسال تلقائي.'):(accessMessages[state.github_access_reason]||accessMessages.github_check_failed);sourceNotice.classList.toggle('source-connected',!!state.github_access);updateSourceButtons();q('pushButton').textContent='Push ↑';q('pushButton').title=state.repository?state.repository+' / '+state.remote_branch:tr('No GitHub remote','لا يوجد مستودع GitHub');
      const runtimeFiles=new Map((Array.isArray(sessionDiff)?sessionDiff:[]).map(row=>[row.file,row]));const names=new Set(state.changes.map(row=>row.path));const statuses=new Map(state.changes.map(row=>[row.path,row.status]));
      const folders=new Map([['',changedFiles]]);let fileIndex=0;
      for(const name of [...names].sort((a,b)=>a.localeCompare(b,lang,{numeric:true,sensitivity:'base'}))){const parts=name.split('/');let parent='',host=changedFiles;
        for(const folder of parts.slice(0,-1)){const path=parent?parent+'/'+folder:folder;if(!folders.has(path)){const group=document.createElement('details');group.className='changed-folder';group.open=true;const summary=textElement('summary',folder);const children=textElement('div','','changed-folder-children');group.append(summary,children);host.append(group);folders.set(path,children);}host=folders.get(path);parent=path;}
        const b=btn('changed-'+fileIndex++,parts.at(-1),parts.at(-1),async()=>{const patch=runtimeFiles.get(name)?.patch;if(patch){diffView.textContent=patch;return;}const result=await api('/api/workspaces/'+id+'/diff?path='+encodeURIComponent(name));if(stamp===changesStamp&&activeWorkspace?.id===id)diffView.textContent=result.diff||tr('No textual diff','لا يوجد فرق نصّي');});b.title=name;b.dataset.path=name;const status=textElement('span',(statuses.get(name)||'').trim(),'source-file-status');status.dataset.status=status.textContent; b.append(status);host.append(b);
      }
      diffView.textContent=names.size?tr('Select a changed file to review its diff.','اختر ملفًا متغيرًا لمراجعة الفرق.'):tr('No changes in this workspace.','لا توجد تغييرات في مساحة العمل.');
    }catch(error){if(stamp===changesStamp&&activeWorkspace?.id===id){sourceGitState=null;updateSourceButtons();diffView.textContent=error.message;gitState.textContent=tr('Git status unavailable: ','تعذر التحقق من Git: ')+(error?.message||'—');}}
  }
  async function setPanel(mode){panelMode=mode;projectGroups.hidden=mode!=='changes';previewPanel.hidden=mode!=='preview';projectArchiveShortcut.hidden=mode==='preview';pane.classList.toggle('preview-panel-active',mode==='preview');pane.scrollTop=0;changesMode.setAttribute('aria-pressed',String(mode==='changes'));previewMode.setAttribute('aria-pressed',String(mode==='preview'));closeSourcePopover();if(mode==='changes')await Promise.all([loadChanges(),loadProjectGroups()]);}
  function drawer(){return matchMedia('(max-width:1100px)').matches;}
  function closePane(){closeSourcePopover();paneDragEnd();pane.classList.remove('open');shell.classList.remove('panel-docked');shell.classList.add('sessions-collapsed');shell.style.gridTemplateColumns='';overlay(false);}
  function togglePane(){const opening=shell.classList.contains('sessions-collapsed')||(drawer()&&!pane.classList.contains('open'));shell.classList.toggle('sessions-collapsed',!opening);pane.classList.toggle('open',opening);shell.classList.toggle('panel-docked',drawer()&&opening);shell.style.gridTemplateColumns='';overlay(false);if(opening){setPanelWidth(panelWidth);loadChanges();}else closeSourcePopover();}

  copy.en.spaceReadyBody='Start a session to work with Pi. Review changes or preview your project in the side panel.';
  copy.ar.spaceReadyBody='ابدأ جلسة للعمل مع Pi. راجع التغييرات أو عاين مشروعك في اللوحة الجانبية.';
  q('openSessions').onclick=togglePane;q('openSessions').setAttribute('aria-label',tr('Projects and preview','المشاريع والمعاينة'));q('openSessions').title=tr('Projects and preview','المشاريع والمعاينة');close.onclick=closePane;q('backdrop').addEventListener('click',()=>{pane.classList.remove('open');});
  const events=textElement('div');previewPanel.hidden=true;changesMode.setAttribute('aria-pressed','true');previewMode.setAttribute('aria-pressed','false');
  refreshGit=async()=>{await loadChanges();q('manageProviders')?.remove();};
  async function runSourceAction(action){
    const workspace=activeWorkspace,project=activeProject,state=sourceGitState,message=commitMessage.value.trim();
    if(sourceGitBusy||!workspace||project?.source_type!=='github'||!state||sourceGitWorkspace!==workspace.id)return;
    if(action==='commit'&&!message)return;
    if(action==='commitPush'&&!state.clean&&!message)return;
    sourceGitBusy=true;updateSourceButtons();let committed=false;
    try{
      if(action==='push'||action==='commitPush'||action==='sync'){
        if(!await window.confirmAction(action==='sync'?tr('Sync the selected branch (fast-forward only)?','مزامنة الفرع المحدد دون حذف التعديلات؟'):tr('Push saved commits to '+project.repository+' / '+state.remote_branch+'?','رفع الالتزامات إلى '+project.repository+' / '+state.remote_branch+'؟')))return;
      }
      if(action==='undo'&&!await window.confirmAction(tr(
        'Undo unpublished commit '+state.head.slice(0,7)+' and restore its previous files?',
        'التراجع عن الالتزام المحلي '+state.head.slice(0,7)+' واستعادة الملفات إلى حالتها السابقة؟'
      )))return;
      if(activeWorkspace?.id!==workspace.id)return;
      const endpoint='/api/workspaces/'+workspace.id+'/git/';
      if(action==='commit'||(action==='commitPush'&&!state.clean)){
        await api(endpoint+'commit',{method:'POST',body:JSON.stringify({message})});committed=true;
        if(activeWorkspace?.id===workspace.id)commitMessage.value='';
      }
      if(action==='push'||action==='commitPush'){
        const result=await api(endpoint+'push',{method:'POST'});
        if(result.pushed!==true)throw Error(tr('Push not confirmed','لم يتم تأكيد الرفع'));
      }else if(action==='undo'){
        await api(endpoint+'undo-local-commit',{method:'POST',body:JSON.stringify({head:state.head})});
        if(activeWorkspace?.id===workspace.id)await loadFiles();
        toast(tr('Local commit undone','تم التراجع عن الالتزام المحلي'));
        return;
      }else if(action==='sync'){await api(endpoint+'sync',{method:'POST'});if(activeWorkspace?.id===workspace.id)await loadFiles();}
      toast(action==='commit'?tr('Commit saved locally','تم الحفظ محلياً'):action==='sync'?tr('Sync completed','تمت المزامنة'):tr('GitHub push completed','تم الرفع إلى GitHub'));
    }catch(error){toast((committed?tr('Commit saved locally; push failed: ','تم الحفظ محلياً؛ فشل الرفع: '):'')+error.message);}
    finally{sourceGitBusy=false;if(activeWorkspace?.id===workspace.id)await loadChanges();else updateSourceButtons();}
  }
  q('commitButton').textContent='Commit ✓';q('commitButton').onclick=()=>runSourceAction('commit');
  q('pushButton').onclick=()=>runSourceAction('push');
  const syncGit=btn('syncWorkspaceGit','Pull / Sync ↻','Pull / Sync ↻',()=>runSourceAction('sync'));
  const undoGit=btn('undoLocalWorkspaceCommit','Undo local commit','تراجع عن آخر حفظ محلي',()=>runSourceAction('undo'));
  const commitPush=btn('commitPushWorkspaceGit','Commit & Push ↑','Commit & Push ↑',()=>runSourceAction('commitPush'),'button source-commit-push');
  q('commitButton').disabled=q('pushButton').disabled=syncGit.disabled=undoGit.disabled=commitPush.disabled=true;
  exportSource=btn('exportWorkspaceSource','Download ZIP','تنزيل المشروع ZIP',()=>downloadProjectSource(activeWorkspace,activeProject));
  deleteActiveProject=btn('delete-active-project','Delete project','حذف المشروع',async()=>{
    const owner=currentUser?.id,project=activeProject;
    if(!owner||!project)return;
    const exact=await window.requestInput(tr(
      'Delete this project and its Native conversation permanently? Download ZIP first. Type the project name: '+project.name+'. Any remote GitHub repository is not deleted.',
      'هل تريد حذف المشروع ومحادثته في Native نهائيًا؟ حمّل ZIP أولًا واكتب الاسم حرفيًا: '+project.name+'. لن يُحذف مستودع GitHub البعيد.'
    ));
    if(exact!==project.name)return;
    if(!await window.confirmAction(tr('Confirm permanent deletion of local project '+project.name+' and its working files. This cannot be undone.','تأكيد نهائي لحذف المشروع المحلي '+project.name+' وملفاته. لا يمكن التراجع عن ذلك.')))return;
    deleteActiveProject.disabled=true;
    try{
      const result=await deleteOwnedProject(project,activeWorkspace);
      if(currentUser?.id!==owner)return;
      if(result.deleted!==true)throw Error(tr('Project deletion was not confirmed.','لم يؤكد الخادم حذف المشروع.'));
      toast(tr('Project deleted. Its Native session and local worktree were removed.','حُذف المشروع وجلسة Native وملفات العمل المحلية.'));
      stopEvents();activeProject=activeWorkspace=activeSession=null;
      try{localStorage.removeItem('og-workspace');localStorage.removeItem('og-context:'+owner);}catch(error){}
      await page('workspaceHomePage');
    }catch(error){toast(error.message);}
    finally{deleteActiveProject.disabled=false;}
  });
  deleteActiveProject.classList.add('danger');
  const detachActive=btn('detach-active-repository','Disconnect repository','فصل المستودع',()=>detachWorkspaceRepository(activeProject));
  projectRoot.insertBefore(exportSource,filesSection);projectRoot.insertBefore(deleteActiveProject,filesSection);projectRoot.insertBefore(detachActive,filesSection);projectKindControls();
  const reviewPR=textElement('a',tr('Review PR / Merge in GitHub','مراجعة PR / Merge في GitHub'),'button ghost small');reviewPR.target='_blank';reviewPR.rel='noopener noreferrer';reviewPR.hidden=true;
  gitActions.replaceChildren(commitPush,q('commitButton'),syncGit,q('pushButton'),undoGit);sourceBody.append(reviewPR);
  let providers=[],chosenAgent='',chosenProvider='',chosenModel='',discovery=0,modelRequest=0,runtimeReady=false,agentsReady=false,modelsReady=false;
  const retryModels=btn('retryWorkspaceModels','Retry models','أعد تحميل النماذج',()=>models());retryModels.hidden=true;controls.append(retryModels);
  // Presentation only: move existing controls with their IDs and handlers intact.
  const composerIcons={"attachFiles":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551\"/></svg>","openTools":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M10 5H3\"/><path d=\"M12 19H3\"/><path d=\"M14 3v4\"/><path d=\"M16 17v4\"/><path d=\"M21 12h-9\"/><path d=\"M21 19h-5\"/><path d=\"M21 5h-7\"/><path d=\"M8 10v4\"/><path d=\"M8 12H3\"/></svg>","sendMessage":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m5 12 7-7 7 7\"/><path d=\"M12 19V5\"/></svg>","stopAgent":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/></svg>","refreshWorkspaceFiles":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/><path d=\"M8 16H3v5\"/></svg>","openSessions":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M9 3v18\"/></svg>","closeSessions":"<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/></svg>"};
  for(const [id,markup] of Object.entries(composerIcons)){
    const control=q(id);
    if(!control)throw new Error('Missing required Workspace control: '+id);
    control.innerHTML=markup;
  }
  const picks=textElement('div','','composer-picks'),utilities=textElement('div','','composer-utilities'),actions=textElement('div','','composer-actions');
  const selectIcons=['<circle cx="12" cy="7" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3"/>','<path d="M7 18a5 5 0 0 1-1-10 6 6 0 0 1 11-1 5.5 5.5 0 0 1 1 11Z"/>','<path d="m12 3 9 5v8l-9 5-9-5V8Z M3 8l9 5 9-5M12 13v8"/>'];
  [agent,q('providerSelect'),q('modelSelect')].forEach((select,index)=>{const label=textElement('label','','composer-select');label.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">'+selectIcons[index]+'</svg>';label.append(select);if(select===agent){label.hidden=true;label.classList.add('composer-default-agent');}picks.append(label);});
  const chatVisibility = textElement('button', tr('Manage models', 'التحكم بالنماذج'), 'button');
  chatVisibility.type = 'button';
  picks.append(nativeVariant, chatVisibility);

  // These preferences only narrow the conversation picker on this browser.
  // Pi's account and workspace grants still determine what may run.
  let chatProviderSnapshot;
  function chatVisibilityKey(owner) {
    return 'og-chat-model-visibility:' + owner;
  }
  function readChatVisibility(owner) {
    try {
      const stored = JSON.parse(localStorage.getItem(chatVisibilityKey(owner)));
      return new Set(Array.isArray(stored) ? stored : []);
    } catch {
      return new Set();
    }
  }
  const providerVisibilityId = providerId => JSON.stringify([providerId]);
  const modelVisibilityId = (providerId, modelId) => JSON.stringify([providerId, modelId]);

  // Dismiss composer dialogs on a genuine backdrop click, not a drag from inside.
  function dismissOnOutside(dialog){
    let outsideDown=false;
    const outside=event=>{const rect=dialog.getBoundingClientRect();return event.target===dialog&&(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom);};
    dialog.addEventListener('pointerdown',event=>{outsideDown=outside(event);});
    dialog.addEventListener('pointercancel',()=>{outsideDown=false;});
    dialog.addEventListener('click',event=>{if(outsideDown&&outside(event)&&dialog.open)dialog.close();outsideDown=false;});
  }
  chatVisibility.onclick = () => {
    const owner = currentUser?.id;
    const workspaceId = activeWorkspace?.id;
    const snapshot = chatProviderSnapshot;
    if (!owner || !workspaceId || !snapshot) return;
    const hidden = readChatVisibility(owner);
    const available = (snapshot.providers || []).filter(p => p.connected && p.allowed !== false);
    const dialog = document.createElement('dialog');
    const title = textElement('h2', tr('Conversation visibility', 'الظهور في المحادثات'));
    dialog.setAttribute('aria-label', title.textContent);
    dialog.classList.add('chat-model-controls-dialog');dismissOnOutside(dialog);
    const picker = document.createElement('select');
    picker.setAttribute('aria-label', tr('Provider', 'المزوّد'));
    for (const provider of available) picker.add(new Option(provider.name, provider.id));
    const rows = document.createElement('div');
    rows.style.maxHeight = '45vh';
    rows.style.overflow = 'auto';
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = tr('Search models', 'ابحث عن نموذج');
    search.oninput = () => {
      const query = search.value.trim().toLowerCase();
      for (const row of rows.querySelectorAll('label[data-model]')) {
        row.hidden = !row.dataset.model.includes(query);
      }
    };
    const setVisible = (key, visible) => visible ? hidden.delete(key) : hidden.add(key);
    function checkbox(label, key) {
      const row = document.createElement('label');
      row.className='chat-model-switch-row';
      const input = document.createElement('input');
      input.type = 'checkbox';input.setAttribute('role','switch');input.className='chat-control-switch';
      input.checked = !hidden.has(key);
      input.onchange = () => setVisible(key, input.checked);
      row.append(textElement('span',label),input);
      return row;
    }
    const providerToggle = document.createElement('div');
    let loadRevision = 0;
    picker.onchange = async () => {
      const providerId = picker.value;
      const revision = ++loadRevision;
      rows.replaceChildren();
      providerToggle.replaceChildren();
      if (!providerId) return;
      providerToggle.append(checkbox(tr('Show this provider in conversations', 'إظهار هذا المزوّد في المحادثات'),
        providerVisibilityId(providerId)));
      rows.textContent = tr('Loading models…', 'جارٍ تحميل النماذج…');
      try {
        const data = await window.workspaceRuntime.loadModels(workspaceId, providerId);
        if (!dialog.open || revision !== loadRevision || currentUser?.id !== owner) return;
        rows.replaceChildren();
        for (const model of data.models || []) {
          if (model.allowed === false || model.visible === false) continue;
          const label = model.name || model.id;
          const row = checkbox(label, modelVisibilityId(providerId, model.id));
          row.dataset.model = (label + ' ' + model.id).toLowerCase();
          rows.append(row);
        }
        if (!rows.children.length) rows.textContent = tr('No available models', 'لا توجد نماذج متاحة');
        search.oninput();
      } catch {
        if (dialog.open && revision === loadRevision) {
          rows.textContent = tr('Could not load models', 'تعذر تحميل النماذج');
        }
      }
    };
    const save = textElement('button', tr('Save', 'حفظ'), 'button');
    const cancel = textElement('button', tr('Cancel', 'إلغاء'), 'button');
    cancel.onclick = () => dialog.close();
    save.onclick = () => {
      if (currentUser?.id !== owner || activeWorkspace?.id !== workspaceId) {
        dialog.close();
        return;
      }
      try {
        localStorage.setItem(chatVisibilityKey(owner), JSON.stringify([...hidden]));
      } catch {
        toast(tr('Could not save visibility preferences', 'تعذر حفظ تفضيلات الظهور'));
        return;
      }
      dialog.close();
      renderProviders(chatProviderSnapshot);
    };
    dialog.append(title, textElement('p', tr('Choose which connected providers and models appear in conversations on this browser.',
      'اختر المزوّدين والنماذج المرتبطة التي تظهر في المحادثات على هذا المتصفح.')),
      picker, providerToggle, search, rows, save, cancel);
    dialog.addEventListener('close', () => dialog.remove(), {once: true});
    document.body.append(dialog);
    dialog.showModal();
    if (available.some(p => p.id === chosenProvider)) picker.value = chosenProvider;
    picker.onchange();
  };

  // Budget planning is an opt-in stage in this SAME Pi conversation. Merely
  // opening the chooser does not call a model or create a new Pi session.
  let budgetModes={analysis:false,execution:false},budgetApproval=null,budgetChoice=null;
  const budgetPreferences=new Map();
  function budgetPreference(){const id=currentUser?.id;if(!id)return null;if(budgetPreferences.has(id))return budgetPreferences.get(id);try{const v=localStorage.getItem('og-budget-mode:'+id);return v==='on'?true:v==='off'?false:null;}catch{return null;}}
  function setBudgetPreference(enabled){const id=currentUser?.id;if(!id)return;budgetPreferences.set(id,enabled);try{localStorage.setItem('og-budget-mode:'+id,enabled?'on':'off');}catch{}if(!enabled){budgetApproval=null;clearBudgetChoice();}renderBudgetToggle();}
  const budgetToggle=btn('budgetFeatureToggle','Budget control','التحكم بالميزانية',()=>{setBudgetPreference(budgetPreference()!==true);},'button ghost small');
  budgetToggle.type='button';budgetToggle.classList.add('budget-feature-toggle');
  function renderBudgetToggle(){const enabled=budgetPreference()===true;budgetToggle.hidden=!currentUser?.id||!window.nativeSession?.active();budgetToggle.setAttribute('role','switch');budgetToggle.setAttribute('aria-checked',String(enabled));budgetToggle.setAttribute('aria-pressed',String(enabled));const track=textElement('span','','budget-switch-track');track.setAttribute('aria-hidden','true');const label=textElement('span',enabled?tr('Budget control: On','التحكم بالميزانية: مفعّل'):tr('Budget control: Off','التحكم بالميزانية: متوقف'));budgetToggle.replaceChildren(label,track);budgetToggle.title=tr('Enable or disable task selection and budget estimates before sending','تشغيل أو إيقاف اختيار نوع المهمة وتقدير الميزانية قبل الإرسال');}
  function offerBudgetPreference(){const owner=currentUser?.id,workspace=activeWorkspace?.id,session=activeSession?.id,draft=q('promptInput').value;if(document.getElementById('budgetFirstUse'))return;const dialog=document.createElement('dialog');dialog.id='budgetFirstUse';dialog.className='budget-first-use';dismissOnOutside(dialog);const title=textElement('h2',tr('Enable budget control?','هل تريد تفعيل التحكم بالميزانية؟'));const note=textElement('p',tr('Choose analysis, implementation or ordinary chat before sending, with a cost estimate for budget stages. You can switch this off or on in the composer controls at any time.','اختر التحليل أو التنفيذ أو المحادثة العادية قبل الإرسال، مع تقدير التكلفة لمراحل الميزانية. يمكنك إيقاف الميزة أو تشغيلها في أدوات المحادثة في أي وقت.'));const buttons=textElement('div','','budget-dialog-footer');const finish=enabled=>{if(currentUser?.id!==owner||activeWorkspace?.id!==workspace||activeSession?.id!==session||q('promptInput').value!==draft){dialog.close();return;}setBudgetPreference(enabled);dialog.close();void q('promptForm').onsubmit({preventDefault(){}});};buttons.append(btn('budgetEnableFirst','Enable','تفعيل',()=>finish(true)),btn('budgetDisableFirst','Normal chat','متابعة بمحادثة عادية',()=>finish(false),'button ghost small'));dialog.append(title,note,buttons);dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();}
  const budgetButtons=textElement('div','','composer-budget-actions');
  budgetButtons.style.display='flex';budgetButtons.style.flexWrap='wrap';budgetButtons.style.gap='6px';
  const budgetAnalysis=btn('budgetAnalysis','Analyze project','تحليل المشروع',()=>{if(keepBudgetChoice())void chooseBudget('analysis');});
  const budgetExecution=btn('budgetExecution','Implement code','تنفيذ كود برمجي',()=>{if(keepBudgetChoice())void chooseBudget('execution');});
  budgetAnalysis.type=budgetExecution.type='button';
  budgetButtons.append(budgetAnalysis,budgetExecution);
  function showBudgetModes(value){
    budgetModes={analysis:value?.analysis===true,execution:value?.execution===true};
    renderBudgetToggle();
    const native=window.nativeSession?.active();
    budgetAnalysis.hidden=budgetAnalysis.disabled=!native||!budgetModes.analysis;
    budgetExecution.hidden=budgetExecution.disabled=!native||!budgetModes.execution;
    if(budgetChoice)budgetChoice.notice.hidden=!budgetAnalysis.disabled||!budgetExecution.disabled;
  }
  showBudgetModes(null);
  const budgetNumber=n=>new Intl.NumberFormat(lang==='ar'?'ar':'en',{maximumFractionDigits:6}).format(n);
  async function chooseBudget(mode){
    const owner=currentUser?.id,workspaceId=activeWorkspace?.id,sessionId=activeSession?.id;
    const text=q('promptInput').value.trim(),providerId=q('providerSelect').value,preferredModel=q('modelSelect').value;
    if(!owner||!workspaceId||!workAccess||sending||queuing||pendingSubmission||
       anotherProjectRunning||
       ['submitted','waiting_approval'].includes(activeSession?.execution_status)||
       window.nativeSession?.blocked(sessionId)){
      toast(tr('Finish the current task before starting a budget stage.',
        'أكمل المهمة الحالية قبل بدء مرحلة الميزانية.'));return;
    }
    if(!text){
      toast(tr('Write your task in the chat first.','اكتب طلبك في المحادثة أولاً.'));q('promptInput').focus();return;
    }
    if(attachmentBatch||attachments.some(a=>!a.cancelled&&(!a.path||a.error))){
      toast(tr('Wait for attachments to finish uploading before reviewing the estimate.',
        'انتظر اكتمال رفع المرفقات قبل مراجعة التقدير.'));return;
    }
    if(!providerId){
      toast(tr('Choose a provider in the chat box first.','اختر مزوّدًا في مربع المحادثة أولًا.'));
      return;
    }
    const modeAllowed=budgetPreference()===true&&((mode==='analysis'&&budgetModes.analysis)||(mode==='execution'&&budgetModes.execution));
    if(!modeAllowed)return;
    const dialog=document.createElement('dialog');
    dialog.className='budget-mode-dialog';dismissOnOutside(dialog);
    dialog.style.maxWidth='min(95vw,650px)';
    dialog.style.maxHeight='85vh';dialog.style.overflow='auto';
    const header=textElement('h2',mode==='analysis'?
      tr('Analyze by budget','تحليل بميزانيتي'):tr('Execute by budget','تنفيذ بميزانيتي'));
    const status=textElement('p',tr('Loading models…','جارٍ تحميل النماذج…'));
    const cards=textElement('div','','budget-model-choices');
    cards.style.maxHeight='40vh';cards.style.overflow='auto';
    const capNote=textElement('p',tr(
      'This estimate covers the current request and known context. Attachments, extra file reads and model calls can increase usage. Provider balance is unknown and a per-task dollar cap is unavailable.',
      'يشمل التقدير الطلب الحالي والسياق المعروف. قد تزيد المرفقات وقراءة الملفات والاستدعاءات الإضافية من الاستهلاك. رصيد المزوّد غير معروف وسقف الدولار للمهمة غير متاح.'));
    const close=btn('budgetCancel', 'Cancel','إلغاء',()=>dialog.close());
    const proceed=btn('budgetProceed','Continue','متابعة',async()=>{});
    const reanalyze=btn('budgetReanalyze','Analyze current files','حلّل الملفات الحالية',()=>{
      dialog.close();
      void chooseBudget('analysis');
    });
    close.type=proceed.type=reanalyze.type='button';proceed.disabled=true;
    reanalyze.hidden=true;
    const planPreview=textElement('details','','budget-review-plan');
    const planSummary=textElement('summary',tr('Review plan, files and tests','مراجعة الخطة والملفات والاختبارات'));
    const reuseScope=textElement('section','','budget-scope-approval');
    reuseScope.hidden=true;
    const reuseScopeLabel=textElement('label','','budget-scope-label');
    const reuseScopeInput=document.createElement('input');
    reuseScopeInput.type='checkbox';
    const reuseScopeTitle=textElement('strong',tr(
      'Use the current request and limit edits to the listed files.',
      'نفّذ الطلب الحالي مع حصر التعديل في الملفات المدرجة.'));
    const reuseScopeHint=textElement('p',tr(
      'Check this box, then choose a model to enable Continue.',
      'فعّل هذا الخيار واختر نموذجًا لتفعيل زر «متابعة».'));
    reuseScopeHint.id='budget-scope-hint';
    reuseScopeInput.setAttribute('aria-describedby',reuseScopeHint.id);
    reuseScopeLabel.append(reuseScopeInput,reuseScopeTitle);
    const scopeFiles=textElement('details','','budget-scope-files');
    const scopeFilesSummary=textElement('summary','');
    const scopeFilesList=textElement('ul','');
    scopeFiles.append(scopeFilesSummary,scopeFilesList);
    reuseScope.append(reuseScopeLabel,reuseScopeHint,scopeFiles);
    const planText=textElement('pre','');planText.style.whiteSpace='pre-wrap';
    planText.style.maxHeight='180px';planText.style.overflow='auto';
    planPreview.append(planSummary,planText);
    planPreview.hidden=mode!=='execution';
    if(mode==='execution'){
      planText.textContent=tr(
        'No verified analysis was loaded. Execution will use the current request. Run Analysis first to pass a reviewed plan.',
        'لا توجد خطة تحليل محمّلة. سينفّذ النموذج الطلب الحالي. يُفضّل تشغيل التحليل أولًا لتمرير خطة مراجعة.');
    }
    const search=document.createElement('input');
    search.type='search';search.placeholder=tr('Search models','ابحث عن نموذج');
    search.disabled=true;
    search.setAttribute('aria-label',search.placeholder);
    const reminder=textElement('p','','budget-continue-reminder');
    reminder.setAttribute('role','alert');
    const choices=textElement('div','','budget-dialog-footer');choices.style.display='flex';choices.style.gap='10px';
    choices.style.flexWrap='wrap';
    choices.append(close,reanalyze,proceed);
    const changeModel=btn('budgetChangeModel','Change model','تغيير النموذج',()=>{} ,'button ghost small');
    changeModel.type='button';changeModel.hidden=true;
    dialog.append(header,status,reuseScope,planPreview,changeModel,search,cards,capNote,reminder,choices);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    document.body.append(dialog);dialog.showModal();
    let option=null, planId=null, inventoryFingerprint=null, stalePlan=false, scopeRequired=false, confirming=false;
    try{
      // Refresh the account's actual permissions before presenting consent.
      const policy=await api('/api/opencode/catalog/providers?connected_only=true&include_connected_models=true');
      if(!dialog.open||currentUser?.id!==owner||activeWorkspace?.id!==workspaceId)return;
      if(policy?.budget_modes?.[mode]!==true){
        showBudgetModes(policy?.budget_modes);
        status.textContent=tr('This option is disabled by the administrator.',
          'هذا الخيار معطل من الإدارة.');return;
      }
      // Estimate from the bounded project-name inventory, never by uploading
      // all source files or secrets to a model before consent.
      let inventoryTokens=0;
      if(sessionId){
        const state=await window.nativeSession.budgetState(sessionId);
        if(!dialog.open||currentUser?.id!==owner||activeWorkspace?.id!==workspaceId)return;
        inventoryFingerprint=state.inventory?.fingerprint||null;
        if(mode==='analysis'){
          inventoryTokens=Math.max(0,Number(state?.inventory?.estimatedTreeTokens)||0);
        }else if(state?.has_plan){
          planId=state.plan_id;
          scopeRequired=state.plan_requires_scope===true;
          stalePlan=state.plan_stale===true||scopeRequired;
          reanalyze.hidden=!stalePlan||policy.budget_modes.analysis!==true;
          const files=state.plan_files||[];
          reuseScope.hidden=!stalePlan||scopeRequired||!inventoryFingerprint||!files.length;
          if(!reuseScope.hidden){
            scopeFilesSummary.textContent=tr('Review files','راجع الملفات')+' ('+files.length+')';
            scopeFilesList.replaceChildren(...files.map(file=>textElement('li',file)));
          }
          planPreview.open=reuseScope.hidden;
          planText.textContent=String(state.plan);
          if(!scopeRequired)planText.textContent+='\n\n'+tr(
            'Files approved for editing when you continue. Shell commands are unavailable for this plan.',
            'الملفات التي ستوافق على تعديلها بالمتابعة. أوامر الطرفية غير متاحة لهذه الخطة.'
          )+'\n'+(state.plan_files||[]).join('\n');
          inventoryTokens=Math.ceil(planText.textContent.length/3);
        }
      }
      const snapshot=await window.workspaceRuntime.load(workspaceId,{force:true});
      const hidden=readChatVisibility(owner);
      const currentProvider=()=>dialog.open&&currentUser?.id===owner&&
        activeWorkspace?.id===workspaceId&&activeSession?.id===sessionId&&
        q('providerSelect').value===providerId;
      if(!currentProvider())return;
      const p=(snapshot.providers||[]).find(provider=>provider.id===providerId&&
        provider.connected&&provider.allowed!==false&&!hidden.has(providerVisibilityId(provider.id)));
      if(!p){
        status.textContent=tr('The selected provider is unavailable. Change it in the chat box.',
          'المزوّد المحدد غير متاح. غيّره من مربع المحادثة.');
        return;
      }
      const data=await window.workspaceRuntime.loadModels(workspaceId,p.id);
      if(!currentProvider())return;
      const entries=[];
      for(const m of (data?.models||[])){
        if(m.allowed===false||m.visible===false||m.enabled===false||
           hidden.has(modelVisibilityId(p.id,m.id)))continue;
        const input=Math.max(300,Math.min(500000,Math.ceil(text.length/3)+1200+inventoryTokens));
        const output=Math.min(mode==='analysis'?1400:2200,m.max_output_tokens||m.maxTokens||Infinity);
        const minInput=Math.ceil(input*0.7),minOutput=Math.ceil(output*0.5);
        const cost=m.cost||{};
        const known=[cost.input,cost.output].every(rate=>Number.isFinite(rate)&&rate>=0);
        const amount=known?(input*cost.input+output*cost.output)/1000000:null;
        const minimum=known?(minInput*cost.input+minOutput*cost.output)/1000000:null;
        entries.push({provider:p,model:m,input,output,minInput,minOutput,amount,minimum});
      }
      search.disabled=false;
      const needsScopeApproval=()=>stalePlan&&!reuseScope.hidden&&!reuseScopeInput.checked;
      const updateReminder=()=>{reminder.textContent='';};
      reuseScopeInput.onchange=updateReminder;
      option=entries.find(entry=>entry.model.id===preferredModel)||null;
      let expanded=!option;
      function renderBudgetChoices(){
        const query=search.value.trim().toLocaleLowerCase();
        const results=(expanded?entries.filter(({provider,model})=>
          [provider.id,provider.name,model.id,model.name].join(' ').toLocaleLowerCase().includes(query)):option?[option]:[]);
        results.sort((a,b)=>{
          if(a.amount===null&&b.amount!==null)return 1;
          if(b.amount===null&&a.amount!==null)return -1;
          return ((a.amount??0)-(b.amount??0))||
            String(a.model.name||a.model.id).localeCompare(String(b.model.name||b.model.id));
        });
        search.hidden=!expanded;
        changeModel.hidden=!option;
        changeModel.textContent=expanded?tr('Use selected model','استخدم النموذج المحدد'):tr('Change model','تغيير النموذج');
        cards.replaceChildren();
        status.textContent=scopeRequired?
          tr('Run Analysis again to create a plan with an explicit file list.','أعد التحليل لإنشاء خطة تتضمن قائمة ملفات محددة.'):
          stalePlan?tr('Project files have changed since the last analysis.','تغيّرت ملفات المشروع منذ التحليل السابق.'):
          option?tr('Selected model · review estimated cost','النموذج المعتمد · راجع تقدير التكلفة'):
          results.length?tr('Choose a model.','اختر نموذجًا.'):tr('No authorized models match.','لا توجد نماذج مصرّح بها تطابق البحث.');
        const table=document.createElement('table');table.className='budget-compact-table';
        const head=document.createElement('thead'),heading=document.createElement('tr'),body=document.createElement('tbody');
        for(const title of [tr('Model','النموذج'),tr('Estimated price','السعر التقديري'),tr('Select','اختيار')]){
          const th=textElement('th',title);th.scope='col';heading.append(th);
        }
        head.append(heading);table.append(head,body);
        for(const entry of results.slice(0,150)){
          const row=document.createElement('tr');row.classList.toggle('selected',entry===option);
          const model=document.createElement('td'),priceCell=document.createElement('td'),pick=document.createElement('td');
          const title=textElement('strong',entry.model.name||entry.model.id);
          const provider=textElement('small',entry.provider.name);
          model.append(title,provider);
          const price=entry.amount===null?tr('Unknown','غير معروف'):
            entry.amount===0?'$0': '≈ $'+budgetNumber(entry.minimum)+'–$'+budgetNumber(entry.amount);
          priceCell.append(textElement('span',price));
          const estimate=textElement('small',tr('In','إدخال')+' '+entry.minInput+'–'+entry.input+' · '+tr('Out','إخراج')+' '+entry.minOutput+'–'+entry.output);
          priceCell.append(estimate);
          if(entry.amount===0)priceCell.append(textElement('small',tr('Quota unconfirmed','الحصة غير مؤكدة')));
          const radio=document.createElement('input');radio.type='radio';radio.name='budget-model-choice';radio.className='budget-square-choice';
          radio.setAttribute('aria-label',tr('Select ','اختيار ')+(entry.model.name||entry.model.id));radio.checked=entry===option;
          radio.onchange=()=>{option=entry;expanded=false;updateReminder();renderBudgetChoices();changeModel.focus();};
          pick.append(radio);row.append(model,priceCell,pick);body.append(row);
        }
        cards.append(table);
        if(results.length>150)cards.append(textElement('small',tr('Search for more models.','ابحث عن نماذج إضافية.')));
      }
      changeModel.onclick=()=>{expanded=!expanded;search.value='';renderBudgetChoices();if(expanded)search.focus();};
      search.oninput=renderBudgetChoices;
      renderBudgetChoices();
      proceed.onclick=async()=>{
        if(confirming)return;
        if(stalePlan&&reuseScope.hidden){
          reminder.textContent=tr('Please analyze the current files before continuing.',
            'رجاءً حلّل الملفات الحالية قبل المتابعة.');
          if(!reanalyze.hidden)reanalyze.focus();
          return;
        }
        const needsApproval=needsScopeApproval();
        if(needsApproval||!option){
          reminder.textContent=needsApproval?
            (!option?
              tr('Please approve “Use the current request” and choose a model before continuing.',
                'رجاءً فعّل خيار «نفّذ الطلب الحالي» واختر نموذجًا قبل المتابعة.'):
              tr('Please approve “Use the current request” before continuing.',
                'رجاءً فعّل خيار «نفّذ الطلب الحالي» قبل المتابعة.')):
            tr('Please choose a model before continuing.','رجاءً اختر نموذجًا قبل المتابعة.');
          if(needsApproval)reuseScopeInput.focus();
          else (cards.querySelector('input[type="radio"]')||search).focus();
          return;
        }
        const reusePlanScope=stalePlan&&reuseScopeInput.checked;
        const selected=option;
        const current=()=>currentProvider()&&q('promptInput').value.trim()===text&&option===selected&&(!stalePlan||reuseScopeInput.checked===reusePlanScope);
        if(!current())return;
        confirming=true;proceed.disabled=true;
        try{
          // The native budget signature and prompt admission both validate current policy.
          // Do not repeat the Gateway catalog request after the user approves.
          if(!current())return;
          if(q('providerSelect').value!==providerId||selected.provider.id!==providerId||budgetPreference()!==true)return;
          chosenProvider=selected.provider.id;chosenModel=selected.model.id;
          q('modelSelect').value=chosenModel;
          persistBudgetModel(chosenProvider,chosenModel);
          if(activeSession)window.nativeSession.select(activeSession.id,{providerID:chosenProvider,modelID:chosenModel,agent:agent.value});
          budgetApproval={mode,providerID:selected.provider.id,modelID:selected.model.id,
            estimatedInput:selected.input,estimatedOutput:selected.output,
            approvalId:crypto.randomUUID(),approvedAt:Date.now(),
            approved:true,owner,workspaceId,sessionId,text,planId,inventoryFingerprint,reusePlanScope};
          dialog.close();
          await q('promptForm').onsubmit({preventDefault(){}});
        }catch(error){budgetApproval=null;status.textContent=error.message;toast(error.message);}
        finally{confirming=false;proceed.disabled=false;}
      };
      proceed.disabled=false;
    }catch(error){if(dialog.open)status.textContent=error.message;}
  }
  function clearBudgetChoice(){
    const choice=budgetChoice;
    budgetChoice=null;
    choice?.node.remove();
  }
  function keepBudgetChoice(){
    if(!budgetChoice)return false;
    if(!submissionCurrent(budgetChoice)||q('promptInput').value!==budgetChoice.draft){
      clearBudgetChoice();return false;
    }
    if(!budgetChoice.node.isConnected)q('agentFeed').append(budgetChoice.node);
    return true;
  }
  function showBudgetChoice(prompt){
    if(keepBudgetChoice())return;
    const feed=q('agentFeed');
    workspaceLatestControl(feed);feed.workspaceFollow.following=true;
    const node=textElement('article','','user-bubble');
    node.dir='auto';
    node.append(textElement('div',prompt,'message-content'));
    const label=textElement('div',tr('How would you like to proceed?','ماذا تريد أن تفعل؟'));
    const ordinary=btn('budgetOrdinary','Normal chat','محادثة عادية',()=>{
      if(!keepBudgetChoice())return;
      void q('promptForm').onsubmit({preventDefault(){},budgetChoiceConfirmed:true});
    });
    ordinary.type='button';
    budgetButtons.replaceChildren(budgetAnalysis,budgetExecution,ordinary);
    const notice=textElement('small',tr(
      'Analysis and implementation are currently unavailable for this session.',
      'التحليل والتنفيذ غير متاحين حاليًا في هذه الجلسة.'));
    notice.hidden=!budgetAnalysis.disabled||!budgetExecution.disabled;
    node.append(label,budgetButtons,notice);
    const choice={node,notice,owner:currentUser?.id,workspaceId:activeWorkspace.id,
      sessionId:activeSession?.id,draft:q('promptInput').value};
    budgetChoice=choice;
    if(!['submitted','waiting_approval'].includes(activeSession?.execution_status)&&
       submissionStatus.textContent===tr('Pi received the request; awaiting provider response.','استلم Pi الطلب؛ جارٍ انتظار رد المزوّد.')){
      submissionStatus.textContent='';
    }
    keepBudgetChoice();workspaceFollowLatest(feed);
    if(window.nativeSession?.active()){
      void api('/api/opencode/catalog/providers?connected_only=true').then(policy=>{
        if(budgetChoice!==choice||!keepBudgetChoice())return;
        showBudgetModes(policy?.budget_modes);
        if(policy?.budget_modes&&notice.hidden===false)notice.textContent=tr(
          'Enable analysis or implementation in AI / Pi Policy.',
          'فعّل التحليل أو التنفيذ من سياسة AI / Pi في لوحة الإدارة.');
      }).catch(()=>{
        if(budgetChoice===choice&&notice.hidden===false)notice.textContent=tr(
          'Could not load the analysis and implementation settings.',
          'تعذّر تحميل إعدادات التحليل والتنفيذ.');
      });
    }else{
      budgetAnalysis.hidden=budgetExecution.hidden=true;
      budgetAnalysis.disabled=budgetExecution.disabled=true;
      notice.hidden=false;
    }
  }
  utilities.append(attach);
  projectPanelBrand.append(q('chatGithub'),q('openTools'));actions.append(q('stopAgent'),q('sendMessage'));
  const choices=textElement('button','','icon-btn composer-choice-toggle');choices.type='button';choices.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';choices.setAttribute('aria-label',tr('Agent, provider and model','الوكيل والمزوّد والنموذج'));choices.setAttribute('aria-expanded','false');
  choices.onclick=()=>{const open=picks.classList.toggle('open');choices.setAttribute('aria-expanded',String(open));};
  picks.append(budgetToggle);
  controls.replaceChildren(utilities,choices,picks,actions,retryModels);
  document.addEventListener('click',event=>{if(!picks.contains(event.target)&&!choices.contains(event.target)){picks.classList.remove('open');choices.setAttribute('aria-expanded','false');}});
  controls.addEventListener('keydown',event=>{if(event.key==='Escape'){picks.classList.remove('open');choices.setAttribute('aria-expanded','false');choices.focus();}});
  window.addEventListener('workspace-provider-disconnected',event=>{
    if(activeWorkspace?.id!==event.detail.workspaceId)return;
    const id=event.detail.providerId;providers=providers.filter(p=>p.id!==id);runtimeReady=false;
    for(const option of [...q('providerSelect').options])if(option.value===id)option.remove();
    if(chosenProvider===id){chosenProvider=chosenModel='';modelRequest++;modelsReady=false;retryModels.hidden=true;q('modelSelect').replaceChildren(new Option(tr('Model','النموذج'),''));}
    updateSend();
  });
  updateSend=function(){
    renderBudgetToggle();
    budgetToggle.disabled=sending||Boolean(pendingSubmission)||Boolean(budgetApproval);
    if(pendingSubmission&&pendingSubmission.owner!==currentUser?.id){pendingSubmission=null;retrySubmission.hidden=true;submissionStatus.textContent='';}
    const selected=providers.find(p=>p.id===q('providerSelect').value);
    agent.disabled=!workAccess||!agentsReady;
    q('providerSelect').disabled=!workAccess||!providers.some(p=>(p.connected)&&p.allowed!==false);
    q('modelSelect').disabled=!workAccess||!modelsReady||!selected?.connected||selected.allowed===false||q('modelSelect').options.length<2;
    const busy=['submitted','waiting_approval'].includes(activeSession?.execution_status);
    renderAttachments();
    attach.disabled=!workAccess||sending||Boolean(pendingSubmission)||Boolean(attachmentBatch)||busy;attachmentList.querySelectorAll('button').forEach(button=>button.disabled=sending||Boolean(pendingSubmission));
    // The SDK supports followUp() while streaming. Only a genuinely
    // uncertain transport receipt blocks Native sending, not a running task.
    const nativeBusy=Boolean(window.nativeSession?.active()&&window.nativeSession.blocked(activeSession?.id));
    manualModel.hidden=!window.nativeSession?.active();
    recoveryAction.hidden=!window.nativeSession?.active()||!activeSession||!window.nativeSession.blocked(activeSession.id);
    cancelAttachment.hidden=!activeSession||!window.nativeSession?.pendingAttachment(activeSession.id);
    q('sendMessage').disabled=sending||queuing||nativeBusy||anotherProjectRunning||Boolean(attachmentBatch)||
      Boolean(pendingSubmission)||!workAccess||!runtimeReady||
      (!q('promptInput').value.trim()&&
       (!modelsReady||!selected?.connected||selected.allowed===false||!q('modelSelect').value));
    q('sendMessage').title=anotherProjectRunning?
      tr('Another project is running','هناك مهمة قائمة في مشروع آخر'):
      nativeBusy?tr('Verify the previous message receipt before sending','تحقق من استلام الرسالة السابقة أولًا'):
      (busy||queueCount)?tr('Add to Pi task queue','إضافة إلى طابور Pi'):tr('Send','إرسال');
    q('sendMessage').setAttribute('aria-label',q('sendMessage').title);
    // Unconfirmed Native receipt is still an actionable stop: even an idle
    // runtime needs a verified session-scoped stop to unblock the saved draft.
    q('stopAgent').disabled=(!busy&&!sending&&!pendingSubmission&&!nativeBusy)||Boolean(cancelRequested);
  }
  // A rejected model-switch request can reveal a prior Pi run that is
  // genuinely still active. Show the Stop control after Native reconciliation
  // without killing the queue or resending the rejected prompt.
  window.addEventListener('workspace-native-execution-changed',event=>{
    if(activeSession?.id===event.detail?.sessionId)updateSend();
  });
  // Existing entitlement rendering also updates workspace buttons. Reapply the
  // session/submission guards without changing subscription or billing logic.
  const renderAccess=renderEntitlement;renderEntitlement=function(){renderAccess();updateSend();};
  // One Project has one Native session: no separate conversation list, search or lifecycle actions.
  function renderRuntimeSessions(rows){
    if(!Array.isArray(rows))return;
    sessionRows=rows.filter(row=>row.workspace_id===activeWorkspace?.id).slice(0,1);
    updateSend();
  }
  refreshSessions=async function(){
    if(!activeWorkspace)return;
    const workspaceId=activeWorkspace.id,owner=currentUser?.id;
    if(sessionListPending?.workspaceId===workspaceId&&sessionListPending.owner===owner)return sessionListPending.promise;
    const history=++historyRevision;
    const promise=(async()=>{
      let rows=await api('/api/workspaces/'+workspaceId+'/sessions');
      if(activeWorkspace?.id!==workspaceId||currentUser?.id!==owner)return;
      if(!Array.isArray(rows)||rows.length>1)throw Error('One Project must have exactly one Native session');
      if(!rows.length&&window.nativeSession?.active()){
        // A new Project opens its single Native conversation immediately,
        // not a second "New chat" flow and not a Python session creator.
        if(!workAccess)await refreshEntitlement();
        if(!workAccess)return rows;
        const created=await api('/api/workspaces/'+workspaceId+'/sessions',{
          method:'POST',body:JSON.stringify({title:activeProject?.name||'Project'})
        });
        if(activeWorkspace?.id!==workspaceId||currentUser?.id!==owner)return;
        rows=[created];
      }
      renderRuntimeSessions(rows);
      const current=rows.find(row=>row.id===activeSession?.id);
      if(current)activeSession={...activeSession,...current};
      else if(!activeSession&&rows.length)await selectSession(rows[0]);
      updateSend();return rows;
    })();
    sessionListPending={workspaceId,owner,promise};try{return await promise;}finally{if(sessionListPending?.promise===promise)sessionListPending=null;}
  };
  function renderAgents(snapshot){
    agent.title=tr('Pi native coding agent and installed skills / extension commands','وكيل Pi الأساسي ومهارات Pi وأوامر الإضافات');
    agent.hidden=false;
    agent.replaceChildren(new Option(tr('Pi coding agent · default','وكيل Pi للبرمجة · الافتراضي'),''));
    const kinds={skill:tr('Skill','مهارة'),extension:tr('Extension','إضافة'),prompt:tr('Prompt template','قالب أمر')};
    for(const row of snapshot.agents||[]){
      const label=row.name+' · '+(kinds[row.source]||tr('Pi command','أمر Pi'));
      const option=new Option(label,row.name);
      option.disabled=Boolean(row.hidden);
      option.title=row.description||label;
      agent.add(option);
    }
    agentsReady=snapshot.agents!==null;
    agent.value='';
    chosenAgent='';
    agent.onchange=()=>{chosenAgent=agent.value;saveNativeSelection();updateSend();};
    updateSend();
  }
  function renderProviders(snapshot,preferredProvider=''){
    // Workspace shows Pi-configured connections only. New provider discovery
    // belongs to Connections; neither config nor model listing proves credits.
    chatProviderSnapshot=snapshot;
    showBudgetModes(snapshot.budget_modes);
    const hidden=readChatVisibility(currentUser?.id);
    providers=(snapshot.providers||[]).filter(p=>!hidden.has(providerVisibilityId(p.id)));
    const linkedGroup=document.createElement('optgroup');
    linkedGroup.label=tr('My connected providers','المزوّدون المربوطون');
    const browseGroup=document.createElement('optgroup');
    browseGroup.label=tr('Pi catalog · requires connection','فهرس Pi · يحتاج ربطًا للتشغيل');
    for(const p of providers){
      const label=p.name+' · '+(p.connected?
        tr('Verified','موثق'):tr('Catalog','فهرس'));
      const option=new Option(label,p.id);
      (p.connected?linkedGroup:browseGroup).append(option);
    }
    q('providerSelect').replaceChildren(new Option(tr('Provider','المزوّد'),''));
    if(linkedGroup.children.length)q('providerSelect').append(linkedGroup);
    if(browseGroup.children.length)q('providerSelect').append(browseGroup);
    if(preferredProvider)chosenProvider=preferredProvider;
    if(!providers.some(p=>p.id===chosenProvider)){chosenProvider='';chosenModel='';}
    if(!chosenProvider){
      const saved=savedBudgetModel();
      if(saved&&providers.some(p=>p.id===saved.providerID&&p.connected&&p.allowed!==false)){chosenProvider=saved.providerID;chosenModel=saved.modelID;}
    }
    if(!chosenProvider){
      const configured=snapshot.config?.model;
      const connected=providers.filter(p=>p.connected&&p.allowed!==false);
      const preferred=snapshot.preferred_customer_model;
      const preferredProvider=connected.find(p=>p.id===preferred?.provider_id&&
        p.models?.some(m=>m.id===preferred.model_id&&m.platform_locked===true&&m.allowed!==false&&
          !hidden.has(modelVisibilityId(p.id,m.id))));
      const configuredProvider=connected.find(p=>typeof configured==='string'&&configured.startsWith(p.id+'/'));
      const freeProviders=connected.filter(p=>p.default_model&&
        p.models?.some(m=>m.id===p.default_model&&m.allowed!==false&&
          !hidden.has(modelVisibilityId(p.id,m.id))));
      const freeProvider=freeProviders.find(p=>p.id===snapshot.free_default_provider)||freeProviders[0];
      chosenProvider=configuredProvider?.id||preferredProvider?.id||freeProvider?.id||connected[0]?.id||providers[0]?.id||'';
      if(configuredProvider)chosenModel=configured.slice(configuredProvider.id.length+1);
      else if(preferredProvider)chosenModel=preferred.model_id;
    }
    if(providers.some(p=>p.id===chosenProvider))q('providerSelect').value=chosenProvider;
    q('providerSelect').onchange=()=>{chosenProvider=q('providerSelect').value;chosenModel=rememberedProviderModel(chosenProvider);models();};q('modelSelect').onchange=()=>{chosenModel=q('modelSelect').value;persistBudgetModel(q('providerSelect').value,chosenModel);renderNativeVariants();saveNativeSelection();updateSend();};models();
  }
  refreshChoices=async function(preferredProvider='',force=false){
    if(!activeWorkspace)return;
    const workspaceId=activeWorkspace.id,stamp=++discovery,started=performance.now();
    const current=()=>stamp===discovery&&activeWorkspace?.id===workspaceId;
    runtimeReady=false;updateSend();
    const cached=window.workspaceRuntime.peek(workspaceId),cachedAgents=window.workspaceRuntime.peekAgents(workspaceId);
    if(cached)renderProviders(cached,preferredProvider);if(cachedAgents)renderAgents(cachedAgents);
    q('runtimeStatus').textContent=cached?tr('Refreshing Pi…','جارٍ تحديث Pi…'):tr('Starting Pi…','جارٍ بدء Pi…');
    const agentsJob=window.workspaceRuntime.loadAgents(workspaceId).then(snapshot=>{
      if(!current())return;renderAgents(snapshot);
      performance.measure('Pi agents populated '+workspaceId,{start:started,end:performance.now()});
    }).catch(error=>{if(current()){agentsReady=false;agent.title=error.message;updateSend();}});
    const providersJob=window.workspaceRuntime.load(workspaceId,{force}).then(snapshot=>{
      if(!current())return;
      runtimeReady=snapshot.health?.healthy===true&&snapshot.providers!==null;
      renderProviders(snapshot,preferredProvider);renderAgents(snapshot);
      q('runtimeStatus').textContent=['Pi',snapshot.version,snapshot.status].filter(Boolean).join(' · ').replace('Pi · ','Pi · ');
      for(const error of Object.values(snapshot.errors||{}))toast(error.detail);
      performance.measure('Pi providers populated '+workspaceId,{start:started,end:performance.now()});
    }).catch(error=>{if(current()){runtimeReady=false;q('runtimeStatus').textContent=error.message;updateSend();toast(error.message);}});
    await Promise.allSettled([agentsJob,providersJob]);
  }
  async function models(){
    const stamp=++modelRequest,workspaceId=activeWorkspace?.id,selected=providers.find(p=>p.id===q('providerSelect').value);
    const current=()=>stamp===modelRequest&&activeWorkspace?.id===workspaceId&&q('providerSelect').value===selected?.id;
    modelsReady=false;retryModels.hidden=true;
    const render=rows=>{
      const hidden=readChatVisibility(currentUser?.id);
      rows=rows.filter(m=>(m.visible!==false||m.id===chosenModel)&&
        !hidden.has(modelVisibilityId(selected?.id,m.id)))
        .sort((a,b)=>String(a.name||a.id).localeCompare(String(b.name||b.id)));
      q('modelSelect').replaceChildren(new Option(tr('Model','النموذج'),''));
      for(const model of rows){
        const {input,output}=model.cost||{};
        const paid=[input,output].some(price=>typeof price==='number'&&price>0);
        const free=input===0&&output===0&&
          (selected?.id!=='openrouter'||model.id.endsWith(':free'));
        const price=paid?tr('Paid list price','سعر مدرج مدفوع'):
          free?tr('$0 list price','سعر مدرج $0'):tr('Price unknown','السعر غير معروف');
        const option=new Option((model.name||model.id)+' · '+price,model.id);
        option.disabled=model.allowed===false;
        option.title=tr('Pi model · remaining credits not confirmed','نموذج Pi · الرصيد المتبقي غير مؤكد');
        q('modelSelect').add(option);
      }
      const preferred=chosenModel||selected?.default_model||'';
      q('modelSelect').value=rows.some(m=>m.id===preferred&&m.allowed!==false)?preferred:'';
    };
    render(selected&&workspaceId?window.workspaceRuntime.peekModels(workspaceId,selected.id)?.models||[]:[]);updateSend();
    if(!runtimeReady||!selected||selected.allowed===false)return;
    if(!selected.connected){
      // Browse the saved Pi catalog without requiring credentials. These
      // options are explicitly disabled until a verified connection exists.
      try{
        const data=await api('/api/workspaces/'+encodeURIComponent(workspaceId)+
          '/providers/'+encodeURIComponent(selected.id)+'/models');
        if(!current())return;
        render(Object.entries(data.models||{}).map(([id,m])=>({
          ...m,id,allowed:false,visible:true
        })));
        q('modelSelect').title=tr('Connect a verified provider key to run these Pi models.',
          'تحتاج إلى ربط مفتاح موثق لدى المزوّد لتشغيل هذه النماذج.');
        updateSend();
      }catch(error){if(current())q('modelSelect').title=error.message;}
      return;
    }
    if(q('modelSelect').options.length===1)q('modelSelect').options[0].textContent=tr('Loading models…','جارٍ تحميل النماذج…');
    try{
      const data=await window.workspaceRuntime.loadModels(workspaceId,selected.id);
      if(!current())return;render(data.models);modelsReady=data.allowed!==false&&data.connected===true;
      chosenModel=q('modelSelect').value;
      q('modelSelect').title=tr('Pi model · available credits are not confirmed until Pi processes a request','نموذج Pi · لا يُؤكد توفر الرصيد حتى يعالج Pi طلبًا');
      renderNativeVariants();updateSend();
    }catch(error){if(current()){q('modelSelect').title=error.message;q('modelSelect').options[0].textContent=tr('Could not load models','تعذر تحميل النماذج');retryModels.hidden=false;updateSend();toast(error.message);}}
  }
  window.refreshWorkspaceChoices=async(preferredProvider='',force=true)=>{if(activeWorkspace&&force)window.workspaceRuntime.invalidate(activeWorkspace.id);return refreshChoices(preferredProvider,force);};
  window.addEventListener('account-provider-changed',event=>{if(currentUser?.id===event.detail.owner&&activeWorkspace&&!sending&&!pendingSubmission)window.refreshWorkspaceChoices(chosenProvider,false).catch(()=>{});});
  let providerCheckPending=false,lastNativePolicyCheck=0,lastNativeCatalogSignature=null;
  setInterval(async()=>{
    if(providerCheckPending||document.hidden||!currentUser||!activeWorkspace||sending||pendingSubmission||!q('workspacePage').classList.contains('active'))return;
    const id=activeWorkspace.id,owner=currentUser.id,previous=window.workspaceRuntime.peek(id);
    providerCheckPending=true;
    try{
      if(window.nativeSession?.active()){
        if(Date.now()-lastNativePolicyCheck<30000)return;
        lastNativePolicyCheck=Date.now();
        const state=await api('/api/opencode/catalog/providers?connected_only=true&include_connected_models=true');
        if(currentUser?.id===owner&&activeWorkspace?.id===id){
          showBudgetModes(state.budget_modes);
          const signature=JSON.stringify([owner,id,(state.all||[]).map(p=>[p.id,Object.keys(p.models||{}).sort(),p.platform_models])]);
          if(signature!==lastNativeCatalogSignature){lastNativeCatalogSignature=signature;await window.refreshWorkspaceChoices(chosenProvider,true);}
        }
        return;
      }
      if(!previous){await window.refreshWorkspaceChoices(chosenProvider,true);return;}
      const state=await api('/api/workspaces/'+encodeURIComponent(id)+'/runtime/state');
      if(currentUser?.id===owner&&activeWorkspace?.id===id&&(state.policy_revision!==previous.policy_revision||state.revision!==previous.revision||state.generation!==previous.generation))await window.refreshWorkspaceChoices(chosenProvider,true);
    }catch(error){}finally{providerCheckPending=false;}
  },10000);
  openWorkspace=async function(project,workspace,{navigate=true}={}){
    if(admin()){await page('adminPage');return;}
    if(sending||pendingSubmission)throw new Error(tr('Confirm or cancel the pending submission before switching workspaces.','تحقق من الطلب المعلّق أو ألغِه قبل تغيير مساحة العمل.'));
    if(!await usableWorkspace(workspace)){toast(tr('Project files are unavailable. Create or open another project.','ملفات المشروع غير متاحة. أنشئ مشروعًا أو افتح مشروعًا آخر.'));if(navigate)await page('workspaceHomePage');return;}
    saveNativeDraft();window.closeNativeFile?.();if(activeWorkspace?.id!==workspace.id){clearAttachments();storageData=null;storageChip.textContent='';}detailLoads.delete(workspace.id);stopEvents();workspaceSelectionRevision++;activeProject=project;activeWorkspace=workspace;activeSession=null;restoreNativeDraft();window.resetWorkspaceQueue?.();window.resetWorkspaceQuestions?.();window.refreshWorkspaceTodos?.(true);retrySubmission.hidden=true;submissionStatus.textContent='';capabilityView.open=false;capabilityWorkspace='';capabilityBody.replaceChildren();activityStage.textContent=activitySummary.textContent='';try{if(currentUser?.role!=='guest')localStorage.setItem('og-workspace',workspace.id);}catch(error){}
    discovery++;modelRequest++;chatProviderSnapshot=null;chosenAgent=chosenProvider=chosenModel='';providers=[];runtimeReady=agentsReady=modelsReady=false;retryModels.hidden=true;q('providerSelect').replaceChildren(new Option(tr('Loading providers…','جارٍ تحميل المزوّدات…'),''));q('modelSelect').replaceChildren(new Option(tr('Model','النموذج'),''));events.replaceChildren();changesStamp++;changedFiles.replaceChildren();diffView.textContent='';clearPreview();previewStatus.textContent=tr('Select Start to check this project’s preview availability.','اختر التشغيل للتحقق من توفر معاينة هذا المشروع.');previewPath.hidden=false;filesTree.replaceChildren();filesStatus.textContent=tr('Loading files…','جارٍ تحميل الملفات…');
    q('stopAgent').disabled=true;q('workspaceRepo').textContent=project.repository||project.name;q('workspaceBranch').textContent=project.branch||'—';gitState.textContent=project.source_type==='github'?tr('GitHub: checking…','GitHub: جارٍ التحقق…'):tr('Local project · stored on Gateway','مشروع محلي · محفوظ في Gateway');
    renderWorkspaceEmpty();q('promptInput').value=pendingIdea;window.resizeWorkspaceComposer?.();pendingIdea='';agent.hidden=false;agent.replaceChildren(new Option(tr('Pi default','افتراضي Pi'),''));updateSend();
    if(!navigate){
      syncWorkspacePolling();
      // Conversation navigation keeps the page mounted. Restart discovery for
      // this workspace after resetting its choices; no page() re-entry needed.
      if(q('workspacePage').classList.contains('active'))refreshChoices().catch(error=>toast(error.message));
      return;
    }
    await page('workspacePage');
    window.authSession?.workspaceOpened();

  };
  async function refreshSessionStatus(){
    if(!activeSession)return;const sessionId=activeSession.id,workspaceId=activeWorkspace?.id,owner=currentUser?.id;
    if(statusPending?.sessionId===sessionId)return statusPending.promise;
    const promise=(async()=>{const row=await api('/api/sessions/'+sessionId);if(activeSession?.id!==sessionId||activeWorkspace?.id!==workspaceId||currentUser?.id!==owner)return;
      activeSession={...activeSession,...row};q('runtimeStatus').textContent=row.status;if(['completed','failed','cancelled'].includes(row.execution_status))window.renderWorkspaceEventLine?.(row.execution_status);
      if(!pendingSubmission&&!['submitted','waiting_approval'].includes(row.execution_status)){
        try{sessionStorage.removeItem('og-submit:'+owner+':'+sessionId);}catch(error){}
      }
      sessionRows=sessionRows.map(s=>s.id===row.id?{...s,...row}:s);renderRuntimeSessions(sessionRows);updateSend();await refreshMessageQueue();return row;
    })();statusPending={sessionId,promise};try{return await promise;}finally{if(statusPending?.promise===promise)statusPending=null;}
  }
  window.refreshWorkspaceSessionStatus=refreshSessionStatus;
  let eventRefreshTimer=null;
  window.addEventListener('authentication-cleared',()=>{
    historyRevision++;
    if(drawer())closePane();window.resetWorkspaceQuestions?.();window.refreshWorkspaceTodos?.(true);window.refreshWorkspaceQueue?.();clearAttachments();clearTimeout(eventRefreshTimer);clearInterval(storageTimer);storageTimer=null;discovery++;modelRequest++;changesStamp++;
    pendingSubmission=null;sending=cancelRequested=false;sessionRows=[];providers=[];chosenAgent=chosenProvider=chosenModel='';
    budgetApproval=null;showBudgetModes(null);
    runtimeReady=agentsReady=modelsReady=workAccess=false;entitlement=null;workspaceDays.hidden=workspaceAccess.hidden=true;workspaceDays.textContent='';workspaceAccess.replaceChildren();homeAccess.replaceChildren();retrySubmission.hidden=retryModels.hidden=true;
    storageData=null;submissionStatus.textContent=storageChip.textContent=activityStage.textContent=activitySummary.textContent='';
    capabilityView.open=false;capabilityWorkspace='';capabilityBody.replaceChildren();changedFiles.replaceChildren();diffView.textContent='';frame.srcdoc='';frame.hidden=true;approvalsList.replaceChildren();detailLoads.clear();updateSend();
  });
  window.addEventListener('workspace-execution-event',event=>{
    if(activeSession?.id!==event.detail.sessionId)return;
    const sessionId=event.detail.sessionId;clearTimeout(eventRefreshTimer);eventRefreshTimer=setTimeout(()=>{if(activeSession?.id!==sessionId)return;refreshSessionStatus().then(row=>{if(!row||activeSession?.id!==row.id)return;refreshMessages().catch(()=>{});if(['failed','completed','cancelled'].includes(row.execution_status)&&!shell.classList.contains('sessions-collapsed'))refreshGit().catch(error=>toast(error.message));}).catch(error=>toast(error.message));},50);
  });
  const originalSession=selectSession;selectSession=async function(session){
    if(sending||pendingSubmission){toast(tr('Finish or confirm the pending submission before changing sessions.','أكمل أو تحقق من الطلب المعلّق قبل تغيير الجلسة.'));return;}
    // Restored sessions can arrive before background access initialization.
    // Resolve access for this selection without delaying the page shell.
    if(!workAccess)await refreshEntitlement();
    if(!workAccess){toast(tr('Subscribe to resume this conversation.','اشترك لاستئناف هذه المحادثة.'));return;}
    saveNativeDraft();window.resetWorkspaceQueue?.();activityStage.textContent=activitySummary.textContent='';await originalSession(session);if(activeSession?.id!==session.id)return;
    if(window.nativeSession?.active()){restoreNativeDraft();const selected=window.nativeSession.selection(session.id);const saved=savedBudgetModel();chosenProvider=saved?.providerID||selected?.providerID||activeSession.model?.providerID||'';chosenModel=saved?.modelID||selected?.modelID||activeSession.model?.id||'';chosenAgent='';await refreshChoices(chosenProvider);}
    if(drawer())closePane();
    sessionRows=sessionRows.map(row=>row.id===session.id?{...row,...activeSession}:row);
    let saved=null;try{saved=JSON.parse(sessionStorage.getItem('og-submit:'+currentUser.id+':'+session.id)||'null');}catch(error){}
    if(saved?.request_id){pendingSubmission={...saved,owner:currentUser.id,workspaceId:activeWorkspace.id,sessionId:session.id,recovered:true};retrySubmission.hidden=false;submissionStatus.textContent=tr('Checking the previous submission; it will not be resent automatically.','جارٍ التحقق من الطلب السابق؛ لن يُعاد إرساله تلقائيًا.');await submitPending();}
    renderRuntimeSessions(sessionRows);updateSend();window.refreshWorkspaceQueue?.();if(!shell.classList.contains('sessions-collapsed'))loadChanges();loadApprovals().catch(()=>{});
  };
  async function createSession({checked=false,title:conversationTitle=''}={}){
    if(sessionCreating)return sessionCreating;
    if(!activeWorkspace)return;
    if(!window.nativeSession?.active()&&(sending||pendingSubmission||sessionRows.some(s=>s.workspace_id===activeWorkspace.id&&['submitted','waiting_approval'].includes(s.execution_status))))throw new Error(tr('Finish or stop running work before creating another conversation.','أكمل التنفيذ الجاري أو أوقفه قبل إنشاء محادثة أخرى.'));
    saveNativeDraft();const workspaceId=activeWorkspace.id,owner=currentUser?.id;
    const promise=(async()=>{if(!checked)await refreshEntitlement();if(!workAccess||activeWorkspace?.id!==workspaceId||currentUser?.id!==owner)return;
      const title=activeProject?.name||'Project';
      const row=await api('/api/workspaces/'+workspaceId+'/sessions',{method:'POST',body:JSON.stringify({title})});
      if(activeWorkspace?.id!==workspaceId||currentUser?.id!==owner)return;
      // Creation already opens the session server-side. Select once, without a
      // second creation or an auto-restore/open race during list refresh.
      await originalSession(row);if(window.nativeSession?.active()){if(sending)nativeDraftContext=nativeDraftKey();else restoreNativeDraft();}await refreshSessions();return activeSession;
    })();sessionCreating=promise;updateSend();try{return await promise;}finally{if(sessionCreating===promise)sessionCreating=null;updateSend();}
  }



  // Separate the submitted text from the next draft before any network wait.
  // Input revisions protect even an identical new draft (or deliberate deletion).
  let composerDraftRevision=0;
  let nativeDraftContext='';
  const nativeDraftKey=()=>currentUser&&currentUser.role!=='guest'&&activeWorkspace?'og-native-draft:'+currentUser.id+':'+activeWorkspace.id+':'+(activeSession?.id||'new'):'';
  function saveNativeDraft(){if(!window.nativeSession?.active()||!nativeDraftContext)return;try{localStorage.setItem(nativeDraftContext,JSON.stringify({text:q('promptInput').value,attachments:attachments.filter(a=>a.path&&!a.error&&!a.cancelled&&!a.nativeInline).map(({name,path,size,type,temporary,id})=>({name,path,size,type,temporary,id}))}));}catch{}}
  function restoreNativeDraft(){if(!window.nativeSession?.active())return;const key=nativeDraftKey();if(key===nativeDraftContext)return;nativeDraftContext=key;let value=null;try{value=JSON.parse(localStorage.getItem(key)||'null');}catch{}q('promptInput').value=value?.text||'';clearAttachments();attachments=Array.isArray(value?.attachments)?value.attachments.map(item=>({...item,owner:currentUser?.id,workspaceId:activeWorkspace?.id,state:'ready'})):[];composerDraftRevision++;window.resizeWorkspaceComposer?.();renderAttachments();

  }
  q('promptInput').addEventListener('input',()=>{clearBudgetChoice();composerDraftRevision++;saveNativeDraft();updateSend();});
  window.addEventListener('beforeunload',saveNativeDraft);
  window.addEventListener('pagehide',()=>window.discardTemporaryPiAttachments?.());
  window.addEventListener('authentication-cleared',()=>{nativeDraftContext='';});
  function takeComposerDraft(isCurrent){
    const input=q('promptInput'),value=input.value,revision=composerDraftRevision,storageContext=nativeDraftContext;
    let confirmed=false,restored=false;
    input.value='';window.resizeWorkspaceComposer?.();
    return {
      restore(){
        if(!confirmed&&!restored&&isCurrent()&&composerDraftRevision===revision&&input.value===''){
          input.value=value;restored=true;window.resizeWorkspaceComposer?.();
        }
      },
      confirm(){
        confirmed=true;
        if(window.nativeSession?.active()&&storageContext&&storageContext!==nativeDraftContext){try{const stored=JSON.parse(localStorage.getItem(storageContext)||'null');if(stored?.text===value)localStorage.removeItem(storageContext);}catch{}}
        if(restored&&isCurrent()&&composerDraftRevision===revision&&input.value===value){
          input.value='';window.resizeWorkspaceComposer?.();
        }saveNativeDraft();
      }
    };
  }

  const queueView=document.createElement('details');queueView.className='composer-message-queue';queueView.hidden=true;queueView.setAttribute('aria-label',tr('Queued messages','الرسائل المنتظرة'));attachmentList.before(queueView);
  let queuePolling=false;
  const queueCurrent=(owner,id)=>currentUser?.id===owner&&activeSession?.id===id;
  async function refreshMessageQueue(){
    if(window.nativeSession?.active()){
      if(queuePolling)return;
      const owner=currentUser?.id,id=activeSession?.id,revision=++queueRevision;
      if(!id){queueCount=0;queueView.hidden=true;return;}
      queuePolling=true;
      try{
        const data=await api('/api/sessions/'+id+'/queue');
        if(revision!==queueRevision||!queueCurrent(owner,id))return;
        const entries=[
          ...(data.steering||[]).map(text=>({text,mode:'steer'})),
          ...(data.followUps||[]).map(text=>({text,mode:'followUp'}))
        ];
        queueCount=Number.isInteger(data.pending)&&data.pending>=0?data.pending:entries.length;
        queueView.replaceChildren();
        queueView.hidden=!queueCount;
        if(queueCount){
          queueView.append(textElement('summary',tr('Pi queue · ','طابور Pi · ')+queueCount));
          queueView.open=true;
          queueView.append(textElement('small',data.running?
            tr('Native Pi is running. Queued messages are not complete until their own replies arrive.',
              'Pi يعمل الآن. لا تعتبر الرسائل المنتظرة مكتملة حتى يصل رد كل رسالة.'):
            tr('Messages remain queued but no run is active. Review or recover this conversation; do not resend duplicate prompts.',
              'توجد رسائل في الطابور دون تشغيل نشط. راجع المحادثة أو استعدها، ولا تكرر إرسال الطلبات.')));
          for(const item of entries.slice(0,Math.min(queueCount,10))){
            const line=textElement('div','','queued-message');
            line.append(textElement('p',String(item.text).slice(0,360)),
              textElement('small',item.mode==='steer'?
                tr('Next turn','الدور التالي'):tr('Waiting','بانتظار التنفيذ')));
            queueView.append(line);
          }
        }
        updateSend();
      }catch(error){if(queueCurrent(owner,id))submissionStatus.textContent=error.message;}
      finally{queuePolling=false;}
      return;
    }
    if(queuePolling)return;
    const owner=currentUser?.id,id=activeSession?.id,revision=++queueRevision;
    if(!id){queueCount=0;queueView.hidden=true;queueView.replaceChildren();queueSignature='';return;}
    queuePolling=true;
    try{
      const data=await api('/api/sessions/'+id+'/queue');
      if(revision!==queueRevision||!queueCurrent(owner,id))return;
      queueCount=(data.items||[]).filter(item=>item.state!=='failed').length;
      const signature=JSON.stringify([owner,id,lang,data]);
      if(signature!==queueSignature){
        const open=queueSignature&&queueView.open;queueView.replaceChildren();queueView.open=Boolean(open);queueView.hidden=!data.items?.length;
        queueView.append(textElement('summary',tr('Queued messages: ','الرسائل المنتظرة: ')+queueCount));
        queueView.append(textElement('small',data.paused?tr('Paused after stop/failure. Resume explicitly when ready.','الطابور متوقف بعد الإيقاف أو الفشل. استأنفه عندما تكون جاهزًا.'):tr('Runs in order after the current task. Pending approvals still block execution.','تُنفّذ بالترتيب بعد المهمة الحالية، مع انتظار الموافقات المطلوبة.')));
        for(const item of data.items||[]){
          const row=textElement('div','','queued-message'),text=textElement('p',item.text);row.append(text);
          const label=item.state==='failed'?tr('Not dispatched; review and resend.','تعذر الإرسال؛ راجع الرسالة وأعد إرسالها.'):item.state==='claimed'?tr('Preparing submission…','جارٍ تجهيز الإرسال…'):tr('Waiting in queue','بانتظار التنفيذ');row.append(textElement('small',label));
          const remove=textElement('button',tr('Remove','إزالة'),'button ghost small');remove.type='button';remove.disabled=item.state==='claimed';
          remove.onclick=async()=>{if(!queueCurrent(owner,id)||remove.disabled)return;remove.disabled=true;try{await api('/api/sessions/'+id+'/queue/'+encodeURIComponent(item.request_id),{method:'DELETE'});queueSignature='';await refreshMessageQueue();}catch(error){if(queueCurrent(owner,id))toast(error.message);}finally{remove.disabled=false;}};row.append(remove);queueView.append(row);
        }
        if(data.paused&&queueCount){const resume=textElement('button',tr('Resume queued messages','استئناف الرسائل المنتظرة'),'button ghost small');resume.type='button';resume.onclick=async()=>{if(!queueCurrent(owner,id))return;resume.disabled=true;try{await api('/api/sessions/'+id+'/queue/dispatch',{method:'POST',body:JSON.stringify({resume:true})});await refreshSessionStatus();}catch(error){if(queueCurrent(owner,id))toast(error.message);}finally{resume.disabled=false;}};queueView.append(resume);}
        queueSignature=signature;
      }
      updateSend();
      if(queueCount&&activeSession.execution_status==='completed')await api('/api/sessions/'+id+'/queue/dispatch',{method:'POST',body:JSON.stringify({resume:false})});
    }catch(error){/* Keep known queue entries on discovery failure; never resend. */}finally{queuePolling=false;}
  }
  window.refreshWorkspaceQueue=refreshMessageQueue;
  window.resetWorkspaceQueue=()=>{queueRevision++;queueCount=0;queueSignature='';queueView.hidden=true;queueView.replaceChildren();};
  window.addEventListener('authentication-cleared',window.resetWorkspaceQueue);
  async function queueFollowup(payload,owner,id){
    if(queuing||!queueCurrent(owner,id))return;queuing=true;updateSend();
    const draft=takeComposerDraft(()=>queueCurrent(owner,id));
    try{
      // Persist only a digest + id for uncertain retries, never message text.
      const bytes=new TextEncoder().encode(JSON.stringify({...payload,request_id:null}));
      const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
      const key='og-queue:'+owner+':'+id;let previous=null;try{previous=JSON.parse(sessionStorage.getItem(key));}catch(error){}
      if(previous?.digest===digest)payload.request_id=previous.request_id;
      try{sessionStorage.setItem(key,JSON.stringify({digest,request_id:payload.request_id}));}catch(error){}
      if(!queueCurrent(owner,id))return;
      await api('/api/sessions/'+id+'/queue',{method:'POST',body:JSON.stringify(payload)});
      if(!queueCurrent(owner,id))return;
      try{sessionStorage.removeItem(key);}catch(error){}
      sentAttachments(payload);draft.confirm();
      submissionStatus.textContent=tr('Added to this conversation’s queue.','أُضيفت إلى طابور هذه المحادثة.');await refreshMessageQueue();
    }catch(error){if(queueCurrent(owner,id)){submissionStatus.textContent=error.message;toast(error.message);}}
    finally{draft.restore();queuing=false;updateSend();}
  }
  const submissionCurrent=p=>currentUser?.id===p.owner&&activeWorkspace?.id===p.workspaceId&&activeSession?.id===p.sessionId;
  let sendingPreview=null;
  function clearSendingPreview(){const preview=sendingPreview;sendingPreview=null;preview?.node.remove();}
  function keepSendingPreview(){
    if(!sendingPreview)return;
    if(currentUser?.id!==sendingPreview.owner||activeWorkspace?.id!==sendingPreview.workspaceId||(sendingPreview.sessionId&&activeSession?.id!==sendingPreview.sessionId)){clearSendingPreview();return;}
    // Pi's persisted message IDs are derived from its native history index,
    // not necessarily the client-supplied submission ID. Match only newly
    // rendered user records in this same session; never an older equal prompt.
    const normalize=value=>String(value||'').replace(/\r\n/g,'\n').trim();
    const delivered=[...q('agentFeed').querySelectorAll('.user-bubble[data-message-id]')].some(node=>{
      const id=node.dataset.messageId;
      if(sendingPreview.existingIds.has(id))return false;
      return id===sendingPreview.messageID||
        normalize(node.dataset.promptText)===normalize(sendingPreview.text);
    });
    if(delivered){clearSendingPreview();return;}
    if(!sendingPreview.node.isConnected)q('agentFeed').append(sendingPreview.node);
  }
  function showSendingPreview(prompt){
    clearSendingPreview();
    const feed=q('agentFeed');workspaceLatestControl(feed);feed.workspaceFollow.following=true;
    const node=textElement('article','','user-bubble sending-preview');
    const first=prompt.match(/\p{L}/u)?.[0]||'';
    node.dir=first?(/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(first)?'rtl':'ltr'):(lang==='ar'?'rtl':'ltr');
    node.dataset.promptDirection=node.dir;
    node.append(textElement('div',prompt,'message-content'));
    const status=textElement('small',tr('Sending…','جارٍ الإرسال…'),'sending-preview-status');status.setAttribute('role','status');node.append(status);
    sendingPreview={node,text:prompt,owner:currentUser.id,workspaceId:activeWorkspace.id,existingIds:new Set([...q('agentFeed').querySelectorAll('[data-message-id]')].map(row=>row.dataset.messageId))};keepSendingPreview();workspaceFollowLatest(feed);
  }
  // Session creation and SSE refreshes rebuild the feed while a POST is pending.
  // Keep one clearly unconfirmed preview without affecting request IDs/retries.
  new MutationObserver(()=>{keepSendingPreview();keepBudgetChoice();}).observe(q('agentFeed'),{childList:true});
  window.addEventListener('authentication-cleared',clearBudgetChoice);
  window.addEventListener('native-prompt-identified',event=>{
    if(sendingPreview&&sendingPreview.sessionId===event.detail?.sessionId){
      sendingPreview.messageID=event.detail.messageID;keepSendingPreview();
    }
  });
  window.addEventListener('authentication-cleared',clearSendingPreview);
  async function submitPending(){
    if(!pendingSubmission||sending)return;
    sending=true;updateSend();const pending=pendingSubmission;
    try{
      let result;
      try{result=await api('/api/sessions/'+pending.sessionId+'/submissions/'+pending.request_id);}catch(error){if(error.status!==404)throw error;if(pending.recovered)throw new Error(tr('Submission is not confirmed yet. Check again; no automatic resend occurred.','لم يتأكد الطلب بعد. تحقق مجددًا؛ لم تحدث إعادة إرسال تلقائية.'));}
      if(!result){if(!submissionCurrent(pending))return;result=await api('/api/sessions/'+pending.sessionId+'/messages',{method:'POST',body:JSON.stringify(pending.payload)});}
      if(!submissionCurrent(pending))return;
      sentAttachments(pending.payload);pendingSubmission=null;retrySubmission.hidden=true;submissionStatus.textContent=tr('Submission confirmed.','تم تأكيد الطلب.');
      pending.draft?.confirm();
      await refreshSessionStatus();await refreshMessages();
    }catch(error){if(submissionCurrent(pending)){retrySubmission.hidden=false;submissionStatus.textContent=error.message;toast(error.message);}}
    finally{sending=false;updateSend();}
  }
  window.workspaceSubmissionBlocked=()=>sending||queuing||Boolean(pendingSubmission)||
    (!window.nativeSession?.active()&&['submitted','waiting_approval'].includes(activeSession?.execution_status));
  // Continue is a plain follow-up in the existing Pi session, not a second
  // invocation of the agent's slash command. Re-applying that command can
  // consume the selection without generating an assistant reply.
  let choiceContinuation=false;
  // The inline Pi recommendation table uses the SAME existing composer submit.
  // Do not overwrite an unfinished user draft or include unrelated attachments.
  window.submitWorkspacePiChoice=async({owner,sessionId,text}={})=>{
    const error=(en,ar)=>({accepted:false,reason:tr(en,ar)});
    if(!window.nativeSession?.active()||!activeSession||
       String(activeSession.id)!==String(sessionId)||
       String(currentUser?.id)!==String(owner))
      return error('Return to the original Pi conversation before continuing.',
        'ارجع إلى محادثة Pi الأصلية قبل المتابعة.');
    if(!workAccess||sending||queuing||pendingSubmission||anotherProjectRunning)
      return error('Pi is not ready to receive this choice yet. Please retry.',
        'Pi ليس جاهزًا لاستقبال الاختيار الآن. حاول مجددًا.');
    if(window.nativeSession.blocked(sessionId))
      return error('Verify the previous Pi submission receipt before trying again.',
        'تحقق من استلام Pi للرسالة السابقة قبل إعادة المحاولة.');
    if(attachments.some(item=>!item.cancelled))
      return error('Send or remove the existing attachments first.',
        'أرسل المرفقات الحالية أو أزلها أولًا.');
    const input=q('promptInput'),form=q('promptForm');
    if(input.value.trim())
      return error('You have an unsent draft. Send or clear it before continuing.',
        'لديك مسودة غير مرسلة. أرسلها أو امسحها قبل المتابعة.');
    if(!String(text||'').trim()||String(text).length>5000||typeof form?.onsubmit!=='function')
      return error('This choice cannot be submitted. Please retry.',
        'تعذّر إرسال هذا الاختيار. حاول مجددًا.');
    if(q('sendMessage').disabled)
      return error('Select an available Pi provider and model, then retry.',
        'اختر مزوّد Pi ونموذجًا متاحًا ثم حاول مجددًا.');
    input.value=String(text);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    window.resizeWorkspaceComposer?.();
    // Invoke the existing submit handler and await the real Native Pi receipt.
    // Dispatch-only would falsely show "continued" even after an HTTP failure.
    try{
      choiceContinuation=true;
      let receipt;
      try{receipt=await form.onsubmit({preventDefault(){}});}
      finally{choiceContinuation=false;}
      if(receipt?.accepted===true&&!receipt?.handled)return receipt;
      if(receipt?.handled){
        return {accepted:false,handled:true,reason:tr(
          'The Pi command intercepted the choice without starting a model response. Select regular Pi chat and continue; nothing was resent.',
          'اعترض أمر Pi الاختيار دون بدء رد من النموذج. اختر محادثة Pi العادية ثم تابع؛ لم تُعَد الرسالة تلقائيًا.')};
      }
      const uncertain=Boolean(window.nativeSession?.blocked(sessionId));
      if(!uncertain&&input.value===text){
        input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));
      }
      return {accepted:false,uncertain,
        reason:receipt?.reason||submissionStatus.textContent||
          tr('Pi has not confirmed the choice. Please retry.','لم يؤكد Pi استلام الاختيار؛ حاول مجددًا.')};
    }catch(cause){
      return {accepted:false,uncertain:Boolean(window.nativeSession?.blocked(sessionId)),
        reason:cause?.message||tr('Pi submission failed.','تعذّر إرسال الاختيار إلى Pi.')};
    }
  };
  // Explicit Todo continuation goes through normal submission and budget
  // consent. Never overwrite unrelated drafts, include attachments or retry.
  window.submitPendingPiTodos=async({owner,sessionId,text}={})=>{
    const valid=()=>currentUser?.id===owner&&activeSession?.id===sessionId;
    if(!valid()||!window.nativeSession?.active()||!workAccess||sending||queuing||pendingSubmission||anotherProjectRunning||window.nativeSession.blocked(sessionId))
      throw Error(tr('Pi is not ready; check the previous request first.','Pi غير جاهز؛ تحقق من الطلب السابق أولاً.'));
    if(attachments.some(item=>!item.cancelled))throw Error(tr('Send or remove the existing attachments first.','أرسل المرفقات الحالية أو أزلها أولاً.'));
    const input=q('promptInput'),form=q('promptForm');
    if(input.value.trim()&&input.value.trim()!==text.trim())throw Error(tr('Send or clear your existing draft first.','أرسل مسودتك الحالية أو امسحها أولاً.'));
    if(!text.trim()||typeof form?.onsubmit!=='function'||!runtimeReady||!modelsReady||!q('providerSelect').value||!q('modelSelect').value)
      throw Error(tr('Select an available model before continuing.','اختر نموذجاً متاحاً قبل الاستكمال.'));
    input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));window.resizeWorkspaceComposer?.();
    if(!valid())return;
    return await form.onsubmit({preventDefault(){}});
  };
  q('promptForm').onsubmit=async event=>{
    event.preventDefault();if(sending||queuing||pendingSubmission)return;
    if(anotherProjectRunning){
      submissionStatus.textContent=executionLockBanner.textContent;
      return;
    }
    if(!activeProject||!activeWorkspace||activeWorkspace.project_id!==activeProject.id){
      submissionStatus.textContent=tr('Select an existing project before chatting with Pi.','اختر مشروعًا موجودًا قبل الدردشة مع Pi.');
      await window.promptProjectChoice?.();return;
    }
    if(attachmentBatch||attachments.some(a=>!a.cancelled&&(!a.path||a.error))){submissionStatus.textContent=tr('Wait for uploads or remove failed attachments before sending.','انتظر الرفع أو أزل المرفقات التي فشل رفعها قبل الإرسال.');return;}
    const stageConsent=budgetApproval;budgetApproval=null;
    const typedPrompt=q('promptInput').value.trim(),prompt=typedPrompt|| (attachments.some(a=>a.path&&!a.cancelled&&!a.error)?tr('Inspect the attached files with your actual Pi tools. Describe what you can verify, or explain clearly when the selected model or tools cannot read them. Do not guess file contents.','افحص المرفقات باستخدام أدوات Pi الفعلية، واشرح ما تأكدت منه أو وضح صراحةً إذا لم يستطع النموذج أو الأدوات قراءة الملفات. لا تخمن محتواها.'):'');const provider=stageConsent?.providerID??q('providerSelect').value,model=stageConsent?.modelID??q('modelSelect').value,selectedAgent='',workspaceId=activeWorkspace.id,owner=currentUser?.id;
    if(!prompt)return;
    if(!stageConsent&&!event.budgetChoiceConfirmed&&!choiceContinuation&&typedPrompt&&window.nativeSession?.active()){
      const preference=budgetPreference();
      if(preference===null&&(budgetModes.analysis||budgetModes.execution)){offerBudgetPreference();return;}
      if(preference===true&&(budgetModes.analysis||budgetModes.execution)){showBudgetChoice(prompt);return;}
    }
    if(!runtimeReady||(!stageConsent&&!modelsReady)||!provider||!model){toast(tr('Connect a provider and select a model before sending.','اربط مزوّدًا واختر نموذجًا قبل الإرسال.'));return;}
    if(stageConsent&&(!window.nativeSession?.active()||stageConsent.owner!==owner||
       stageConsent.workspaceId!==workspaceId||stageConsent.sessionId!==activeSession?.id||
       stageConsent.text!==typedPrompt)){
      submissionStatus.textContent=tr('The approved request changed. Review the estimate again.',
        'تغيّر الطلب الموافق عليه. راجع التقدير مجددًا.');
      return;
    }
    clearBudgetChoice();
    if(window.nativeSession?.active()){
      // A second prompt is added through Pi's own followUp queue and never
      // cancels the active task. Other projects are blocked on the Pi server.
      const draft=takeComposerDraft(()=>currentUser?.id===owner&&activeWorkspace?.id===workspaceId);sending=true;updateSend();
      // Immediate visual receipt; no Python entitlement round-trip per Pi prompt.
      showSendingPreview(prompt);
      delete submissionStatus.dataset.piProviderError;
      submissionStatus.textContent=tr('Sending directly to Pi…','جارٍ الإرسال مباشرة إلى Pi…');
      try{if(!workAccess){clearSendingPreview();return;}if(!activeSession)await createSession({checked:true});
        if(currentUser?.id!==owner||activeWorkspace?.id!==workspaceId||!activeSession)return;
        const sessionId=activeSession.id,nativeFiles=attachments.filter(a=>!a.cancelled).map(a=>({path:a.path,mime:a.type,url:a.url,name:a.name}));
        if(sendingPreview)sendingPreview.sessionId=sessionId;
        const receipt=await window.nativeSession.send(sessionId,{
          text:prompt,providerID:provider,modelID:model,agent:selectedAgent,
          variant:stageConsent?undefined:nativeVariant.value||undefined,files:nativeFiles,
          ...(stageConsent?{budget:{
               mode:stageConsent.mode,approved:true,
               estimatedInput:stageConsent.estimatedInput,estimatedOutput:stageConsent.estimatedOutput,
               approvalId:stageConsent.approvalId,approvedAt:stageConsent.approvedAt,planId:stageConsent.planId,
               inventoryFingerprint:stageConsent.inventoryFingerprint,reusePlanScope:stageConsent.reusePlanScope
             }}:{})
        });
        if(receipt?.handled){
          clearSendingPreview();
          // Pi did not create a model turn. Keep the unsent text and attached
          // files available instead of falsely consuming the user's draft.
          submissionStatus.textContent=tr(
            'The selected Pi command handled the input without starting a model reply. Your draft is preserved. Select normal Pi chat to send it to the model.',
            'عالج أمر Pi المحدد الإدخال دون بدء رد من النموذج. بقيت مسودتك محفوظة. اختر محادثة Pi العادية لإرسالها إلى النموذج.');
          return {accepted:true,handled:true,queued:false};
        }
        sentAttachments({attachments:nativeFiles});draft.confirm();
        if(receipt?.queued){
          submissionStatus.textContent=tr('Added to Pi queue ('+receipt.pending+' pending).',
            'أُضيفت الرسالة إلى طابور Pi ('+receipt.pending+' منتظرة).');
          clearSendingPreview();
          await refreshMessageQueue();
          return {accepted:true,queued:true};
        }
        if(sendingPreview){const note=sendingPreview.node.querySelector('.sending-preview-status');if(note)note.textContent=tr('Received by Pi','استلمها Pi');}
        // Retain the optimistic prompt until its real message ID is rendered.
        // Do not block further chat or replay the accepted submission.
        if(receipt?.messageID)void window.nativeSession.synchronizeReceipt(sessionId,receipt.messageID,sendingPreview?.text,[...(sendingPreview?.existingIds||[])]);
        if(!receipt?.settled&&!submissionStatus.dataset.piProviderError&&
           submissionStatus.textContent===tr('Sending directly to Pi…','جارٍ الإرسال مباشرة إلى Pi…')){
          submissionStatus.textContent=piLiveActivity.hidden?
            tr('Pi received the request; awaiting provider response.','استلم Pi الطلب؛ جارٍ انتظار رد المزوّد.'):'';
        }
        if(receipt?.unavailableImages&&!submissionStatus.dataset.piProviderError)submissionStatus.textContent=tr(
          'Pi received the message. The selected model cannot read the attached images.',
          'استلم Pi الرسالة. النموذج المختار لا يستطيع قراءة الصور المرفقة.');
        // Pi SSE owns reply presentation. The same Pi session now continues.
        return {accepted:true,queued:false};
      }catch(error){clearSendingPreview();toast(error.message);if(!submissionStatus.dataset.piProviderError)submissionStatus.textContent=error.message;
        return {accepted:false,reason:error.message,uncertain:Boolean(window.nativeSession?.blocked(activeSession?.id))};
      }finally{draft.restore();sending=false;if(!q('workspacePage').classList.contains('active'))window.discardTemporaryPiAttachments?.();updateSend();}return;
    }
    // LIVE must not silently fall back to the legacy Python AI queue if Native is unavailable.
    if(location.hostname==='opencode-gateway.codes'&&!window.nativeSession?.active()){
      submissionStatus.textContent=tr('Pi Native is unavailable. Nothing was sent.','اتصال Pi الأصلي غير متاح. لم تُرسل الرسالة.');
      toast(submissionStatus.textContent);
      return;
    }
    if(activeSession&&(['submitted','waiting_approval'].includes(activeSession.execution_status)||queueCount)){
      await queueFollowup({request_id:crypto.randomUUID(),text:prompt,provider_id:provider,model_id:model,attachments:attachments.filter(a=>!a.cancelled).map(item=>({path:item.path})),response_language:lang,...(selectedAgent?{agent_id:selectedAgent}:{})},owner,activeSession.id);return;
    }
    // Synchronous lock precedes entitlement, creation, runtime and network waits.
    const draft=takeComposerDraft(()=>currentUser?.id===owner&&activeWorkspace?.id===workspaceId);
    sending=true;cancelRequested=false;updateSend();submissionStatus.textContent=tr('Submitting…','جارٍ الإرسال…');showSendingPreview(prompt);
    try{
      await refreshEntitlement();if(!workAccess||cancelRequested||activeWorkspace?.id!==workspaceId||currentUser?.id!==owner)return;
      if(!activeSession)await createSession({checked:true});
      if(!activeSession||cancelRequested||activeWorkspace?.id!==workspaceId||currentUser?.id!==owner)return;
      const requestId=crypto.randomUUID(),sessionId=activeSession.id;if(sendingPreview)sendingPreview.sessionId=sessionId;
      const payload={request_id:requestId,text:prompt,provider_id:provider,model_id:model,attachments:attachments.filter(a=>!a.cancelled).map(a=>({path:a.path})),response_language:lang,...(selectedAgent?{agent_id:selectedAgent}:{})};
      const pending={request_id:requestId,sessionId,workspaceId,owner,payload,draft};pendingSubmission=pending;
      try{sessionStorage.setItem('og-submit:'+owner+':'+sessionId,JSON.stringify({request_id:requestId}));}catch(error){}
      const result=await api('/api/sessions/'+sessionId+'/messages',{method:'POST',body:JSON.stringify(payload)});
      if(!submissionCurrent(pending))return;
      clearSendingPreview();
      sentAttachments(payload);pendingSubmission=null;retrySubmission.hidden=true;activeSession.execution_status=result.status;updateSend();
      draft.confirm();submissionStatus.textContent=tr('Submission confirmed.','تم تأكيد الطلب.');
      await refreshSessionStatus();await refreshMessages();
    }catch(error){
      if(activeWorkspace?.id===workspaceId&&currentUser?.id===owner){
        if(pendingSubmission&&error.status>=400&&error.status<500&&error.status!==408){
          // A definitive rejection did not dispatch this submission. Retain
          // uncertain transport/server outcomes, but let rejected input be fixed.
          try{sessionStorage.removeItem('og-submit:'+owner+':'+pendingSubmission.sessionId);}catch(storageError){}
          pendingSubmission=null;retrySubmission.hidden=true;await refreshSessionStatus().catch(()=>{});
        }
        // A missing response is an uncertain result. Keep the same request ID;
        // checking/retrying this receipt cannot create a second runtime message.
        if(pendingSubmission){retrySubmission.hidden=false;submissionStatus.textContent=tr('Submission result is uncertain. Check or retry this same request.','نتيجة الإرسال غير مؤكدة. تحقق أو أعد هذا الطلب نفسه.');}
        else submissionStatus.textContent=error.message;toast(error.message);
      }
    }finally{draft.restore();clearSendingPreview();sending=false;cancelRequested=false;updateSend();}
  };
  q('stopAgent').onclick=async()=>{
    if(cancelRequested)return;cancelRequested=true;updateSend();
    try{
      if(pendingSubmission){await api('/api/sessions/'+pendingSubmission.sessionId+'/submissions/'+pendingSubmission.request_id);}
      if(activeSession){await api('/api/sessions/'+activeSession.id+'/stop',{method:'POST'});pendingSubmission=null;retrySubmission.hidden=true;await refreshSessionStatus();await refreshMessages();submissionStatus.textContent=tr('Execution cancelled. Completed actions and files are preserved.','أُلغي التنفيذ. تبقى الإجراءات المكتملة والملفات محفوظة.');}
    }catch(error){cancelRequested=false;toast(error.message);}finally{if(!sending)cancelRequested=false;updateSend();}
  };
  async function openRepositoryPicker(onReady=null){
    const dialog=document.createElement('dialog');dialog.className='workspace-repository-dialog';dialog.setAttribute('aria-label',tr('GitHub repository and branch','مستودع وفرع GitHub'));
    const close=btn('repositoryClose','Close','إغلاق',()=>dialog.close()),feedback=textElement('p',tr('Loading authorized repositories…','جارٍ تحميل المستودعات المصرّح بها…'),'api-message');feedback.setAttribute('role','status');
    dialog.append(title('GitHub repository / branch','مستودع GitHub / الفرع'),close,text('p','Your repository stays in GitHub. Pi works on a server-side working copy. Commit and push are separate explicit actions.','يبقى المستودع في GitHub. يعمل Pi على نسخة عمل بالخادم. Commit وPush إجراءان منفصلان باختيارك.'),feedback);
    document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}});dialog.showModal();
    try{
      const state=await api('/api/github/status');if(!dialog.open)return;
      if(!state.connected){feedback.textContent=tr('Connect GitHub in Settings first.','اربط GitHub من الإعدادات أولًا.');dialog.append(btn('repositoryConnect','Settings · GitHub','الإعدادات · GitHub',()=>{dialog.close();openConnections('github');}));return;}
      const repos=await api('/api/github/repositories');if(!dialog.open)return;
      if(!Array.isArray(repos))throw new Error(tr('Invalid repository response.','استجابة المستودعات غير صالحة.'));
      if(!repos.length){feedback.textContent=tr('No authorized repositories found. Review GitHub App access.','لا توجد مستودعات مصرح بها. راجع صلاحيات تطبيق GitHub.');return;}
      const form=document.createElement('form'),repository=document.createElement('select'),branch=document.createElement('select'),name=document.createElement('input');
      repository.id='workspaceRepository';branch.id='workspaceRemoteBranch';name.id='workspaceProjectName';name.maxLength=120;name.value='';
      function field(en,ar,input){const label=textElement('label',tr(en,ar));label.append(input);form.append(label);}
      field('Repository','المستودع',repository);field('Branch','الفرع',branch);field('Project name','اسم المشروع',name);
      const workingPaths=document.createElement('input');workingPaths.placeholder='src, tests';workingPaths.maxLength=2000;field('Working directories (comma-separated)','مجلدات العمل (مفصولة بفواصل)',workingPaths);
      const fullCopy=document.createElement('input');fullCopy.type='checkbox';fullCopy.id='repositoryFullCopy';field('I explicitly want the complete working copy','أوافق صراحةً على استيراد نسخة العمل كاملة',fullCopy);
      form.append(textElement('p',tr('This list shows repositories accessible to your connected GitHub account. Only the repository and branch you submit are imported; listing another repository does not import it.','تعرض القائمة المستودعات المتاحة لحساب GitHub المتصل. يُستورد المستودع والفرع اللذان تختارهما فقط؛ ظهور مستودع آخر لا يعني استيراده.')));
      form.append(textElement('p',tr('Choose working directories, or explicitly allow a complete shallow copy. Selected directories include root files; include dependencies and tests you need. Git history/blobs still count toward the working-copy limit. No files or remote branches are deleted.','اختر مجلدات العمل، أو وافق صراحةً على نسخة كاملة بتاريخ مختصر. المجلدات المختارة تشمل ملفات الجذر؛ اختر التبعيات والفحوص اللازمة. بيانات Git تحتسب ضمن حد نسخة العمل. لا تُحذف ملفات أو فروع بعيدة.')));
      name.required=repository.required=branch.required=true;branch.disabled=true;repository.add(new Option(tr('Choose repository','اختر مستودعًا'),''));
      for(const r of repos){const option=new Option(r.full_name+(r.already_linked?tr(' · Already linked',' · مربوط سابقاً'):r.private?tr(' · Private',' · خاص'):''),r.full_name);option.disabled=r.already_linked===true;repository.add(option);}
      const submit=textElement('button',tr('Create GitHub-backed project','إنشاء مشروع مرتبط بـGitHub'),'button');submit.type='submit';submit.disabled=true;form.append(submit);dialog.append(form);feedback.textContent='';let revision=0;
      repository.onchange=async()=>{
        const selected=repository.value,stamp=++revision;branch.replaceChildren();branch.disabled=submit.disabled=true;if(!selected)return;
        feedback.textContent=tr('Loading branches…','جارٍ تحميل الفروع…');
        try{const branches=await api('/api/github/branches?repository='+encodeURIComponent(selected));if(!dialog.open||stamp!==revision)return;for(const b of branches)branch.add(new Option(b.name,b.name));const preferred=repos.find(r=>r.full_name===selected)?.default_branch;if(branches.some(b=>b.name===preferred))branch.value=preferred;name.value=name.value||selected.split('/').pop();branch.disabled=false;submit.disabled=!branches.length;feedback.textContent='';}catch(error){if(stamp===revision)feedback.textContent=error.message;}
      };
      form.onsubmit=async event=>{event.preventDefault();if(!form.reportValidity()||submit.disabled)return;const paths=workingPaths.value.split(',').map(path=>path.trim()).filter(Boolean);if(!paths.length&&!fullCopy.checked){feedback.textContent=tr('Choose working directories or explicitly allow the complete copy.','اختر مجلدات العمل أو وافق صراحةً على النسخة الكاملة.');return;}submit.disabled=true;feedback.textContent=tr('Preparing a shallow working copy…','جارٍ تجهيز نسخة عمل بتاريخ مختصر…');try{const result=await api('/api/projects',{method:'POST',body:JSON.stringify({source_type:'github',repository:repository.value,branch:branch.value,project_name:name.value,working_paths:paths})});if(!dialog.open)return;dialog.close();await openWorkspace(result.project,result.workspace);if(typeof onReady==='function')await onReady(result.project,result.workspace);}catch(error){if(dialog.open)feedback.textContent=error.message;else toast(error.message);}finally{submit.disabled=false;}};
    }catch(error){if(dialog.open)feedback.textContent=error?.message||tr('Could not load GitHub repositories.','تعذر تحميل مستودعات GitHub.');}
  }
  window.openGithubProject=openRepositoryPicker;
  const detailLoads=new Map();
  loadWorkspaceDetails=function(){
    const workspace=activeWorkspace;if(!workspace)return;
    if(Date.now()-(detailLoads.get(workspace.id)||0)<10000)return;
    detailLoads.set(workspace.id,Date.now());
    loadStorage().catch(()=>{});
    loadFiles().catch(()=>{});
    loadProjectGroups().catch(()=>{});
    refreshSessions().catch(error=>toast(error.message));
    refreshGit().catch(error=>toast(error.message));
  };
  let workspaceLanguage=lang;const workspacePrefs=applyPrefs;applyPrefs=()=>{workspacePrefs();if(workspaceLanguage!==lang&&activeSession){updateProjectIdentity();renderRuntimeSessions(sessionRows);refreshMessages().catch(()=>{});loadApprovals().catch(()=>{});}workspaceLanguage=lang;};
  createWorkspaceSession=createSession;
  if(activeProject){q('workspaceRepo').textContent=activeProject.name;q('workspaceBranch').textContent=activeProject.branch||'—';}
    }catch(error){
      // Avoid a permanently half-initialized Workspace on first-entry errors.
      // Expose the real failing operation instead of hiding it behind a
      // generic "initialization did not complete" message.
      workspaceInitialized=false;
      const reason=error?.message||String(error);
      throw new Error('Workspace initialization failed: '+reason,{cause:error});
    }
  }
  const refundPolicy=text('p','Accepted payments cannot be cancelled or refunded.','المدفوعات المقبولة غير قابلة للإلغاء أو الاسترداد.','refund-policy');refundPolicy.id='subscriptionRefundPolicy';document.querySelector('#landing .pricing').append(refundPolicy);
  const prefs=applyPrefs;applyPrefs=()=>{prefs();for(const [node,en,ar] of texts){if(!node.firstChild)node.textContent=tr(en,ar);else if(node.firstChild.nodeType===3)node.firstChild.textContent=tr(en,ar);}renderEntitlement();renderStorage();if(q('accountLanguage'))q('accountLanguage').value=lang;if(q('accountAppearance'))q('accountAppearance').value=dark?'dark':'light';document.querySelectorAll('[data-account-en]').forEach(node=>node.textContent=lang==='ar'?node.dataset.accountAr:node.dataset.accountEn);};
  // The wordmark is a landing-page navigation control for every role.
  const brand=document.querySelector('#app-header .header-brand');if(brand){brand.setAttribute('role','button');brand.tabIndex=0;brand.setAttribute('aria-label','OpenCode Gateway — Home');brand.style.cursor='pointer';brand.onclick=()=>page('landing');brand.onkeydown=event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();page('landing');}};}
  const paymentOrders=document.createElement('section');paymentOrders.id='clientPaymentOrders';document.querySelector('[data-client-panel=billing]').append(paymentOrders);
  let paymentLoadCounter=0,paymentArchived=false;
  async function loadPaymentOrders(){
    // Customer history only. Admin review uses the single finance table.
    const host=paymentOrders;const token=String(++paymentLoadCounter);host.dataset.paymentLoad=token;
    host.replaceChildren(title('Subscription and payment history','سجل الاشتراكات والمدفوعات'));
    {const tabs=textElement('nav','','session-filters');for(const [archived,en,ar] of [[false,'Current','الحالية'],[true,'Archived','المؤرشفة']]){const tab=btn('payments-'+(archived?'archived':'current'),en,ar,()=>{paymentArchived=archived;loadPaymentOrders();});tab.setAttribute('aria-pressed',String(paymentArchived===archived));tabs.append(tab);}host.append(tabs);}
    const list=await api('/api/billing/orders?archived='+paymentArchived);
    if(host.dataset.paymentLoad!==token)return;
    const ACTION_ICONS={view:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.06 12.35a1 1 0 0 1 0-.7C3.42 8.1 7.22 5 12 5s8.58 3.1 9.94 6.65a1 1 0 0 1 0 .7C20.58 15.9 16.78 19 12 19s-8.58-3.1-9.94-6.65Z"/><circle cx="12" cy="12" r="3"/></svg>',resume:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>',cancel:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',remove:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>',archive:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h18v4H3zM5 7v14h14V7M9 12h6"/></svg>',restore:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h18v4H3zM5 7v14h14V7M12 17v-7m-3 3 3-3 3 3"/></svg>',confirm:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',reject:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>'};
    const act=(id,icon,label,action)=>{const b=textElement('button','','icon-btn');b.id=id;b.type='button';b.title=label;b.setAttribute('aria-label',label);b.innerHTML=icon;b.onclick=async()=>{b.disabled=true;try{await action();}catch(error){toast(error.message)}finally{b.disabled=false;}};return b;};
    for(const order of list){
      const row=textElement('div','','manage-row');
      const statuses={awaiting_payment:tr('Awaiting payment','بانتظار الدفع'),pending_review:tr('Awaiting acceptance','بانتظار القبول'),paid:tr('Accepted payment','دفع مقبول'),sandbox_paid:tr('Test payment accepted','دفع تجريبي مقبول'),failed:tr('Payment failed','فشل الدفع'),cancelled:tr('Request cancelled','طلب ملغى'),rejected:tr('Payment rejected','دفع مرفوض')};
      row.append(textElement('strong',order.plan_name+' · '+order.currency+' '+(order.amount_cents/100).toFixed(2)),textElement('span',(order.email?order.email+' · ':'')+(statuses[order.status]||tr('Payment being checked','جارٍ التحقق من الدفع'))));
      if(order.created_at)row.append(textElement('small',tr('Requested: ','تاريخ الطلب: ')+new Date(order.created_at).toLocaleString(lang==='ar'?'ar-u-nu-latn':'en')));
      if(order.paid_at)row.append(textElement('small',tr('Accepted: ','تاريخ القبول: ')+new Date(order.paid_at).toLocaleString(lang==='ar'?'ar-u-nu-latn':'en')));
      // Keep full Stripe identifiers in payment records/admin, not customer history.
      // Manual bank or wallet references continue to display unchanged.
      if(order.payment_reference){
        const isStripeReference=/^(?:cs_(?:live|test)_|pi_|ch_)/.test(String(order.payment_reference));
        row.append(textElement('small',isStripeReference
          ?tr('Payment method: Stripe','وسيلة الدفع: Stripe')
          :order.payment_reference));
      }
      if(order.sender_name)row.append(textElement('small',tr('Sender: ','المرسل: ')+order.sender_name));
      if(order.sender_email)row.append(textElement('small',order.sender_email));
      if(order.sender_bank)row.append(textElement('small',tr('From bank: ','البنك المرسل: ')+order.sender_bank));
      if(order.sender_account)row.append(textElement('small',tr('From account: ','الحساب المرسل: ')+order.sender_account));
      if(order.payer_name)row.append(textElement('small',tr('Payer: ','الدافع: ')+order.payer_name));
      if(order.transfer_date)row.append(textElement('small',order.transfer_date));
      if(order.amount_sent_cents)row.append(textElement('small',tr('Sent: ','المُرسل: ')+(order.amount_sent_cents/100).toFixed(2)+' '+order.currency));
      if(order.billing_note)row.append(textElement('small',order.billing_note));
      if(order.reject_reason)row.append(textElement('small',tr('Rejected: ','مرفوض: ')+order.reject_reason));
      const actions=textElement('div','','manage-actions');
      if(order.has_receipt){const rl=textElement('a','','icon-btn');rl.href='/api/billing/orders/'+order.id+'/receipt';rl.target='_blank';rl.rel='noopener noreferrer';rl.title=tr('View receipt','عرض الإيصال');rl.setAttribute('aria-label',rl.title);rl.innerHTML=ACTION_ICONS.view;actions.append(rl);}
      if(order.provider_order_id&&!['paid','sandbox_paid'].includes(order.status))actions.append(act('capture-'+order.id,ACTION_ICONS.confirm,tr('Confirm PayPal payment','تأكيد دفع PayPal'),async()=>{const verified=await api('/api/billing/orders/'+order.id+'/paypal/capture',{method:'POST'});await refreshCustomerBilling();toast(verified.status==='sandbox_paid'?tr('Sandbox payment verified. Real subscription unchanged.','تم التحقق من الدفع التجريبي دون تفعيل اشتراك حقيقي.'):tr('Payment verified. Subscription active.','تم التحقق من الدفع وتفعيل الاشتراك.'));}));
      if(order.status==='awaiting_payment')actions.append(act('resume-'+order.id,ACTION_ICONS.resume,tr('Payment instructions','تعليمات الدفع'),()=>beginCheckout(order.plan_id,order.method_id)));
      if(['awaiting_payment','pending_review','failed','rejected'].includes(order.status)&&!order.provider_capture_id&&!order.paid_at){
        const cancel=act('cancel-'+order.id,ACTION_ICONS.cancel,tr('Cancel unpaid request','إلغاء الطلب غير المقبول'),async()=>{if(!await window.confirmAction(tr('Cancel this request before payment acceptance?','إلغاء الطلب قبل قبول الدفع؟')))return;await api('/api/billing/orders/'+order.id+'/cancel',{method:'POST'});await loadPaymentOrders();});
        if(order.provider_order_id){cancel.disabled=true;cancel.hidden=true;api('/api/billing/orders/'+order.id+'/cancellation-status').then(state=>{if(host.dataset.paymentLoad===token){cancel.hidden=!state.can_cancel;cancel.disabled=!state.can_cancel;}}).catch(()=>{});}actions.append(cancel);
      }
      if(!window.reactivationAccount&&!order.provider_order_id&&['failed','cancelled','rejected'].includes(order.status))actions.append(act('remove-'+order.id,ACTION_ICONS.remove,tr('Remove from history','حذف من السجل'),async()=>{if(!await window.confirmAction(tr('Remove this payment from your history?','حذف هذا الدفع من سجلك؟')))return;await api('/api/billing/orders/'+order.id,{method:'DELETE'});await loadPaymentOrders();}));
      actions.append(act('archive-payment-'+order.id,order.archived_at?ACTION_ICONS.restore:ACTION_ICONS.archive,order.archived_at?tr('Restore to current history','استعادة إلى السجل الحالي'):tr('Archive payment record','أرشفة العملية'),async()=>{await api('/api/billing/orders/'+order.id+'/archive',{method:'POST',body:JSON.stringify({archived:!order.archived_at})});await loadPaymentOrders();}));
      if(actions.children.length)row.append(actions);
      host.append(row);
    }
    if(!list.length)host.append(text('p',tr('No payments yet. Successful payments stay here as records.','لا توجد مدفوعات بعد. تبقى المدفوعات الناجحة هنا كسجلات.')));
  }
  window.loadReactivationOrders=()=>loadPaymentOrders();
  async function refreshCustomerBilling(){
    if(window.reactivationAccount)return window.openReactivation();
    await oldClientView('billing');await loadPaymentOrders();
  }
  async function beginCheckout(planId,methodId){
    let plans;
    try{
      plans=await api('/api/plans',{cache:'no-store'});
      if(!Array.isArray(plans))throw Error('Invalid plans response');
    }catch(error){
      toast(tr('Cannot load subscription plans: ','تعذر تحميل خطط الاشتراك: ')+(error.message||error));
      return;
    }
    const plan=plans.find(p=>p.id===planId);if(!plan)return toast(tr('Plan unavailable','الخطة غير متاحة'));
    // A failing payment-method inventory must not prevent the checkout dialog
    // from opening; Stripe TEST readiness is independent of that inventory.
    let methods=[],methodsError=null;
    try{
      methods=await api('/api/billing/available-methods?plan_id='+encodeURIComponent(planId)+'&include_unavailable=true');
      if(!Array.isArray(methods))throw Error('Invalid payment methods response');
    }catch(error){methodsError=error;}
    // The provider's active TEST/LIVE mode and readiness are determined by
    // saved server-side settings. No separate hardcoded Stripe TEST method.
    let stripeStatus=null,stripeStatusError=null;
    try{
      stripeStatus=await api('/api/billing/stripe/status',{cache:'no-store'});
    }catch(error){stripeStatusError=error;}
    // A deployed billing-method catalogue may lag behind Stripe's verified
    // runtime status. Recover only a genuinely ready provider from the existing
    // status API; never advertise a disabled/unconfigured LIVE checkout.
    if(stripeStatus?.checkout_available && plan.currency==='USD' &&
       ['test','live'].includes(stripeStatus.environment) &&
       !methods.some(method=>method.kind==='stripe'||method.details?.checkout_mode==='stripe')){
      methods.unshift({
        id:'stripe-'+stripeStatus.environment,
        kind:'stripe',
        label:'Stripe'+(stripeStatus.environment==='test'?' (TEST)':''),
        enabled:true,
        available:true,
        details:{checkout_mode:'stripe',environment:stripeStatus.environment,
                 currency:'USD',plan_id:null}
      });
    }
    // If the provider is not ready, keep checkout disabled rather than making
    // a payment promise the server cannot honor.
    const reasonCopy={provider_not_connected:tr('Provider is not connected','المزود غير متصل'),processor_not_connected:tr('Payment processor is not connected','معالج الدفع غير متصل'),details_not_configured:tr('Receiving details are not configured','بيانات الاستلام غير مهيأة')};const PAY_ICONS={paypal:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 5.8h5.9c2 0 3.3 1.2 3.1 3-.3 2.3-2.1 3.8-4.4 3.8H9.4L8.4 18h-2.6l1-6.4H5L7 5.8Z"/><path d="m12.6 8.6 1.4 1.2c1.8-1.2 4-.3 4.5 1.9.5 2.3-1.2 4.2-3.4 4.2h-1.7l-.5 3.1h-2.4l1.2-7.4h1.6"/></svg>',googlepay:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12a7 7 0 1 1-2.1-4.9"/><path d="M18.2 7.5H11.6"/><path d="M19.6 8.2 17 11.2"/></svg>',binance:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M12 3.5 19.5 7.8v8.4L12 20.5l-7.5-4.3V7.8L12 3.5Z"/><path d="M12 8.8 15 10.5v3L12 15.2 9 13.5v-3l3-1.7Z"/><path d="M9.5 8.5h5"/></svg>',bank:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M3 10h18M5 10l7-6 7 6M6.5 14h1.8v3.5H6.5Zm4.6 0h1.8v3.5h-1.8Zm4.6 0h1.8v3.5h-1.8Z"/></svg>',wallet:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1H7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a1 1 0 0 0-1-1h-4m-6-5h6"/></svg>'};PAY_ICONS.stripe=PAY_ICONS.googlepay;const payIcon=kind=>{const s=document.createElement('span');s.className='pay-icon';s.setAttribute('aria-hidden','true');s.innerHTML=PAY_ICONS[kind]||PAY_ICONS.wallet;return s;};
    const dialog=document.createElement('dialog');dialog.className='workspace-repository-dialog checkout-dialog';dialog.setAttribute('aria-label',tr('Subscription checkout','دفع الاشتراك'));
    dialog.append(title('Subscribe / Payment','الاشتراك / الدفع'),btn('checkoutClose','Close','إغلاق',()=>dialog.close()));
    if(methodsError)dialog.append(textElement('p',
      tr('Payment methods could not load: ','تعذر تحميل وسائل الدفع: ')+methodsError.message,
      'api-message show error'));
    if(stripeStatusError)dialog.append(textElement('p',
      tr('Stripe status could not load: ','تعذر تحميل حالة Stripe: ')+stripeStatusError.message,
      'api-message show error'));
    const choices=textElement('div','','checkout-plans');for(const p of plans.filter(p=>p.active!==false)){
      const choiceLabel=(window.planDisplayName?window.planDisplayName(p):p.name)+' · '+(window.planDisplayPrice?window.planDisplayPrice(p):(p.currency+' '+(p.price_cents/100).toFixed(2)))+' · '+(window.planDisplayTerm?window.planDisplayTerm(p):(p.duration_days+' days'));const choice=btn('checkoutPlan-'+p.id,choiceLabel,choiceLabel,()=>{dialog.close();beginCheckout(p.id);});choice.setAttribute('aria-pressed',String(p.id===planId));choices.append(choice);
    }dialog.append(choices);
    const summary=textElement('section','','checkout-summary');summary.append(textElement('strong',window.planDisplayName?window.planDisplayName(plan):plan.name),text('span','Total','الإجمالي'),textElement('b',window.planDisplayPrice?window.planDisplayPrice(plan):(plan.currency+' '+(plan.price_cents/100).toFixed(2))),textElement('span',window.planDisplayTerm?window.planDisplayTerm(plan):(plan.duration_days+' days')));dialog.append(summary);
    dialog.append(text('p','Choose a payment method. Your access activates after receipt is verified.','اختر وسيلة دفع. يُفعّل الوصول بعد التحقق من الاستلام.','checkout-lead'));
    const select=document.createElement('select');select.id='checkoutMethod';select.hidden=true;
    const noteWrap=text('label','Billing note (optional)','ملاحظة دفع (اختياري)');noteWrap.htmlFor='checkoutNote';const noteInput=document.createElement('input');noteInput.id='checkoutNote';noteInput.maxLength=500;noteInput.autocomplete='off';noteWrap.append(noteInput);
    const rows=textElement('fieldset','','checkout-methods');rows.append(text('legend','Payment method','وسيلة الدفع'));
    for(const method of methods){select.add(new Option(method.label,method.id));const label=textElement('label','','checkout-method');const radio=document.createElement('input');radio.type='radio';radio.name='payment-method';radio.value=method.id;radio.checked=method.id===(methodId||methods[0]?.id);const cardName=textElement('strong',method.label);cardName.prepend(payIcon(method.kind));const baseSub=method.details.checkout_mode==='stripe'?(
      method.details.environment==='test'
        ?tr('Stripe · secure TEST checkout · no subscription activation','Stripe · دفع تجريبي آمن · دون تفعيل الاشتراك')
        :tr('Stripe · secure LIVE checkout','Stripe · دفع حقيقي آمن')
      ):method.details.checkout_mode==='paypal'?tr('PayPal · official checkout · card / PayPal account','PayPal · دفع رسمي · بطاقة / حساب PayPal'):method.details.checkout_mode==='link'?(method.kind==='googlepay'?tr('Google Pay · hosted by your payment processor','Google Pay · عبر مزوّد الدفع'):tr('Secure hosted checkout','دفع عبر صفحة مزود الدفع')):(method.kind==='binance'?tr('Binance Pay · USDT transfer','Binance Pay · تحويل USDT'):(method.kind==='bank'?tr('Bank transfer','تحويل بنكي'):tr('Wallet transfer','تحويل محفظة')));const copy=textElement('span');copy.append(cardName,textElement('small',method.available?baseSub:tr('Not connected','غير متصل')+' · '+(reasonCopy[method.available_reason]||'')));label.append(radio,copy);rows.append(label);radio.onchange=()=>{select.value=radio.value;};}
    if(methodId&&methods.some(m=>m.id===methodId))select.value=methodId;
    const body=textElement('section','','checkout-receipt');body.setAttribute('aria-live','polite');
    const showError=error=>{let status=body.querySelector('.checkout-error');if(!status){status=textElement('p','','api-message show error checkout-error');status.setAttribute('role','alert');body.prepend(status);}status.textContent=error.message||String(error);};
    const renderProviderForm=method=>{
      const dl=document.createElement('dl');dl.className='checkout-details';
      for(const [label,value] of [[tr('Plan','الخطة'),plan.name],[tr('Amount','المبلغ'),(plan.price_cents/100).toFixed(2)],[tr('Currency','العملة'),plan.currency]]){dl.append(textElement('dt',label),textElement('dd',String(value)));}
      body.replaceChildren(dl);const phead=textElement('strong',method.label);phead.prepend(payIcon(method.kind));body.prepend(phead);
      const pfield=(labelText,id,type,extra)=>{const wrap=text('label',labelText,labelText);wrap.htmlFor=id;const inp=document.createElement('input');inp.id=id;inp.type=type;inp.required=true;Object.assign(inp,extra||{});wrap.append(inp);body.append(wrap);return inp;};
      const payerName=pfield(tr('Your full name','اسمك الكامل'),'payerName','text',{maxLength:150,autocomplete:'name',value:(currentUser||window.reactivationAccount)?.username||''});
      const payerEmail=pfield(tr('Your email','بريدك الإلكتروني'),'payerEmail','email',{maxLength:254,autocomplete:'email',value:(currentUser||window.reactivationAccount)?.email||''});
      const locationField=(en,ar,id)=>{const wrap=text('label',en,ar),control=document.createElement('select');control.id=id;wrap.htmlFor=id;control.add(new Option(tr('Select','اختر'),''));wrap.append(control);body.append(wrap);return control;};
      const payerCountry=locationField('Country','الدولة','payerCountry'),payerRegion=locationField('Region / governorate','المحافظة / المنطقة','payerRegion'),payerCity=locationField('City / district','المدينة / المديرية','payerCity');payerCountry.required=true;
      let locationRevision=0;
      const fillLocation=(control,items,selectedName,localize=false)=>{control.replaceChildren(new Option(tr('Select','اختر'),''));for(const item of items){let label=item.name;if(localize&&item.code){try{label=new Intl.DisplayNames([lang],{type:'region'}).of(item.code)||item.name;}catch(error){}}const option=new Option(label,String(item.id));option.dataset.name=item.name;control.add(option);if(item.name===selectedName)control.value=String(item.id);}control.disabled=!items.length;control.required=items.length>0;control.parentElement.hidden=!items.length;};
      const loadChildren=async(prefill=false)=>{const revision=++locationRevision;go2.disabled=true;payerRegion.replaceChildren(new Option(tr('Select','اختر'),''));payerCity.replaceChildren(new Option(tr('Select','اختر'),''));payerRegion.disabled=payerCity.disabled=true;payerRegion.required=payerCity.required=false;
        try{const account=currentUser||window.reactivationAccount;if(!payerCountry.value)return;const regions=await api('/api/locations/countries/'+payerCountry.value+'/regions');if(revision!==locationRevision||!body.contains(payerCountry))return;fillLocation(payerRegion,regions,prefill?account?.region:null);if(payerRegion.value){const cities=await api('/api/locations/regions/'+payerRegion.value+'/cities');if(revision===locationRevision&&body.contains(payerCountry))fillLocation(payerCity,cities,prefill?account?.city:null);}else payerCity.parentElement.hidden=true;
        }catch(error){showError(error);}finally{if(revision===locationRevision)go2.disabled=false;}};
      payerCountry.onchange=()=>loadChildren();payerRegion.onchange=async()=>{const revision=++locationRevision;go2.disabled=true;payerCity.replaceChildren(new Option(tr('Select','اختر'),''));payerCity.disabled=true;payerCity.required=false;try{if(payerRegion.value){const cities=await api('/api/locations/regions/'+payerRegion.value+'/cities');if(revision===locationRevision&&body.contains(payerCountry))fillLocation(payerCity,cities,null);}else payerCity.parentElement.hidden=true;}catch(error){showError(error);}finally{if(revision===locationRevision)go2.disabled=false;}};
      const go2=textElement('button',method.kind==='stripe'?tr('Open Stripe checkout','فتح الدفع عبر Stripe'):method.kind==='googlepay'?tr('Pay with Google Pay','الدفع عبر Google Pay'):method.kind==='paypal'?tr('Pay with PayPal','الدفع عبر PayPal'):tr('Pay directly through bank / card','الدفع المباشر عبر البنك / البطاقة'),'button checkout-hosted-link');go2.type='button';
      if(!method.available)body.append(text('p','This payment method is currently unavailable. Choose another method or contact support.','وسيلة الدفع هذه غير متاحة حاليًا. اختر وسيلة أخرى أو تواصل مع الدعم.','checkout-lead'));
      body.append(go2);go2.disabled=true;
      (async()=>{try{const countries=await api('/api/locations/countries');if(!body.contains(payerCountry))return;fillLocation(payerCountry,countries,(currentUser||window.reactivationAccount)?.country,true);payerCountry.parentElement.hidden=false;payerCountry.required=true;if(!countries.length)throw new Error(tr('No countries are configured. Contact administration.','لا توجد دول مهيأة. تواصل مع الإدارة.'));await loadChildren(true);}catch(error){showError(error);go2.disabled=true;}})();
      let latestOrder=null;
      const validPayer=()=>!go2.disabled&&[payerName,payerEmail,payerCountry,payerRegion,payerCity].every(field=>!field.required||field.reportValidity());
      const createProviderOrder=async()=>{body.querySelector('.checkout-error')?.remove();if(!method.available)throw new Error(tr('Could not connect to PayPal. No payment was made.','تعذر الربط مع PayPal. لم يتم خصم أي مبلغ.'));const result=await api('/api/billing/checkout',{method:'POST',body:JSON.stringify({plan_id:planId,method_id:method.id,billing_note:noteInput.value.trim(),payer_name:payerName.value.trim(),payer_email:payerEmail.value.trim(),country_id:Number(payerCountry.value),region_id:payerRegion.value?Number(payerRegion.value):null,city_id:payerCity.value?Number(payerCity.value):null})});latestOrder=result.order;confirmButton.hidden=!latestOrder?.provider_order_id;return result;};
      const confirmOrder=async(providerId)=>{if(!latestOrder?.id||providerId&&providerId!==latestOrder.provider_order_id)throw new Error(tr('Payment order does not match. Refresh checkout.','طلب الدفع غير مطابق. أعد فتح الدفع.'));const verified=await api('/api/billing/orders/'+latestOrder.id+'/paypal/capture',{method:'POST'});dialog.close();await refreshCustomerBilling();toast(verified.status==='sandbox_paid'?tr('Sandbox payment verified. Real subscription unchanged.','تم التحقق من الدفع التجريبي دون تفعيل اشتراك حقيقي.'):tr('Payment verified. Subscription active.','تم التحقق من الدفع وتفعيل الاشتراك.'));};
      const confirmButton=btn('confirmPayPalPayment','Confirm PayPal payment','تأكيد دفع PayPal',()=>confirmOrder());confirmButton.hidden=true;body.append(confirmButton);
      go2.onclick=async()=>{
        if(method.details.checkout_mode==='stripe'){
          go2.disabled=true;
          try{
            const result=await api('/api/billing/stripe/checkout',{
              method:'POST',body:JSON.stringify({plan_id:planId})});
            if(!result?.checkout_url)throw Error(tr('Stripe did not return a checkout page','لم يُعد Stripe صفحة دفع'));
            const destination=new URL(result.checkout_url);
            if(destination.protocol!=='https:'||
              !['checkout.stripe.com','checkout.stripe.dev'].includes(destination.hostname))
              throw Error('Unexpected Stripe checkout destination');
            window.location.assign(result.checkout_url);
          }catch(error){showError(error);go2.disabled=false;}
          return;
        }
        if(!validPayer())return;if(!method.available){showError(new Error(method.kind==='paypal'?tr('Could not connect to PayPal. No payment was made.','تعذر الربط مع PayPal. لم يتم خصم أي مبلغ.'):tr('Could not connect to the bank or payment processor. No payment was made.','تعذر الربط مع البنك أو مزوّد الدفع. لم يتم خصم أي مبلغ.')));return;}go2.disabled=true;try{const result=await createProviderOrder();if(result.automatic_processing&&result.approval_url)window.location.assign(result.approval_url);else if(result.payment_url){const link=textElement('a',tr('Open the payment provider page','فتح صفحة مزود الدفع'),'button checkout-hosted-link');link.href=result.payment_url;link.target='_blank';link.rel='noopener noreferrer';body.append(link);}}catch(error){showError(error);}finally{go2.disabled=false;}};
      if(method.details.checkout_mode==='paypal'){
        const host=textElement('div');host.id='paypalButtonHost';host.setAttribute('aria-label','PayPal');body.append(host);
        (async()=>{try{const status=await api('/api/billing/paypal/status');if(!body.contains(host))return;if(!status.client_id){host.append(text('p','The official PayPal form could not load because payment setup is incomplete.','تعذر تحميل نموذج PayPal الرسمي لأن إعداد الدفع غير مكتمل.','checkout-lead'));return;}
          const pp=await new Promise((resolve,reject)=>{if(window.paypal)return resolve(window.paypal);const script=document.createElement('script');script.src='https://www.paypal.com/sdk/js?client-id='+encodeURIComponent(status.client_id)+'&currency='+encodeURIComponent(plan.currency)+'&intent=capture&components=buttons&enable-funding=card';script.onload=()=>window.paypal?resolve(window.paypal):reject(new Error('paypal-sdk'));script.onerror=()=>reject(new Error('paypal-sdk'));document.head.append(script);});if(!body.contains(host))return;
          await pp.Buttons({style:{layout:'vertical'},onClick:(data,actions)=>{if(!validPayer())return actions.reject();if(!method.available||!status.configured){showError(new Error(tr('Could not connect to PayPal. No payment was made.','تعذر الربط مع PayPal. لم يتم خصم أي مبلغ.')));return actions.reject();}return actions.resolve();},createOrder:async()=>{try{const result=await createProviderOrder();if(!result.automatic_processing||!result.order?.provider_order_id)throw new Error(tr('PayPal order is unavailable.','طلب PayPal غير متاح.'));return result.order.provider_order_id;}catch(error){showError(error);throw error;}},onApprove:async data=>{try{await confirmOrder(data.orderID);}catch(error){showError(error);}},onCancel:async()=>{if(!latestOrder?.id)return;try{await api('/api/billing/orders/'+latestOrder.id+'/cancel',{method:'POST'});await loadPaymentOrders();toast(tr('Unaccepted payment request cancelled.','تم إلغاء طلب الدفع قبل قبوله.'));}catch(error){showError(error);}},onError:()=>{if(!body.querySelector('.checkout-error'))showError(new Error(tr('PayPal could not complete this payment. No subscription activated.','تعذر إتمام الدفع عبر PayPal دون تفعيل الاشتراك.')));}}).render(host);go2.hidden=true;
        }catch(error){host.replaceChildren();go2.hidden=false;body.append(text('p','PayPal buttons could not load. Continue through the official payment page.','تعذر تحميل أزرار PayPal. يمكنك المتابعة إلى صفحة الدفع الرسمية.','checkout-lead'));}})();
      }
    };
    const renderStripeForm=method=>{
      const isTest=method.details.environment==='test';
      body.replaceChildren(
        textElement('strong',isTest?tr('Stripe secure TEST checkout','دفع Stripe التجريبي الآمن'):tr('Stripe secure LIVE checkout','الدفع الحقيقي عبر Stripe')),
        textElement('p',isTest
          ?tr('TEST transactions never activate paid subscriptions.','دفعات TEST لا تفعّل اشتراكًا حقيقيًا.')
          :tr('Your subscription activates only after verified payment confirmation.','يُفعّل اشتراكك فقط بعد تأكيد الدفع الموثق.'),'checkout-lead')
      );
      const launch=btn('stripeCheckout','Open Stripe checkout','فتح صفحة دفع Stripe',async()=>{
        launch.disabled=true;
        try{
          const result=await api('/api/billing/stripe/checkout',{
            method:'POST',body:JSON.stringify({plan_id:planId})});
          const url=new URL(result.checkout_url);
          if(url.protocol!=='https:'||!['checkout.stripe.com','checkout.stripe.dev'].includes(url.hostname))
            throw Error('Unexpected Stripe checkout URL');
          window.location.assign(url.href);
        }catch(error){showError(error);launch.disabled=false;}
      });
      if(!method.available){
        launch.disabled=true;
        body.append(text('p','Stripe is listed but the selected environment is not ready. Check API key, webhook secret and provider suspension in administration.',
          'Stripe ظاهر، لكن البيئة المختارة غير جاهزة. راجع مفتاح API وسر Webhook وحالة تعليق الوسيلة في الإدارة.','checkout-lead'));
      }
      body.append(launch);
    };
    const renderManualForm=method=>{
      const mhead=textElement('strong',method.label);mhead.prepend(payIcon(method.kind));body.replaceChildren(mhead);
      if(method.kind==='bank')body.append(text('p','Transfer to the account holder below, then upload your proof of transfer.','حوّل إلى صاحب الحساب أدناه، ثم ارفع إثبات التحويل.','checkout-lead'));
      const labels={account_name:tr('Recipient','المستفيد'),account_reference:tr('Recipient account / address','حساب المستفيد / العنوان'),iban:tr('IBAN','الآيبان'),branch:tr('Branch','الفرع'),bank_name:tr('Bank','البنك'),currency:tr('Currency','العملة'),network:tr('Network','الشبكة'),instructions:tr('Instructions','التعليمات')};
      if(method.kind==='binance'){labels.account_reference=tr('Binance wallet address or username','عنوان محفظة Binance أو اسم المستخدم');const bAmt=tr('Amount: ','المبلغ: ')+'$'+((plan.price_cents/100).toFixed(2))+' USD',bUsdt=tr('USDT to pay (fixed 1 USD = 1 USDT parity): ','مبلغ USDT المطلوب (تعادل ثابت 1 دولار = 1 USDT): ')+((plan.price_cents/100).toFixed(2))+' USDT',bSend=tr('Send USDT from your Binance account to the address above, then attach the transfer screenshot below.','أرسل USDT من حساب Binance الخاص بك إلى العنوان أعلاه، ثم أرفق لقطة شاشة للتحويل أدناه.');body.append(text('p',bAmt,bAmt),text('p',bUsdt,bUsdt),text('p',bSend,bSend,'checkout-lead'));}
      const details=document.createElement('dl');details.className='checkout-details';for(const [key,label] of Object.entries(labels)){const value=method.details[key];if(value)details.append(textElement('dt',label),textElement('dd',value));}body.append(details);
      const form=document.createElement('form');form.dataset.paymentForm='customer';
      const mkField=(labelText,id,type,extra)=>{const wrap=text('label',labelText,labelText);wrap.htmlFor=id;const inp=document.createElement('input');inp.id=id;inp.type=type;inp.required=true;Object.assign(inp,extra||{});wrap.append(inp);form.append(wrap);return inp;};
      const sender=mkField(tr('Sender name (account holder)','اسم المُرسل (صاحب الحساب)'),'paymentSender','text',{maxLength:150,autocomplete:'off'});
      const senderEmail=mkField(tr('Sender email','بريد المُرسل'),'paymentSenderEmail','email',{maxLength:254,autocomplete:'off'});
      const senderBank=mkField(tr('Sender bank name','اسم بنك المُرسل'),'paymentSenderBank','text',{maxLength:150,autocomplete:'off'});
      const senderAccount=mkField(tr('Sender account number / IBAN','رقم حساب المُرسل / الآيبان'),'paymentSenderAccount','text',{maxLength:200,autocomplete:'off'});
      const reference=mkField(tr('Transaction / reference number','رقم العملية / المرجع'),'paymentReference','text',{minLength:3,maxLength:200,autocomplete:'off'});
      const tdate=mkField(tr('Transfer date','تاريخ التحويل'),'paymentDate','date',{});
      const sent=mkField(tr('Amount sent','المبلغ المُرسل'),'paymentSent','number',{min:'0.01',step:'0.01'});
      const fileWrap=text('label','Receipt screenshot (PNG, JPEG, WebP or PDF, up to 5 MB)','صورة الإيصال (PNG أو JPEG أو WebP أو PDF حتى 5 ميجابايت)');fileWrap.htmlFor='paymentReceipt';const receipt=document.createElement('input');receipt.id='paymentReceipt';receipt.type='file';receipt.required=true;receipt.accept='.png,.jpg,.jpeg,.webp,.pdf';fileWrap.append(receipt);form.append(fileWrap);
      const send=text('button','Submit payment for review','إرسال الدفع للمراجعة','button');send.type='submit';form.append(send);
      form.onsubmit=async event=>{event.preventDefault();send.disabled=true;try{
        if(!receipt.files.length)throw new Error(tr('Attach the receipt screenshot first.','أرفق صورة الإيصال أولاً.'));
        const result=await api('/api/billing/checkout',{method:'POST',body:JSON.stringify({plan_id:planId,method_id:method.id,billing_note:noteInput.value.trim()})});
        const fd=new FormData();fd.append('file',receipt.files[0]);
        const up=await fetch('/api/billing/orders/'+result.order.id+'/receipt',{method:'POST',body:fd,credentials:'same-origin'});
        if(!up.ok)throw new Error((await up.json().catch(()=>({}))).detail||'Receipt upload failed');
        await api('/api/billing/orders/'+result.order.id+'/reference',{method:'PUT',body:JSON.stringify({reference:reference.value,sender_name:sender.value,sender_email:senderEmail.value,sender_bank:senderBank.value,sender_account:senderAccount.value,transfer_date:tdate.value,amount_sent_cents:Math.round(Number(sent.value)*100)})});
        dialog.close();await refreshCustomerBilling();
        toast(tr('Payment submitted. Status: pending verification.','أُرسل الدفع. الحالة: بانتظار التحقق.'));
      }catch(error){showError(error);}finally{send.disabled=false;}};
      body.append(form);
    };
    const go=btn('createPaymentOrder','Next step','الخطوة التالية',async()=>{
      const method=methods.find(m=>m.id===select.value);
      if(!method){toast(tr('Choose a payment method first.','اختر وسيلة الدفع أولاً.'));return;}
      rows.hidden=true;choices.hidden=true;go.hidden=true;noteWrap.hidden=true;
      if(method.details.checkout_mode==='stripe')renderStripeForm(method);
      else if(['paypal','link'].includes(method.details.checkout_mode))renderProviderForm(method);
      else renderManualForm(method);
    });go.disabled=!methods.length;
    if(!methods.length)dialog.append(text('p','No payment method is configured for this plan yet.','لم تُعدّ وسيلة دفع لهذه الخطة بعد.'));
    dialog.append(rows,select,noteWrap,go,body,textElement('small',tr('Payment for: ','الدفع لحساب: ')+(currentUser||window.reactivationAccount).email),text('p','Accepted payments cannot be cancelled or refunded.','المدفوعات المقبولة غير قابلة للإلغاء أو الاسترداد.','refund-policy'));
    document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
  }
  // Both environments return to the same checkout screen. The return URL
  // never activates access: only the signed backend webhook can do so.
  authReady.then(async()=>{
    const params=new URLSearchParams(location.search);
    const result=params.get('stripe_return');
    const sessionId=params.get('session_id');
    if(!result)return;
    history.replaceState(null,'',location.pathname+location.hash);
    if(result==='cancel'){
      toast(tr('Stripe checkout cancelled.','أُلغيت عملية الدفع عبر Stripe.'));return;
    }
    if(!sessionId)return;
    try{
      const item=await api('/api/billing/stripe/checkout/'+encodeURIComponent(sessionId));
      if(item.environment==='test')
        toast(tr('Stripe TEST checkout completed; no real subscription activated.','انتهى اختبار Stripe؛ لم يُفعّل اشتراك حقيقي.'));
      else if(item.status==='paid')
        toast(tr('Stripe payment confirmed; subscription active.','تم تأكيد دفع Stripe وتفعيل الاشتراك.'));
      else
        toast(tr('Waiting for Stripe payment confirmation; no subscription activated yet.','بانتظار تأكيد الدفع من Stripe؛ لم يُفعّل الاشتراك بعد.'));
      await refreshCustomerBilling();
    }catch(error){toast(error.message);}
  }).catch(error=>toast(error.message));
  // Stripe TEST diagnostic never creates an active paid entitlement.
  authReady.then(async()=>{
    const params=new URLSearchParams(location.search);
    const returned=params.get('stripe_diagnostic');
    const session=params.get('session_id');
    if(!returned)return;
    history.replaceState(null,'',location.pathname+location.hash);
    if(returned==='cancel'){
      toast(tr('Stripe test payment was cancelled. No subscription changed.',
        'أُلغي اختبار دفع Stripe ولم يتغير الاشتراك.'));return;
    }
    if(!session){toast('Missing Stripe test session ID');return;}
    if(!currentUser){
      toast(tr('Sign in to verify the Stripe test result.','سجّل الدخول للتحقق من نتيجة Stripe التجريبية.'));return;
    }
    try{
      const status=await api('/api/billing/stripe/test-checkout/'+encodeURIComponent(session));
      const message=status.payment_status==='paid'
        ?tr('Stripe confirmed a TEST payment. No paid subscription was activated.',
          'أكد Stripe دفعة تجريبية. لم يُفعّل اشتراك مدفوع.')
        :tr('Stripe test status: ','حالة اختبار Stripe: ')+(status.payment_status||status.status||'unknown');
      toast(message);
    }catch(error){toast(tr('Stripe verification failed: ','تعذر التحقق من Stripe: ')+error.message);}
  }).catch(error=>toast(error.message));
  window.beginCheckout=beginCheckout;
  authReady.then(async()=>{const params=new URLSearchParams(location.search);const ret=params.get('payment_return'),cancel=params.get('payment_cancel');if(!ret&&!cancel)return;history.replaceState(null,'',location.pathname+location.hash);if(window.reactivationAccount){await window.loadManagement();await window.openReactivation();}else if(!currentUser){page('authPage');return;}else await window.openClientView('billing');try{await loadPaymentOrders()}catch(error){toast(error.message)}if(cancel){try{await api('/api/billing/orders/'+encodeURIComponent(cancel)+'/cancel',{method:'POST'});await loadPaymentOrders();toast(tr('Unaccepted payment request cancelled.','تم إلغاء طلب الدفع قبل قبوله.'));}catch(error){toast(error.message);}return}try{const order=await api('/api/billing/orders/'+encodeURIComponent(ret));const status=order&&order.status;if(status==='paid')toast(tr('Payment verified. Subscription active.','تم التحقق من الدفع وتفعيل الاشتراك.'));else if(status==='sandbox_paid')toast(tr('Sandbox payment recorded. Real subscription unchanged.','سُجل الدفع التجريبي دون تفعيل اشتراك حقيقي.'));else if(status)toast(tr('Payment is pending verification. Press Confirm PayPal payment in Payment orders.','الدفع بانتظار التحقق. اضغط تأكيد دفع PayPal في طلبات الدفع.'));else toast(tr('Returned from PayPal. Confirm your payment in Payment orders.','عدت من PayPal. أكد الدفع من طلبات الدفع.'))}catch(error){toast(error.message)}}).catch(error=>toast(error.message));
  setInterval(async()=>{if(!currentUser||admin()||!document.querySelector('#workspacePage.active,#workspaceHomePage.active'))return;try{await refreshEntitlement();}catch(error){toast(error.message);}},30000);
  document.addEventListener('click',event=>{if(event.target.closest('#clientNav [data-client-view=billing]'))loadPaymentOrders().catch(e=>toast(e.message));});
  matchMedia('(max-width:1100px)').addEventListener('change',()=>{q('sessionSidebar').classList.remove('open');overlay(false);});
  applyPrefs();
  // Workspace initialization remains lazy until the signed-in user opens it.
  q('promptInput').disabled=true;q('homeNewProject').disabled=true;
  window.showBootstrapFrame?.();
})();
