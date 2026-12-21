/* Owned account management; all durable data goes through the authenticated API. */
(() => {
  const translations=new Map();
  const tr=(en,ar)=>{translations.set(en,[en,ar]);translations.set(ar,[en,ar]);return lang==='ar'?ar:en};
  const node=(tag,text='',cls='')=>{const n=textElement(tag,text,cls);if(translations.has(text)){const [en,ar]=translations.get(text);n.dataset.managementEn=en;n.dataset.managementAr=ar}return n};
  const priorPreferences=applyPrefs;applyPrefs=function(){priorPreferences();$$('[data-management-en]').forEach(n=>{for(const child of n.childNodes)if(child.nodeType===3)child.textContent=lang==='ar'?n.dataset.managementAr:n.dataset.managementEn})};
  const button=(label,run)=>{const b=node('button',label,'button ghost');b.type='button';b.onclick=async()=>{b.disabled=true;try{await run()}catch(e){toast(e.message)}finally{b.disabled=false}};return b};
  const section=(root,title)=>{const s=node('section','','manage-card');s.append(node('h2',title));root.append(s);return s};
  const input=(form,label,name,type='text',value='')=>{const l=node('label',label),i=node('input');i.name=name;i.type=type;i.value=value;l.append(i);form.append(l);return i};
  const select=(form,label,name,options)=>{const l=node('label',label),i=node('select');i.name=name;options.forEach(([v,t])=>i.add(new Option(t,v)));l.append(i);form.append(l);return i};
  const form=(root,fields,label,run)=>{const f=node('form','','manage-form');fields(f);const b=node('button',label,'button');b.type='submit';f.append(b);f.onsubmit=async e=>{e.preventDefault();b.disabled=true;try{await run(Object.fromEntries(new FormData(f)),f);if(f.formDialog?.open)f.formDialog.close()}catch(error){let status=f.querySelector('[role=alert]');if(!status){status=node('p');status.setAttribute('role','alert');f.append(status)}status.textContent=error.message;toast(error.message)}finally{b.disabled=false}};root.append(f);if(root.classList.contains('recovery-box'))return f;window.mountFormDialog(root,f,root.querySelector('h2')?.textContent||label);return f};
  const gridMap=new WeakMap();
  const gridIcon=(id,label)=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');svg.classList.add('ui-icon');svg.setAttribute('aria-hidden','true');use.setAttribute('href','#'+id);svg.append(use);return svg};
  const row=(root,title,detail,actions=[])=>{let grid=gridMap.get(root);if(!grid){const wrap=node('div','','manage-grid-wrap'),table=node('table','','manage-grid'),head=node('thead'),tr=node('tr');for(const label of [trLabel('Record','السجل'),trLabel('Details','التفاصيل'),trLabel('Actions','الإجراءات')])tr.append(node('th',label));head.append(tr);const tbody=node('tbody');table.append(head,tbody);wrap.append(table);root.append(wrap);grid={tbody};gridMap.set(root,grid)}const tr=node('tr','','manage-grid-row'),titleCell=node('th',title),detailCell=node('td',detail),actionCell=node('td'),actionsBox=node('div','','manage-actions');titleCell.scope='row';for(const action of actions){const label=action.textContent.trim();if(!label)continue;const iconId=/delete|disable|disconnect|remove|archive|suspend/i.test(label)?'icon-trash':/edit|change|rename/i.test(label)?'icon-edit':/view|open|details/i.test(label)?'icon-eye':/connect|authorize/i.test(label)?'icon-link':null;if(iconId){action.classList.add('grid-crud-button');action.title=label;action.setAttribute('aria-label',label);const icon=gridIcon(iconId,label);action.replaceChildren(icon)}else action.classList.add('grid-row-action');actionsBox.append(action)}actionCell.append(actionsBox);tr.append(titleCell,detailCell,actionCell);grid.tbody.append(tr)};
  const trLabel=(en,ar)=>lang==='ar'?ar:en;
  function signOut(){clearAuthenticatedState()}
  const admin=()=>['admin','owner'].includes(currentUser?.role);

  const main=node('main','','page portal-page');main.id='managementPage';protectedPages.add(main.id);
  const header=node('header','','portal-header');header.append(button(tr('← Back','← رجوع'),()=>page(authenticatedHome())),node('strong','Pi Gateway'),button(tr('Workspace','مساحة العمل'),()=>page(activeWorkspace?'workspacePage':'onboarding')));
  const body=node('div','','manage-body');main.append(header,body);document.querySelector('#app-main').append(main);
  async function render(root,name,isPlatform=false){
    await authReady;if(!currentUser)return page('authPage');
    if(isPlatform&&!admin())throw new Error('Administrator access required');
    if(name==='providers'&&!isPlatform&&root.providerView?.workspaceId===(root.dataset.connectionWorkspace||'')&&root.providerView.owner===currentUser.id)return root.providerView.refresh(false);
    root.providerController?.abort();root.replaceChildren();root.dataset.managementSection=name;
    const loader={security,billing,connections,roles,locations,logs,providers,lifecycle,nativeCatalog,libraries}[name];
    if(!loader)throw new Error('Unknown section');
    try{await loader(root,isPlatform)}catch(e){root.append(node('p',e.message))}
  }
  async function open(name='security',isPlatform=false){
    await authReady;if(!currentUser)return page('authPage');
    if(isPlatform&&!admin()){toast('Administrator access required');return}
    if(!admin()&&['connections','providers'].includes(name))return window.openConnections(name==='providers'?'providers':'github');
    const client={security:'security',billing:'billing',connections:'github',providers:'ai',logs:'account',lifecycle:'account'};
    const administration={security:'security',billing:'billing',connections:'github',roles:'users',locations:'settings',logs:'audit'};
    if(isPlatform)return window.openAdminView(administration[name]);
    if(admin()&&['security','logs','lifecycle'].includes(name))return window.openAdminView(name==='security'?'security':'account');
    if(admin()&&name==='providers')return window.openAdminView('policy');
    return window.openClientView(client[name]);
  }
  async function nativeCatalog(body,platform=false){
    // TEST models and provider cache are managed only by Pi Native.
    // Do not expose the legacy Gateway/Python refresh scheduler in TEST.
    if(location.hostname==='test.opencode-gateway.codes'||!platform||!admin())return;
    const box=section(body,tr('Native catalog maintenance','صيانة فهرس Pi'));
    const note=node('p',tr('Uses Pi’s own cache refresh. The running service may retain its current model snapshot; conversations are not restarted.','يستخدم تحديث Cache الأصلي في Pi. قد تحتفظ الخدمة الجارية بفهرسها الحالي؛ لا تُعاد تشغيل المحادثات.'));box.append(note);
    const state=node('p');state.setAttribute('role','status');box.append(state);
    const days=select(box,tr('Maintenance interval','دورية الصيانة'),'interval_days',[['7',tr('Every 7 days','كل 7 أيام')],['14',tr('Every 14 days','كل 14 يومًا')]]);
    function display(value){days.value=String(value.interval_days);state.textContent=tr('Last result: ','آخر نتيجة: ')+({not_attempted:tr('Not run yet','لم يُنفذ بعد'),running:tr('Running','جارٍ التنفيذ'),failed:tr('Refresh failed; last working catalog retained','فشل التحديث؛ يبقى آخر فهرس صالح'),cli_completed_reload_unverified:tr('Cache command completed; live reload unverified','اكتمل أمر Cache؛ إعادة التحميل الحية غير مثبتة')}[value.outcome]||tr('Unknown','غير معروف'))+(value.last_attempt_at?' · '+new Date(value.last_attempt_at*1000).toLocaleString():'')+(value.available===false?tr(' · Native service context requires operator inspection',' · يلزم فحص سياق الخدمة الفعلي من المشغّل'):'');}
    display(await api('/api/admin/native/catalog-maintenance'));
    box.append(button(tr('Save interval','حفظ الدورية'),async()=>display(await api('/api/admin/native/catalog-maintenance',{method:'PUT',body:JSON.stringify({interval_days:Number(days.value)})}))),
      button(tr('Refresh native cache','تحديث Cache الأصلي'),async()=>display(await api('/api/admin/native/catalog-maintenance/refresh',{method:'POST'}))));
  }
  async function security(body,platform=false){
    if(body.matches('[data-admin-panel="security"]'))body.append(node('h1',tr('Security','الأمان')));
    const change=section(body,tr('Change password','تغيير كلمة المرور'));
    form(change,f=>{input(f,tr('Current password','كلمة المرور الحالية'),'current_password','password').required=true;const n=input(f,tr('New password: 8+, number and symbol','كلمة جديدة: 8 أحرف، رقم ورمز'),'new_password','password');n.minLength=8;n.required=true},tr('Change and sign out','تغيير وتسجيل الخروج'),async values=>{await api('/api/account/password',{method:'PUT',body:JSON.stringify(values)});signOut()});
    const sessions=section(body,tr('Active sessions','الجلسات النشطة'));
    const entries=node('div','','management-session-list');
    const status=node('p','','admin-feedback');status.setAttribute('role','status');
    const refresh=button(tr('Refresh sessions','تحديث الجلسات'),loadSessions);
    sessions.append(entries,status,refresh);
    const owner=currentUser?.id;
    const format=new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short'});
    const formatDate=value=>{const date=new Date(value);return value&&!Number.isNaN(date.getTime())?format.format(date):'—';};
    async function loadSessions(){
      try{
        const records=await api('/api/account/sessions',{cache:'no-store'});
        if(!body.contains(sessions)||currentUser?.id!==owner)return;
        entries.replaceChildren();
        status.textContent=records.length?'':tr('No active sessions found.','لا توجد جلسات نشطة.');
        for(const session of records){
          const card=node('article','','management-session-item');
          const title=node('h3',session.current?tr('Current session','الجلسة الحالية'):tr('Other session','جلسة أخرى'));
          const details=node('dl');
          for(const [label,value] of [[tr('Signed in','تسجيل الدخول'),session.created_at],
            [tr('Last activity','آخر نشاط'),session.last_seen_at],[tr('Expires without activity','تنتهي عند عدم النشاط'),session.idle_expires_at]]){
            const field=node('div');field.append(node('dt',label),node('dd',formatDate(value)));details.append(field);
          }
          const end=button(tr('End session','إنهاء الجلسة'),async()=>{
            if(!await window.confirmAction(session.current?tr('Sign out from this browser?','تسجيل الخروج من هذا المتصفح؟'):
              tr('End this other session?','إنهاء الجلسة الأخرى؟')))return;
            if(!body.contains(card)||currentUser?.id!==owner)return;
            await api('/api/account/sessions/'+encodeURIComponent(session.id),{method:'DELETE'});
            if(session.current)signOut();else await loadSessions();
          });
          card.append(title,details,end);entries.append(card);
        }
      }catch(error){
        if(body.contains(sessions)&&currentUser?.id===owner)status.textContent=error.message;
      }
    }
    await loadSessions();
    await logs(body,false,true);
  }
  async function lifecycle(body){
    const close=section(body,tr('Suspend or request deletion','تعليق الحساب أو طلب حذفه'));close.append(node('p',tr('Access stops immediately. Files remain for administrator review. An administrator must reactivate a suspended account.','يتوقف الوصول فورًا، وتبقى الملفات لمراجعة الإدارة. إعادة تنشيط الحساب تتم بواسطة الإدارة.')));
    form(close,f=>{input(f,tr('Your username','اسم المستخدم'),'confirmation').required=true;input(f,tr('Current password','كلمة المرور الحالية'),'password','password').required=true;select(f,tr('Action','الإجراء'),'action',[['suspend',tr('Suspend','تعليق')],['delete',tr('Request deletion','طلب الحذف')]])},tr('Confirm','تأكيد'),async values=>{if(!await window.confirmAction(tr('Disable access to this account?','تعطيل الوصول إلى هذا الحساب؟')))return;await api('/api/account/lifecycle',{method:'POST',body:JSON.stringify(values)});signOut()});
  }
  async function billing(body,platform=false){
    if(!platform){
      body.dataset.billingRole='customer';
      const box=section(body,tr('Accepted payment methods','وسائل الدفع المتاحة'));
      box.append(node('p',tr('Choose a plan above to open checkout. Select a method configured by the platform and complete payment for your account.','اختر خطة من الأعلى لفتح نموذج الدفع، ثم اختر وسيلة أعدّتها المنصة وأكمل الدفع لحسابك.')));
      const methods=await api('/api/billing/available-methods?include_unavailable=true');
      for(const m of methods)row(box,m.label,m.available?(m.details.checkout_mode==='paypal'?tr('PayPal · verified online payment','PayPal · دفع إلكتروني موثّق'):m.details.checkout_mode==='link'?tr('Hosted checkout · receipt verification required','دفع عبر رابط · يتطلب التحقق من الاستلام'):tr('Bank / wallet transfer · receipt verification required','تحويل بنكي / محفظة · يتطلب التحقق من الاستلام')):tr('Not connected — provider setup required','غير متصل — يتطلب إعداد المزود'));
      if(!methods.length)box.append(node('p',tr('Administration has not configured a payment method yet.','لم تُعدّ الإدارة وسيلة دفع بعد.')));
      return;
    }
    if(!admin())throw new Error('Administrator access required');
    body.dataset.billingRole='admin';
    const box=section(body,tr('Platform receiving methods','وسائل استلام المنصة'));
    box.append(node('p',tr('Configure where the platform receives payments. Customers choose these methods at checkout; they cannot edit them. These methods use manual receipt verification. Google Pay needs a processor-hosted checkout link; Binance transfers require receipt review. Do not enter card numbers, CVV or private keys.','أعدّ وسائل استلام مدفوعات المنصة. يختارها العميل أثناء الدفع ولا يستطيع تعديلها. هذه الوسائل تتطلب التحقق اليدوي من الاستلام. لا تدخل أرقام بطاقات أو CVV أو مفاتيح خاصة.')));
    const paymentStatus=await api('/api/billing/paypal/status');box.append(node('p',tr('PayPal API: '+(paymentStatus.configured?'configured':'merchant setup required')+' · '+paymentStatus.environment,'PayPal API: '+(paymentStatus.configured?'مهيأ':'يتطلب إعداد التاجر')+' · '+paymentStatus.environment)));const query=platform?'?platform=true':'',items=await api('/api/billing/methods'+query),plans=await api('/api/plans');let editing=null;
    // The dynamic provider catalogue is the only supported creation/editing UI.
    // Retain legacy method rows for historical orders, never delete their data.
    const profilesPanel=section(body,tr('Saved dynamic providers','المزودون المحفوظون ديناميكيًا'));
    const gotoDynamic=()=>{const target=document.getElementById('dynamicPaymentProviders');if(target){target.scrollIntoView({behavior:'smooth',block:'start'});document.getElementById('dynamicProviderAdd')?.focus();}};
    profilesPanel.append(button(tr('Manage providers in the new form','إدارة الخدمات من النموذج الجديد'),gotoDynamic));
    try{
      const catalogue=await api('/api/admin/payment-gateways/method-catalog',{cache:'no-store'});
      for(const provider of (catalogue.methods||[])){
        const state=provider.status==='enabled_manual'?tr('Enabled · receipt verification','مفعّل · مراجعة الإيصال')
          :provider.status==='configured_unverified'?tr('Configured · not verified','محفوظ · لم يتم التحقق')
          :provider.status==='draft'?tr('Incomplete draft','مسودة غير مكتملة')
          :provider.status==='enabled_existing'?tr('Existing enabled method','وسيلة سابقة مفعّلة')
          :tr('Existing disabled method','وسيلة سابقة معطلة');
        row(profilesPanel,provider.label,(provider.category||'other')+' · '+provider.connection_mode+' · '+(provider.environment||'—')+' · '+state);
      }
      if(!(catalogue.methods||[]).length)profilesPanel.append(node('p',tr('No saved payment methods yet.','لا توجد وسائل دفع محفوظة.')));
    }catch(error){profilesPanel.append(node('p',tr('Unable to load payment catalogue: ','تعذر تحميل قائمة الدفع: ')+error.message));}
    const editor=section(body,tr('Add or edit method','إضافة وسيلة أو تعديلها'));
    editor.hidden=true; // Legacy modal is retired; existing backend remains for compatibility.
    const f=form(editor,f=>{select(f,tr('Type','النوع'),'kind',[['paypal','PayPal'],['googlepay','Google Pay'],['binance','Binance'],['bank',tr('Bank account','حساب بنكي')],['wallet',tr('Wallet','محفظة')],['other',tr('Other','أخرى')]]);input(f,tr('Label','الاسم'),'label').required=true;select(f,tr('Checkout','طريقة الدفع'),'checkout_mode',[['manual',tr('Bank / wallet transfer','تحويل بنكي / محفظة')],['link',tr('Hosted payment link / PayPal','رابط دفع / PayPal')],['paypal',tr('PayPal API — verified payment','PayPal API — دفع موثّق')]]);input(f,tr('Payment link (HTTPS)','رابط الدفع (HTTPS)'),'payment_url','url');select(f,tr('Plan for this link','الخطة الخاصة بالرابط'),'plan_id',[['',tr('All plans (transfers only)','كل الخطط (التحويل فقط)')],...plans.filter(p=>p.active!==false).map(p=>[String(p.id),p.name+' · '+p.currency+' '+(p.price_cents/100).toFixed(2)])]);select(f,tr('Bank shortcut','اختيار البنك'),'bank_shortcut',[['','—'],['Al-Qutaibi','القطيبي · Al-Qutaibi'],['Al-Kuraimi','الكريمي · Al-Kuraimi']]);for(const [n,en,ar] of [['account_name','Account holder','صاحب الحساب'],['account_reference','Email / account number / wallet / Binance Pay ID','البريد / رقم الحساب / المحفظة / معرّف Binance Pay'],['iban','IBAN (optional)','الآيبان (اختياري)'],['branch','Branch (optional)','الفرع (اختياري)'],['bank_name','Bank name','اسم البنك'],['currency','Currency','العملة'],['network','Wallet network','شبكة المحفظة'],['instructions','Instructions','التعليمات']])input(f,tr(en,ar),n,'text',n==='currency'?'USD':'');select(f,tr('Status','الحالة'),'enabled',[['true',tr('Enabled','مفعّل')],['false',tr('Disabled','معطّل')]]);input(f,tr('Available countries (2-letter codes, comma separated, empty = all countries)','الدول المتاحة (رموز من حرفين مفصولة بفواصل، فارغ = كل الدول)'),'available_country_codes')},tr('Save method','حفظ الوسيلة'),async values=>{values.enabled=values.enabled==='true';values.plan_id=values.plan_id?Number(values.plan_id):null;values.available_country_codes=String(values.available_country_codes||'').split(',').map(s=>s.trim().toUpperCase()).filter(Boolean);delete values.bank_shortcut;if(values.kind!=='bank')values.bank_name='';if(!['wallet','binance'].includes(values.kind))values.network='';if(values.checkout_mode!=='link')values.payment_url='';await api('/api/billing/methods'+(editing?'/'+editing:'')+query,{method:editing?'PUT':'POST',body:JSON.stringify(values)});await open('billing',platform)});
    f.dataset.paymentForm='platform';
    const guidance=node('p','','payment-setup-guidance');guidance.setAttribute('role','note');f.prepend(guidance);
    const examples={label:['Example: Al-Qutaibi bank transfer','مثال: تحويل بنك القطيبي'],account_name:['Example: your legal account name','مثال: اسمك المسجل في الحساب'],account_reference:['Example: receiving email, account number or Binance UID','مثال: بريد الاستلام أو رقم الحساب أو معرّف Binance'],payment_url:['https://checkout.your-provider.example/plan-monthly','https://checkout.your-provider.example/plan-monthly'],bank_name:['Example: Al-Qutaibi / Al-Kuraimi','مثال: القطيبي / الكريمي'],network:['Example: Binance internal transfer / agreed token network','مثال: تحويل Binance الداخلي / شبكة العملة المتفق عليها'],instructions:['Explain how to pay, currency, and receipt reference. Examples are not real receiving details.','وضح طريقة الدفع والعملة ومرجع الإيصال. الأمثلة ليست بيانات استلام حقيقية.']};
    for(const [name,[en,ar]] of Object.entries(examples))f.elements[name].placeholder=tr(en,ar);
    function paymentGuidance(){const kind=f.elements.kind.value,mode=f.elements.checkout_mode.value;const copy=kind==='googlepay'?['Create a checkout link with a payment processor that supports Google Pay. Paste its HTTPS URL and select the matching plan/currency. Enable only after testing.','أنشئ رابط دفع لدى مزود يدعم Google Pay. أدخل رابط HTTPS وحدد الخطة والعملة المطابقتين. فعّله بعد الاختبار فقط.']:mode==='paypal'?['Backend setup required: PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_MERCHANT_ID, PAYPAL_ENVIRONMENT=sandbox, PUBLIC_BASE_URL. Put values in the private backend environment and restart. Use PAYPAL_SANDBOX_DECLINE=true for a sandbox-issued decline test; never in live. Email alone does not connect the merchant API.','يلزم إعداد الخلفية: PAYPAL_CLIENT_ID وPAYPAL_CLIENT_SECRET وPAYPAL_MERCHANT_ID وPAYPAL_ENVIRONMENT=sandbox وPUBLIC_BASE_URL. ضع القيم في بيئة الخلفية الخاصة وأعد التشغيل. لاختبار رفض تجريبي استخدم PAYPAL_SANDBOX_DECLINE=true في Sandbox فقط. البريد وحده لا يربط واجهة التاجر.']:mode==='link'?['Create a real payment link in your merchant service. Match its price and currency to the selected plan. The client pays on that service, then submits a receipt. Administration verifies payment before activation.','أنشئ رابط دفع حقيقي من خدمة التاجر. طابق السعر والعملة مع الخطة المختارة. يدفع العميل في صفحة الخدمة ثم يرسل مرجع الإيصال، وتتحقق الإدارة قبل التفعيل.']:kind==='binance'?['Enter your confirmed Binance receiving email or UID. State the accepted asset/network and exact amount in instructions. Check the actual transaction in Binance before confirming a receipt. This is a manual transfer, not Binance Pay API.','أدخل بريد استلام Binance أو UID الموثق. وضح العملة والشبكة والمبلغ في التعليمات. تحقق من العملية داخل Binance قبل تأكيد الإيصال. هذا تحويل يدوي وليس ربط Binance Pay API.']:['Enter the real recipient name, account number/address, currency and transfer instructions. Customers submit references; administration checks the actual receipt. Never enter card details or private keys.','أدخل اسم المستفيد ورقم الحساب أو العنوان والعملة وتعليمات التحويل الحقيقية. يرسل العميل مرجع العملية وتتحقق الإدارة من الاستلام. لا تدخل بيانات بطاقات أو مفاتيح خاصة.'];guidance.textContent=tr(...copy);}

    function methodFields(){const kind=f.elements.kind.value;for(const name of ['bank_name','network'])f.elements[name].parentElement.hidden=name==='bank_name'?kind!=='bank':!['wallet','binance'].includes(kind);}
    const originalMethodFields=methodFields;methodFields=function(){originalMethodFields();const linked=f.elements.checkout_mode.value==='link';for(const name of ['payment_url','plan_id']){f.elements[name].parentElement.hidden=!linked;f.elements[name].required=linked&&f.elements.enabled.value==='true';}f.elements.bank_shortcut.parentElement.hidden=f.elements.kind.value!=='bank';paymentGuidance();};f.elements.enabled.onchange=methodFields;f.elements.checkout_mode.onchange=methodFields;f.elements.bank_shortcut.onchange=()=>{if(f.elements.bank_shortcut.value){f.elements.bank_name.value=f.elements.bank_shortcut.value;f.elements.label.value=f.elements.bank_shortcut.value;}};f.elements.kind.onchange=()=>{if(f.elements.kind.value==='googlepay')f.elements.checkout_mode.value='link';methodFields();};methodFields();
    editor.append(button(tr('New method','وسيلة جديدة'),()=>{editing=null;f.reset();methodFields();f.openDialog()}));
    const presets=node('div','','manage-actions');editor.append(node('p',tr('Start with an example below. Examples are disabled drafts: replace every example value and configure the provider before enabling.','ابدأ بأحد الأمثلة أدناه. الأمثلة مسودات معطّلة: استبدل القيم وأكمل إعداد المزود قبل التفعيل.')),presets);
    for(const [label,kind,mode,bank] of [['PayPal','paypal','paypal',''],['Google Pay','googlepay','link',''],['Binance','binance','manual',''],['Al-Qutaibi','bank','manual','Al-Qutaibi'],['Al-Kuraimi','bank','manual','Al-Kuraimi']])presets.append(button(tr('Example: '+label,'مثال: '+label),()=>{editing=null;f.reset();const draft={kind,label,checkout_mode:mode,enabled:'false',currency:'USD',bank_name:bank,account_name:'EXAMPLE_REPLACE_ACCOUNT_NAME',account_reference:kind==='googlepay'?'':'EXAMPLE_REPLACE_RECEIVING_ACCOUNT',network:kind==='binance'?'EXAMPLE_REPLACE_ASSET_AND_NETWORK':'',payment_url:mode==='link'?'https://checkout.example.com/your-plan':'',plan_id:'',instructions:tr('EXAMPLE: replace receiver details, specify the accepted currency/asset and exact amount; verify receipt before activation.','مثال: استبدل بيانات المستفيد وحدد العملة والمبلغ، وتحقق من الاستلام قبل التفعيل.')};for(const [name,value] of Object.entries(draft))f.elements[name].value=value;methodFields();f.openDialog();}));

    // Combined catalogue above owns the saved-method list; no duplicate rows.
    if(!items.length)box.append(node('p',tr('No saved methods','لا توجد وسائل محفوظة')));
    if(!platform){const receiving=section(body,tr('Platform receiving methods','وسائل الاستلام في المنصة'));for(const m of await api('/api/billing/available-methods'))row(receiving,m.label,Object.values(m.details).filter(Boolean).join(' · '))}
  }
  async function previewRepositorySettings(body){
    const box=section(body,tr('Preview workflow repositories','مستودعات إجراءات المعاينة'));
    box.classList.add('preview-settings-card');
    const header=node('div','','preview-settings-head'),heading=box.querySelector('h2');
    const summary=node('div'),status=node('p','','preview-settings-notice');
    status.setAttribute('role','status');
    const endpoint='/api/admin/github-preview-repository';
    let saved=null,busy=false,loaded=false;
    const exclusive=async(run)=>{if(busy)return;busy=true;try{await run();}finally{busy=false;}};
    const action=(icon,label,run,danger=false)=>{
      const b=button(label,run);b.className='icon-btn preview-settings-action'+(danger?' is-danger':'');
      b.title=label;b.setAttribute('aria-label',label);
      if(icon==='refresh'){
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.8');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
        const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1');svg.append(path);b.replaceChildren(svg);
      }else b.replaceChildren(gridIcon(icon,label));
      return b;
    };
    function modal(title,content){
      const d=node('dialog','','action-form-dialog preview-settings-dialog'),head=node('div','','action-dialog-head'),inner=node('div','','action-dialog-body');
      const close=button(tr('Close','إغلاق'),()=>{if(!busy)d.close();});close.className='button ghost';
      head.append(node('h2',title),close);inner.append(content);d.append(head,inner);
      d.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
      d.addEventListener('close',()=>d.remove(),{once:true});
      box.append(d);d.showModal();return d;
    }
    function editor(isNew,selected=null){
      if(!loaded||busy)return;
      const form=node('form','','manage-form'),name=input(form,tr('Private repository','المستودع الخاص'),'repository','text',isNew?'':selected?.repository?.full_name||'');
      name.placeholder='owner/repository';name.required=true;name.dir='ltr';
      const app=input(form,'App ID','app_id','number',isNew?'':selected?.app_id||'');
      const installation=input(form,'Installation ID','installation_id','number',isNew?'':selected?.installation_id||'');
      for(const field of [app,installation]){field.min='1';field.step='1';field.required=true;field.dir='ltr';}
      const key=input(form,tr('Private key (.pem)','المفتاح الخاص (.pem)'),'private_key','file');key.accept='.pem';
      key.required=isNew||!selected?.key_configured;
      form.append(node('small',isNew?tr('The repository is saved after verification. Choose which repository is active.','يُحفظ المستودع بعد التحقق ويمكنك اختيار المستودع النشط.'):tr('Leave the key empty to keep the saved key.','اترك المفتاح فارغًا للاحتفاظ بالمفتاح المحفوظ.')));
      const alert=node('p');alert.setAttribute('role','alert');
      const actions=node('div','','action-form-actions'),save=node('button',tr('Save information','حفظ المعلومات'),'button');save.type='submit';
      actions.append(save,button(tr('Cancel','إلغاء'),()=>{if(!busy)d.close();}));form.append(alert,actions);
      const d=modal(isNew?tr('Add new repository','إضافة مستودع جديد'):tr('Edit repository','تعديل المستودع'),form);
      form.onsubmit=event=>{event.preventDefault();return exclusive(async()=>{
        save.disabled=true;alert.textContent='';
        try{
          const file=key.files[0];
          if(file&&file.size>32768)throw new Error(tr('Key file too large','ملف المفتاح كبير جدًا'));
          const payload={operation:'save',previous_repository:isNew?null:selected.repository.full_name,repository:name.value.trim(),app_id:Number(app.value),installation_id:Number(installation.value),private_key:file?await file.text():null};
          try{render(await api(endpoint,{method:'PUT',body:JSON.stringify(payload)}));status.textContent=tr('Settings verified and saved','تم التحقق وحفظ المعلومات بنجاح');d.close();}
          finally{payload.private_key=null;}
        }catch(error){alert.textContent=error.message;}finally{key.value='';save.disabled=false;}
      });};
    }
    const add=button(tr('+ Add new','+ إضافة جديد'),()=>editor(true));add.className='button';add.disabled=true;
    header.append(heading,add);box.prepend(header);
    function details(selected){
      const content=node('div','','preview-settings-details');
      for(const [label,value] of [[tr('Repository','المستودع'),selected.repository.full_name],['App ID',selected.app_id||'—'],['Installation ID',selected.installation_id||'—'],[tr('Private key','المفتاح الخاص'),selected.key_configured?tr('Saved securely','محفوظ بشكل آمن'):tr('Not configured','غير مهيأ')]]){
        const line=node('div');line.append(node('strong',label),node('span',String(value)));content.append(line);
      }
      modal(tr('Repository details','تفاصيل المستودع'),content);
    }
    function render(data){
      saved=data;loaded=true;add.disabled=false;summary.replaceChildren();
      const table=node('table','','manage-grid'),wrap=node('div','','manage-grid-wrap'),head=node('thead'),hr=node('tr'),tbody=node('tbody');
      for(const label of [tr('Repository','المستودع'),tr('Status','الحالة'),tr('Actions','الإجراءات')])hr.append(node('th',label));
      head.append(hr);table.append(head,tbody);wrap.append(table);summary.append(wrap);
      const rows=data.repositories||[];
      if(!rows.length){const r=node('tr'),cell=node('td',tr('No repository linked','لا يوجد مستودع مرتبط'));cell.colSpan=3;r.append(cell);tbody.append(r);return;}
      for(const selected of rows){
        const r=node('tr'),name=node('td',selected.repository.full_name),state=node('td'),actions=node('td'),controls=node('div','','manage-actions');
        name.dir='ltr';name.style.textAlign='start';
        state.append(node('span',selected.key_configured?(selected.active?tr('Active','نشط'):tr('Linked','مرتبط')):tr('Key required','المفتاح مطلوب'),selected.key_configured?'preview-connected':'preview-pending'));
        const update=async(operation)=>exclusive(async()=>{
          render(await api(endpoint,{method:'PUT',body:JSON.stringify({operation,repository:selected.repository.full_name})}));
          status.textContent=operation==='activate'?tr('Active repository updated','تم تغيير المستودع النشط'):tr('Connection and Actions permission verified','تم التحقق من الربط وصلاحية Actions');
        });
        controls.append(action('icon-eye',tr('View details','عرض التفاصيل'),()=>{if(!busy)details(selected);}),action('icon-edit',tr('Edit','تعديل'),()=>editor(false,selected)),action('refresh',tr('Verify connection','التحقق من الربط'),()=>update('verify')));
        if(!selected.active&&selected.key_configured)controls.append(button(tr('Activate','تفعيل'),()=>update('activate')));
        controls.append(action('icon-trash',tr('Unlink','إلغاء الربط'),()=>exclusive(async()=>{
          if(!await window.confirmAction(tr('Unlink this preview repository and remove its saved key?','إلغاء ربط هذا المستودع وحذف مفتاحه المحفوظ؟')))return;
          render(await api(endpoint,{method:'PUT',body:JSON.stringify({operation:'unlink',repository:selected.repository.full_name})}));status.textContent=tr('Repository unlinked','تم إلغاء الربط');
        }),true));actions.append(controls);r.append(name,state,actions);tbody.append(r);
      }
    }
    box.append(summary,status);
    try{render(await api(endpoint));}catch(error){status.textContent=error.message;}
  }

  async function libraries(body,platform=false){
    if(!platform||!admin())return;
    const owner=currentUser.id, root=node('div','','library-console');
    body.append(root);
    const head=node('div','','library-heading'), heading=node('div');
    heading.append(node('h1',tr('Library management','إدارة المكتبات')),node('p',tr('Manage approved runtime packages, installed fonts and library requests.','إدارة حزم التشغيل المعتمدة والخطوط المثبتة وطلبات المكتبات.')));
    const refreshAll=button(tr('Refresh inventory','تحديث الجرد'),()=>refresh());
    refreshAll.prepend(node('span','↻','library-refresh-symbol'));
    const exportActions=node('div','','manage-actions');
    exportActions.append(refreshAll,button('CSV',()=>exportInventory('csv')),button('MD',()=>exportInventory('md')));
    head.append(heading,exportActions);
    const metrics=node('div','','library-metrics'), status=node('p','','library-status');
    status.setAttribute('role','status');
    const tabs=node('div','','library-tabs'), panel=node('div'), requests=node('div');
    root.append(head,metrics,status,tabs,panel,requests);
    const catalog=[
      ['React','react','Frontend'],['Vue','vue','Frontend'],['Svelte','svelte','Frontend'],
      ['Tailwind CSS','tailwindcss','CSS'],['Bootstrap','bootstrap','CSS'],
      ['Radix UI','@radix-ui/react-dialog','UI'],['Lucide','lucide-react','Icons'],
      ['Material UI','@mui/material','UI'],['Recharts','recharts','Charts'],
      ['Chart.js','chart.js','Charts'],['Axios','axios','HTTP'],['Zod','zod','Validation'],
      ['React Router','react-router-dom','Routing'],['Zustand','zustand','State'],
      ['TanStack Query','@tanstack/react-query','Data'],['React Hook Form','react-hook-form','Forms'],
      ['Express','express','Server'],['PostgreSQL driver','pg','Server'],
      ['Day.js','dayjs','Dates'],['ExcelJS','exceljs','Export'],['jsPDF','jspdf','Export']
    ];
    let data={packages:[],fonts:[]}, active='npm', pageIndex=0, query='', category='all', layout='cards';
    const alive=()=>currentUser?.id===owner&&body.contains(root);
    const iconButton=(icon,title,action)=>{const b=button('',action);b.title=title;b.setAttribute('aria-label',title);b.append(gridIcon(icon,title));return b};
    const choices=[['npm',tr('Packages','المكتبات'),'icon-file'],['fonts',tr('Fonts','الخطوط'),'icon-edit'],['suggested',tr('Suggested','المقترحة'),'icon-star'],['requests',tr('Requests & history','الطلبات والسجل'),'icon-clock']];
    const tabButtons=[];
    for(const [id,label,icon] of choices){const b=node('button',label,'button ghost');b.type='button';b.prepend(gridIcon(icon,label));b.onclick=()=>{active=id;pageIndex=0;query='';category='all';render()};tabs.append(b);tabButtons.push([id,b])}
    const search=node('input');search.type='search';search.placeholder=tr('Search name or version','البحث بالاسم أو الإصدار');search.setAttribute('aria-label',search.placeholder);
    const filter=node('select');filter.setAttribute('aria-label',tr('Category','التصنيف'));
    const toolbar=node('div','','library-toolbar'), items=node('div'), pager=node('div','','library-pager');
    const mode=button(tr('Switch view','تغيير العرض'),()=>{layout=layout==='cards'?'table':'cards';show()});mode.prepend(gridIcon('icon-eye'));
    toolbar.append(search,filter,mode);panel.append(toolbar,items,pager);
    search.oninput=()=>{query=search.value;pageIndex=0;show()};filter.onchange=()=>{category=filter.value;pageIndex=0;show()};
    async function exportInventory(format){
      try{
        const report=await api('/api/admin/preview-library');
        if(!alive())return;
        const packages=(report.packages||[]).map(p=>['npm',p.name,p.version,p.bytes,'',p.archive_id||'']);
        const fonts=(report.fonts||[]).map(p=>['font',p.name,p.version||'',p.bytes,p.files,'']);
        const rows=[...packages,...fonts];
        const headings=['Type','Name','Version','Bytes','Font files','Archive ID'];
        const state=!report.available?'unavailable':report.complete===false?'partial':'complete';
        const metadata=[['Inventory status',state],['Reported archive count',report.archive_count??''],['Identified npm archives',packages.length],['Unidentified archives',report.unidentified??''],['Font families',fonts.length],['Scanned bytes',report.bytes??''],['Limit bytes',report.limit_bytes??'']];
        const csv=v=>{let t=String(v??'');if(/^[=+\-@\t\r]/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"'};
        const md=v=>String(v??'').replace(/[|\\]/g,'\\$&').replace(/[\r\n]+/g,' ').replace(/[<>]/g,c=>c==='<'?'&lt;':'&gt;');
        let text, mime;
        if(format==='csv'){
          text='\ufeff'+[...metadata.map(x=>['Summary',...x,'','','']),headings,...rows].map(x=>x.map(csv).join(',')).join('\r\n');mime='text/csv;charset=utf-8';
        }else{
          text='# Library inventory\n\n'+metadata.map(x=>'- '+md(x[0])+': '+md(x[1])).join('\n')+'\n\n| '+headings.join(' | ')+' |\n| '+headings.map(()=> '---').join(' | ')+' |\n'+rows.map(x=>'| '+x.map(md).join(' | ')+' |').join('\n')+'\n';mime='text/markdown;charset=utf-8';
        }
        const url=URL.createObjectURL(new Blob([text],{type:mime})), a=node('a');
        a.href=url;a.download='library-inventory-'+new Date().toISOString().slice(0,10)+'.'+format;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
        if(state!=='complete')status.textContent=tr('Exported identified records; inventory is not complete.','تم تصدير السجلات المعروفة؛ الجرد غير مكتمل.');
      }catch(error){if(alive())status.textContent=error.message}
    }
    const mib=n=>(Number(n||0)/1048576).toFixed(2)+' MiB';
    const kib=n=>(Number(n||0)/1024).toFixed(1)+' KiB';
    function stats(){
      metrics.replaceChildren();
      for(const [label,value,icon] of [[tr('Package archives','أرشيفات المكتبات'),data.archive_count??'—','icon-file'],[tr('Storage used / limit','المساحة المستخدمة / الحد'),mib(data.bytes)+' / '+mib(data.limit_bytes),'icon-database'],[tr('Installed fonts','الخطوط المثبتة'),data.fonts?.length||0,'icon-edit'],[tr('Unidentified','غير معرّفة'),data.unidentified??'—','icon-shield']]){
        const card=node('div','','provider-grid-card library-metric');card.append(gridIcon(icon,label),node('small',label),node('strong',String(value)));metrics.append(card);
      }
    }
    function allRecords(){
      if(active==='fonts')return (data.fonts||[]).map(p=>({...p,kind:'font',version:[p.version,p.files+' WOFF2'].filter(Boolean).join(' · '),category:'Fonts'}));
      if(active==='suggested')return catalog.map(([name,pkg,cat])=>({name,pkg,category:cat,kind:'suggested',installed:(data.packages||[]).some(p=>p.name===pkg)}));
      return (data.packages||[]).map(p=>({...p,kind:'npm',category:p.name.startsWith('@')?p.name.split('/')[0]:'npm'}));
    }
    function details(p){
      const summary=[p.name,p.pkg||'',p.version||'',p.bytes!=null?kib(p.bytes):'',p.kind==='suggested'?tr('Build in GitHub Actions; local runtime preparation requires approval.','البناء في GitHub Actions؛ تجهيز التشغيل المحلي يحتاج موافقة.'):tr('Read-only installed inventory.','جرد مثبت للقراءة فقط.')].filter(Boolean).join('\n');
      const dialog=node('dialog','','library-details-dialog'), content=node('div','','library-package-content');
      content.append(node('h2',tr('Library details','تفاصيل المكتبة')),node('p',summary));
      const close=button(tr('Close','إغلاق'),()=>dialog.close());content.append(close);dialog.append(content);
      document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
      toast(summary);
    }
    function show(){
      if(!alive())return;
      items.replaceChildren();pager.replaceChildren();
      const q=query.trim().toLowerCase();
      const matches=allRecords().filter(p=>(category==='all'||p.category===category)&&[p.name,p.pkg,p.version,p.category].join(' ').toLowerCase().includes(q));
      const size=12,pages=Math.max(1,Math.ceil(matches.length/size));pageIndex=Math.min(pageIndex,pages-1);
      const records=matches.slice(pageIndex*size,pageIndex*size+size);
      const grid=node('div','',layout==='cards'?'provider-connected-grid library-grid':'library-table');
      for(const p of records){
        const name=p.name, meta=[p.pkg,p.version,p.bytes!=null?kib(p.bytes):''].filter(Boolean).join(' · ');
        const label=p.kind==='suggested'?(p.installed?tr('Detected locally','موجود محلياً'):tr('Suggested','مقترحة')):tr('Installed','مثبتة');
        const actions=[iconButton('icon-eye',tr('Details','التفاصيل'),()=>details(p)),iconButton('icon-clock',tr('Refresh inventory','تحديث الجرد'),()=>refresh())];
        if(p.kind==='suggested')actions.push(iconButton('icon-link',tr('Copy package name','نسخ اسم الحزمة'),()=>navigator.clipboard.writeText(p.pkg)));
        if(layout==='table'){row(grid,name,meta+' · '+label,actions);continue}
        const card=node('article','','provider-grid-card library-package-card'), content=node('div','','library-package-content');
        const mark=node('span','','provider-brand-mark library-brand');mark.append(gridIcon(p.kind==='font'?'icon-edit':'icon-file',name));
        const brand=node('div','','library-brand-row');brand.append(mark,node('span',label,'provider-card-state'+(p.kind==='suggested'&&!p.installed?' provider-state-off':'')));
        content.append(brand,node('strong',name,'library-package-name'),node('small',meta||p.category),node('small',p.category,'library-category'));
        const quick=node('div','','provider-card-actions');quick.append(...actions);card.append(content,quick);grid.append(card);
      }
      items.append(grid);
      if(!matches.length)items.append(node('p',tr('No matching records','لا توجد نتائج مطابقة'),'library-empty'));
      const prev=button(tr('Previous','السابق'),()=>{pageIndex--;show()}),next=button(tr('Next','التالي'),()=>{pageIndex++;show()});
      prev.disabled=pageIndex===0;next.disabled=pageIndex>=pages-1;
      pager.append(prev,node('span',String(pageIndex+1)+' / '+pages+' · '+matches.length+' '+tr('records','سجل')),next);
    }
    function render(){
      for(const [id,b] of tabButtons){b.classList.toggle('active',active===id);b.setAttribute('aria-pressed',String(active===id))}
      panel.hidden=active==='requests';requests.hidden=active!=='requests';if(active==='requests')return;
      search.value=query;filter.replaceChildren(new Option(tr('All categories','جميع التصنيفات'),'all'));
      for(const name of [...new Set(allRecords().map(p=>p.category))].sort())filter.add(new Option(name,name));
      filter.value=category;show();
    }
    async function refresh(){
      status.textContent=tr('Loading library inventory…','جارٍ تحميل جرد المكتبات…');
      try{
        const result=await api('/api/admin/preview-library');
        if(!alive())return;data=result;stats();render();
        status.textContent=!data.available?tr('Central npm library unavailable','مكتبة npm المركزية غير متاحة'):data.complete===false?tr('Partial inventory; some archives could not be identified within scan limits.','جرد جزئي؛ تعذر تعريف بعض الأرشيفات ضمن حدود الفحص.'):tr('Inventory loaded','تم تحميل الجرد');
      }catch(error){if(alive())status.textContent=error.message}
    }
    stats();render();await refresh();
    if(alive())await previewPackageApprovals(requests,refresh);
  }

  async function previewPackageApprovals(body,onApproved=async()=>{}){
    const box=section(body,tr('Shared preview library approvals','موافقات مكتبة المعاينة المشتركة'));
    box.id='previewPackageApprovals';
    const states={approved:['Approved','معتمد'],pending:['Pending','بانتظار الموافقة'],rejected:['Declined','مرفوض']};
    const list=node('div'), status=node('p');
    status.setAttribute('role','status');
    const endpoint='/api/admin/preview-package-requests';
    async function refresh(){
      const requests=await api(endpoint);
      list.replaceChildren();
      if(!requests.length){list.append(node('p',tr('No package requests','لا توجد طلبات مكتبات')));return;}
      for(const request of requests){
        const details=node('details'), count=request.packages?.length||0;
        details.append(node('summary',request.framework+' · '+request.workspace_id+' · '+count+' · '+tr(...(states[request.state]||states.pending))));
        const packages=node('ul');
        for(const item of request.packages||[]){
          packages.append(node('li',item.package+(item.version?' @ '+item.version:'')+' · '+(item.reason==='registry_metadata'?tr('Registry metadata required','بيانات السجل مطلوبة'):tr('Archive missing','الأرشيف غير موجود'))));
        }
        details.append(node('p',tr('Customer: ','العميل: ')+(request.customer_name||request.user_id)),node('p',tr('Project: ','المشروع: ')+(request.project_name||request.workspace_id)),node('p',tr('Reason: Required runtime dependencies are missing from the approved library.','السبب: اعتماديات تشغيل مطلوبة غير موجودة في المكتبة المعتمدة.')),packages);
        if(request.request_justification)details.append(node('p',tr('Request justification: ','مبرر الطلب: ')+request.request_justification));
        if(request.decision_comment)details.append(node('p',tr('Decision comment: ','تعليق القرار: ')+request.decision_comment));
        if(request.state==='pending'){
          const label=node('label',tr('Decision comment','تعليق القرار')), comment=node('textarea');
          comment.maxLength=1000;comment.rows=3;label.append(comment);details.append(label);
          details.append(button(tr('Approve missing packages','الموافقة على المكتبات الناقصة'),async()=>{
            if(!await window.confirmAction(tr('Download only the missing verified public packages for this exact project revision to the shared library?','تنزيل المكتبات العامة الناقصة فقط، بعد التحقق منها، إلى المكتبة المشتركة لهذا الإصدار المحدد من المشروع؟')))return;
            status.textContent=tr('Preparing approved packages…','جارٍ تجهيز المكتبات المعتمدة…');
            try{
              const result=await api(endpoint+'/'+encodeURIComponent(request.workspace_id)+'/approve',{method:'POST',body:JSON.stringify({source_digest:request.source_digest,confirm:true,comment:comment.value.trim()})});
              status.textContent=tr('Verified packages: ','عدد المكتبات المتحقق منها: ')+result.verified_packages;
              await refresh();
              await onApproved();
            }catch(error){status.textContent=error.message;throw error;}
          }),button(tr('Decline request','رفض الطلب'),async()=>{
            if(!await window.confirmAction(tr('Decline the package request for this project revision?','رفض طلب المكتبات لهذا الإصدار من المشروع؟')))return;
            await api(endpoint+'/'+encodeURIComponent(request.workspace_id)+'/reject',{method:'POST',body:JSON.stringify({source_digest:request.source_digest,confirm:true,comment:comment.value.trim()})});
            status.textContent=tr('Package request declined.','رُفض طلب المكتبات.');
            await refresh();
          }));
        }
        list.append(details);
      }
    }
    box.append(button(tr('Refresh requests','تحديث الطلبات'),refresh),status,list);
    const history=section(body,tr('Library decision history','سجل قرارات المكتبات'));
    const historyRows=node('div'), historyStatus=node('p');
    async function refreshHistory(){
      const records=await api('/api/admin/preview-library/history');
      historyRows.replaceChildren();
      const table=node('div');
      for(const item of records)row(table,tr(...(states[item.state]||states.pending))+' · '+new Date(item.created_at).toLocaleString(),item.user_id+' · '+item.workspace_id+' · '+[item.request_justification,item.decision_comment].filter(Boolean).join(' · '));
      historyRows.append(table);
      historyStatus.textContent=records.length?'':tr('No recorded decisions','لا توجد قرارات مسجلة');
    }
    history.append(button(tr('Refresh history','تحديث السجل'),refreshHistory),historyStatus,historyRows);
    try{await refreshHistory()}catch(error){historyStatus.textContent=error.message;}

    try{await refresh();}catch(error){status.textContent=error.message;}
  }

  async function connections(body,platform=false){const box=section(body,tr('GitHub connections','اتصالات GitHub'));if(platform){await previewRepositorySettings(body);const connections=await api('/api/admin/connections');const linked=await api('/api/github/admin/linked-repositories');const linkedBox=section(body,tr('Linked repositories','المستودعات المرتبطة'));for(const entry of linked)row(linkedBox,entry.repository,entry.user_id+' · '+(entry.detached?tr('Detached','مفصول'):tr('Linked','مربوط')),entry.detached?[]:[button(tr('Disconnect repository','فصل المستودع'),async()=>{if(!await window.confirmAction(tr('Disconnect this repository only? Files and GitHub account remain.','فصل هذا المستودع فقط؟ تبقى الملفات وحساب GitHub.')))return;await api('/api/github/admin/linked-repositories/'+entry.project_id,{method:'PUT',body:JSON.stringify({linked:false})});await open('connections',true);})]);if(!connections.length)box.append(node('p',tr('No customer GitHub connections yet. App settings are shown above.','لا توجد اتصالات GitHub للعملاء بعد. إعدادات التطبيق معروضة أعلاه.')));for(const c of connections)row(box,c.login,c.user_id,[button(tr('Disconnect','إلغاء الربط'),async()=>{if(!await window.confirmAction(tr('Disconnect this account and revoke its GitHub credentials? All project files remain.','فصل هذا الحساب وإبطال اعتمادات GitHub؟ تبقى جميع ملفات مشاريعه.')))return;await api('/api/admin/connections/'+c.user_id,{method:'DELETE'});await open('connections',true)})]);return}
    box.append(node('p',tr('Connect your own GitHub account and choose its repositories. This authorizes repository access only; your Gateway sign-in stays unchanged.','اربط حساب GitHub الخاص بك واختر مستودعاته. هذا تفويض للمستودعات فقط؛ يبقى تسجيل دخولك إلى Gateway كما هو.')));
    const status=await api('/api/github/status');row(box,status.github_login||status.account_login||tr('Not connected','غير متصل'),status.configured?tr('GitHub App configured','تطبيق GitHub مهيأ'):tr('Administrator must configure the GitHub App','يجب على الإدارة إعداد تطبيق GitHub'));
    window.renderGithubConfirmation(box,status,()=>open('connections'));
    const linkOwner=currentUser?.id;
    const authorize=button(tr('New GitHub connection','ربط GitHub جديد'),async()=>{
      await window.startFreshGithubConnection({isCurrent:()=>currentUser?.id===linkOwner});
    });authorize.disabled=!status.configured;box.append(authorize);
    box.append(node('p',tr('GitHub may remember its own browser login. Use “Use a different account” on GitHub to switch; Gateway cannot clear github.com cookies.','قد يتذكر GitHub تسجيل دخوله في المتصفح. اختر «Use a different account» لتغييره؛ لا يستطيع Gateway مسح جلسة github.com.')));
    if(!status.configured)box.append(node('p',tr('Repository connection will be available after the administrator saves the App credentials and configures secure credential storage. No customer API token is needed in this form.','سيصبح ربط المستودعات متاحًا بعد حفظ الإدارة بيانات التطبيق وإعداد التخزين الآمن للاعتمادات. لا تحتاج إلى إدخال رمز API خاص بك في هذا النموذج.')));
    for(const [en,ar] of [['Repositories','المستودعات'],['Branches','الفروع']]){const s=section(body,tr(en,ar));if(!status.connected)s.append(node('p',tr('Connect and authorize GitHub to access your repositories and branches.','اربط GitHub وفوّضه للوصول إلى مستودعاتك وفروعها.')));}
    if(status.connected){box.append(button(tr('Refresh repositories','تحديث المستودعات'),()=>open('connections')));box.append(button(tr('Disconnect GitHub','إلغاء ربط GitHub'),async()=>{if(!await window.disconnectGithubWithReview())return;await open('connections')}));
      const repos=await api('/api/github/repositories');let repository,branch;
      if(!repos.length){box.append(node('p',tr('No authorized repositories found. Review the repositories selected for the GitHub App in your GitHub account, then refresh.','لم توجد مستودعات مفوّضة. راجع المستودعات المختارة لتطبيق GitHub في حسابك على GitHub ثم حدّث القائمة.')));return}
      form(box,f=>{repository=select(f,tr('Repository','المستودع'),'repository',[['',tr('Choose repository','اختر مستودعًا')],...repos.filter(r=>!r.already_linked).map(r=>[r.full_name,r.full_name])]);repository.required=true;branch=select(f,tr('Branch','الفرع'),'branch',[]);branch.required=true;input(f,tr('Project name','اسم المشروع'),'project_name').required=true;repository.onchange=async()=>{branch.replaceChildren();if(!repository.value)return;try{for(const b of await api('/api/github/branches?repository='+encodeURIComponent(repository.value)))branch.add(new Option(b.name,b.name))}catch(e){toast(e.message)}}},tr('Create workspace','إنشاء مساحة عمل'),async values=>{const result=await api('/api/projects',{method:'POST',body:JSON.stringify({...values,source_type:'github'})});await openWorkspace(result.project,result.workspace)});
    }
  }
  async function providers(body,platform=false){
    const controller=new AbortController();body.providerController=controller;
    const view={owner:currentUser.id,workspaceId:body.dataset.connectionWorkspace||'',ready:false,refresh:null};body.providerView=view;
    const alive=()=>body.isConnected&&body.providerView===view&&currentUser?.id===view.owner;
    const box=section(body,tr('Connect verified providers','ربط المزوّدين الموثقين'));
    box.append(node('p',tr(
      'Enter a provider ID and your personal API key. Only connected providers and administrator-enabled platform models appear below.',
      'أدخل معرّف المزوّد ومفتاح API الشخصي. لن يظهر أدناه سوى اتصالاتك الخاصة والنماذج التي فعّلتها الإدارة.')));
    const progress=node('p','','provider-loading');progress.setAttribute('role','status');
    progress.setAttribute('aria-live','polite');box.append(progress);
    let openExistingModelPolicy=null;
    let refreshInventoryCounts=null;
    // Admin-only inventory controls reuse this SAME page and the SAME
    // persisted Pi catalog; customer workspaces never download the directory.
    {
      const canCurate=platform&&admin();
      const inventory=section(body,tr('Pi supported provider inventory','فهرس مزوّدات Pi المحفوظ'));
      const status=node('div',tr('Reading saved catalog counts…','جارٍ قراءة إحصائيات الفهرس المحفوظ…'),'provider-picker-help');
      status.setAttribute('role','status');
      const update=button(tr('Refresh provider catalogs','تحديث فهارس المزوّدين'),async()=>{
        update.disabled=true;
        status.textContent=tr('Refreshing the public directory and Pi catalog…','جارٍ تحديث دليل المزوّدين وفهرس Pi…');
        try{
          const result=await api('/api/admin/ai-catalog/refresh',{method:'POST'});
          await showInventory();
          if(!result.directory_refreshed)status.textContent+=' · '+tr('Public directory update failed','تعذّر تحديث الدليل العام');
          if(!result.pi_refreshed)status.textContent+=' · '+tr('Pi catalog update failed','تعذّر تحديث فهرس Pi');
        }catch(error){
          status.textContent=tr('Refresh failed; saved list was retained. ','تعذّر التحديث؛ بقيت القائمة المحفوظة. ')+(error.message||String(error));
        }finally{update.disabled=false;}
      });
      async function showInventory(){
        const data=await api('/api/admin/ai-catalog');
        if(!alive())return;
        status.replaceChildren();
        const counts=node('div','','provider-page-stats');
        for(const [label,value] of [
          [tr('Total active saved models','إجمالي النماذج النشطة المحفوظة'),data.active_models],
          [tr('Pi models','نماذج Pi'),data.pi_models],
          [tr('External models','النماذج الخارجية'),data.external_models],
          [tr('Saved Pi providers','مزودو Pi المحفوظون'),data.pi_providers],
          [tr('Searchable providers (not models)','المزودون المتاحون للبحث (ليس النماذج)'),data.directory_providers]
        ]){
          const metric=node('div','','provider-stat');
          metric.append(node('strong',Number.isInteger(value)?String(value):'—'),node('small',label));
          counts.append(metric);
        }
        status.append(counts);
        const detail=node('small');
        detail.textContent=
          tr('Public directory last updated: ','آخر تحديث للدليل العام: ')+
          (data.directory_synced_at?new Date(data.directory_synced_at).toLocaleString(lang):tr('Pending','لم يكتمل بعد'))+
          ' · '+tr('Last successful update: ','آخر تحديث ناجح: ')+
          (data.last_synced_at?new Date(data.last_synced_at).toLocaleString(lang):tr('Pending','لم يكتمل بعد'))+
          ' · '+tr('Automatic: every 14 days','تلقائي: كل 14 يومًا');
        status.append(detail);
      }
      if(canCurate){refreshInventoryCounts=showInventory;inventory.append(status,update);}
      // Admin curation: discover all Pi-known models for the selected provider
      // only on an explicit click, then enforce the saved selection server-side.
      const curate=document.createElement('details');
      curate.append(node('summary',canCurate?tr('Administrator model policy','سياسة النماذج للإدارة'):tr('Browse provider models','تصفح نماذج المزوّدين')));
      inventory.append(curate);
      const providerPick=document.createElement('select');
      const placeholder=document.createElement('option');
      placeholder.value='';
      placeholder.textContent=tr('Choose a provider…','اختر المزوّد…');
      providerPick.append(placeholder);
      const modelStatus=node('p',tr('Choose a provider, then load its complete Pi catalog.',
        'اختر المزوّد، ثم اجلب جميع نماذجه من Pi.'),'provider-picker-help');
      modelStatus.setAttribute('role','status');
      const modelControls=node('div');modelControls.hidden=true;
      const search=document.createElement('input');
      search.type='search';
      search.placeholder=tr('Find a model…','ابحث عن نموذج…');
      const modelsList=node('div','','provider-model-catalog');
      modelsList.style.maxHeight='420px';
      modelsList.style.overflowY='auto';
      modelsList.style.padding='8px';
      const selection=new Map();
      const makeControl=(text,fn)=>{
        const control=document.createElement('button');
        control.type='button';control.textContent=text;
        control.addEventListener('click',fn);
        return control;
      };
      const setChecked=value=>{
        for(const box of selection.values())box.checked=value;
      };
      const saveModels=makeControl(tr('Save selected models','حفظ النماذج المحددة'),async()=>{
        saveModels.disabled=true;
        modelStatus.textContent=tr('Saving administrator selection…','جارٍ حفظ اختيارات الإدارة…');
        try{
          const ids=[...selection].filter(([,box])=>box.checked).map(([id])=>id);
          await api('/api/admin/ai-catalog/providers/'+encodeURIComponent(providerPick.value)+'/selection',{
            method:'PUT',body:JSON.stringify({model_ids:ids,restricted:true})
          });
          modelStatus.textContent=tr('Allowed model selection saved and enforced.',
            'تم حفظ النماذج المسموحة وتطبيق الصلاحيات.');
        }catch(error){modelStatus.textContent=error.message||String(error);}
        finally{saveModels.disabled=false;}
      });
      const resetModels=makeControl(tr('Allow all Pi models (remove restriction)',
        'السماح بكل نماذج Pi (إزالة التقييد)'),async()=>{
        resetModels.disabled=true;
        try{
          await api('/api/admin/ai-catalog/providers/'+encodeURIComponent(providerPick.value)+'/selection',{
            method:'PUT',body:JSON.stringify({model_ids:[],restricted:false})
          });
          setChecked(true);
          modelStatus.textContent=tr('This provider is unrestricted by model selection.',
            'تمت إزالة تقييد نماذج هذا المزوّد.');
        }catch(error){modelStatus.textContent=error.message||String(error);}
        finally{resetModels.disabled=false;}
      });
      const toolbar=node('div','','provider-model-toolbar');
      const catalogPrice=document.createElement('select');
      catalogPrice.setAttribute('aria-label',tr('Filter by price','تصفية بحسب السعر'));
      for(const [value,label] of [
        ['',tr('All prices','كل الأسعار')],['free',tr('Free','مجاني')],
        ['paid',tr('Paid','مدفوع')],['unknown',tr('Price unknown','السعر غير معروف')]
      ])catalogPrice.add(new Option(label,value));
      const shownModels=node('span');
      shownModels.setAttribute('role','status');
      toolbar.append(search,catalogPrice,shownModels);
      if(canCurate)toolbar.append(
        makeControl(tr('Select all','تحديد الكل'),()=>setChecked(true)),
        makeControl(tr('Select none','إلغاء الكل'),()=>setChecked(false)),
        saveModels,resetModels);
      modelControls.append(toolbar,modelsList);
      async function readModels(refreshCatalog){

        const providerId=providerPick.value;
        if(!providerId)return;
        providerPick.disabled=true;
        loadModels.disabled=true;
        loadSavedModels.disabled=true;
        modelControls.hidden=true;
        modelStatus.textContent=tr('Reading models from installed Pi…',
          'جارٍ تحميل كتالوج النماذج…');
        try{
          const base=canCurate?'/api/admin/ai-catalog/providers/':'/api/opencode/catalog/providers/';
          const data=await api(base+encodeURIComponent(providerId)+
            (canCurate&&refreshCatalog?'/models?refresh=true':'/models'));
          if(!alive())return;
          selection.clear();modelsList.replaceChildren();
          const fragment=document.createDocumentFragment();
          for(const item of data.models||[]){
            const line=document.createElement('label');
            line.className='provider-model-choice';
            line.dataset.price=item.price_type||'unknown';
            const box=document.createElement('input');box.type='checkbox';
            box.checked=item.selected===true;
            const name=document.createElement('span');
            name.textContent=(item.name||item.id)+' ('+item.id+')';
            const price=document.createElement('span');
            price.className='provider-model-tag';
            price.textContent=item.price_type==='free'
              ?tr('Free','مجاني'):item.price_type==='paid'
                ?tr('Paid','مدفوع'):tr('Price unknown','السعر غير معروف');
            box.hidden=!canCurate;
            line.append(box,name,price);fragment.append(line);
            selection.set(item.id,box);
          }
          modelsList.append(fragment);
          modelControls.hidden=false;
          filterCatalog();
          modelStatus.textContent=canCurate?tr('Select allowed models and save.',
            'حدد النماذج المسموحة ثم احفظ.'):'';
        }catch(error){modelStatus.textContent=error.message||String(error);}
        finally{loadModels.disabled=false;loadSavedModels.disabled=false;providerPick.disabled=false;}
      }
      const loadModels=makeControl(tr('Load all provider models','جلب جميع نماذج المزوّد'),()=>readModels(true));
      const loadSavedModels=makeControl(tr('Read saved models without refresh','قراءة النماذج المحفوظة دون تحديث'),()=>readModels(false));
      function filterCatalog(){
        const query=search.value.trim().toLowerCase();
        let shown=0;
        for(const checkbox of selection.values()){
          const row=checkbox.parentElement;
          row.hidden=(query&&!row.textContent.toLowerCase().includes(query))||
            (catalogPrice.value!==''&&row.dataset.price!==catalogPrice.value);
          if(!row.hidden)shown++;
        }
        shownModels.textContent=shown+' / '+selection.size+' '+tr('models','نموذج');
      }
      search.addEventListener('input',filterCatalog);
      catalogPrice.addEventListener('change',filterCatalog);
      providerPick.addEventListener('change',()=>{
        modelControls.hidden=true;
        selection.clear();
        modelsList.replaceChildren();
        modelStatus.textContent='';
      });
      curate.append(providerPick,loadModels,loadSavedModels,modelStatus,modelControls);
      let choicesPending=null;
      function ensureProviderChoices(){
        if(providerPick.options.length>1)return Promise.resolve();
        if(!choicesPending)choicesPending=api('/api/opencode/catalog/providers?pi_supported=true').then(data=>{
          if(!alive())return;
          for(const item of data.connectable||[]){
            const option=document.createElement('option');
            option.value=item.id;option.textContent=item.name||item.id;
            providerPick.append(option);
          }
        }).finally(()=>{choicesPending=null;});
        return choicesPending;
      }
      curate.addEventListener('toggle',()=>{
        if(curate.open)ensureProviderChoices().catch(error=>{if(alive())modelStatus.textContent=error.message||String(error);});
      });
      if(canCurate)openExistingModelPolicy=async providerId=>{
        await ensureProviderChoices();
        if(!alive()||!admin())return false;
        if(!Array.from(providerPick.options).some(option=>option.value===providerId))
          throw new Error(tr('Provider not available in the existing Pi policy.','المزود غير متاح في سياسة Pi الحالية.'));
        if(providerPick.disabled||saveModels.disabled||resetModels.disabled)
          throw new Error(tr('Finish the current model operation first.','أكمل عملية النماذج الحالية أولاً.'));
        curate.open=true;
        providerPick.value=providerId;
        providerPick.dispatchEvent(new Event('change'));
        return true;
      };
      if(canCurate)showInventory().catch(error=>{if(alive())status.textContent=error.message||String(error);});
    }
    if(platform&&admin()){
      const defaultBox=section(body,tr('Default model for customers','النموذج الافتراضي للعملاء'));
      const status=node('p');
      status.setAttribute('role','status');
      const choose=button(tr('Choose provider and model','اختيار المزوّد والنموذج'),async()=>{
        const [catalog,connected]=await Promise.all([
          api('/api/admin/ai-defaults'),accountCatalogRows()
        ]);
        if(!alive())return;
        const published=catalog.active_models||{};
        const providers=connected.filter(p=>p.connected||published[p.id]?.length);
        if(!providers.length){
          status.textContent=tr('Connect a provider first.','اربط مزوّدًا أولًا.');
          return;
        }
        const preferred=catalog.preferred_customer_model;
        const host=node('div');
        const title=node('h2',tr('Default model for customers','النموذج الافتراضي للعملاء'));
        title.hidden=true;
        host.append(title);
        defaultBox.append(host);
        let providerField,modelField,notice;
        const picker=form(host,fields=>{
          providerField=select(fields,tr('Provider','المزوّد'),'provider_id',
            providers.map(p=>[p.id,p.name]));
          modelField=select(fields,tr('Model','النموذج'),'model_id',[]);
          providerField.required=modelField.required=true;
          modelField.dir='ltr';
          notice=node('p','','provider-picker-help');
          notice.setAttribute('role','status');
          fields.append(notice);
        },tr('Save default','حفظ الافتراضي'),async data=>{
          const result=await api('/api/admin/ai-defaults/preferred',{method:'PUT',body:JSON.stringify(data)});
          if(alive())showPreferred(result.preferred_customer_model);
        });
        const save=picker.querySelector('button[type="submit"]');
        const updateSave=()=>{save.disabled=!modelField.value;};
        function updateModels(){
          const provider=providers.find(p=>p.id===providerField.value);
          const available=new Set(published[provider?.id]||[]);
          const models=new Map((provider?.models||[]).map(m=>[m.id,m.name||m.id]));
          for(const id of available)if(!models.has(id))models.set(id,provider?.platform_model_names?.[id]||id);
          modelField.replaceChildren(new Option(tr('Choose a model','اختر نموذجًا'),''));
          for(const [id,label] of models){
            const eligible=available.has(id);
            const option=new Option(label+(eligible?'':tr(' · Unpublished',' · غير منشور')),id);
            option.disabled=!eligible;
            modelField.append(option);
          }
          if(provider?.id===preferred?.provider_id&&available.has(preferred.model_id)){
            modelField.value=preferred.model_id;
          }
          notice.textContent=available.size?
            tr('Choose a model published for customers.','اختر نموذجًا منشورًا للعملاء.'):
            tr('Publish a model from this provider to use it as the customer default.','انشر أحد نماذج هذا المزوّد لاختياره افتراضيًا للعملاء.');
          updateSave();
        }
        providerField.addEventListener('change',updateModels);
        modelField.addEventListener('change',updateSave);
        if(providers.some(p=>p.id===preferred?.provider_id))providerField.value=preferred.provider_id;
        updateModels();
        picker.formDialog?.addEventListener('close',()=>host.remove(),{once:true});
        picker.formDialog?.setAttribute('aria-label',tr('Default model for customers','النموذج الافتراضي للعملاء'));
        picker.dialogTrigger.hidden=true;
        picker.openDialog();
      });
      const clear=button(tr('Use automatic selection','استخدام الاختيار التلقائي'),async()=>{
        const result=await api('/api/admin/ai-defaults/preferred',{method:'PUT',body:'null'});
        showPreferred(result.preferred_customer_model);
      });
      function showPreferred(preferred){
        clear.hidden=!preferred;
        status.textContent=preferred?preferred.provider_id+' / '+preferred.model_id:
          tr('Automatic selection','الاختيار التلقائي');
      }
      defaultBox.append(status,choose,clear);
      showPreferred(null);
      api('/api/admin/ai-defaults').then(result=>{if(alive())showPreferred(result.preferred_customer_model);})
        .catch(error=>{if(alive())status.textContent=error.message;});
    }
    const connectedBox=section(body,tr('Connected providers and models','المزوّدون المربوطون والنماذج'));
    // Provider credentials are account-wide and must not switch projects.
    let snapshot=null;
    function newProviderBadge(until){
      const expires=Date.parse(until||'');
      if(!Number.isFinite(expires)||expires<=Date.now())return null;
      const badge=node('span',tr('New','جديد'),'provider-card-state provider-new-badge');
      badge.style.cssText='background:#dcfce7;color:#166534;border:1px solid #86efac;padding:3px 9px;border-radius:999px;font-weight:700;white-space:nowrap';
      badge.title=tr('Recently connected · until ','مضاف حديثاً · حتى ')+new Date(expires).toLocaleString(lang);
      return badge;
    }
    async function accountCatalogRows(){
      const result=await api('/api/opencode/catalog/providers?connected_only=true&include_connected_models=true');
      return (result.all||[]).filter(p=>p&&typeof p.id==='string').map(p=>({
        id:p.id,name:p.name||p.id,model_count:p.model_count||0,
        pi_model_count:p.pi_model_count||0,external_model_count:p.external_model_count||0,
        new_until:p.new_until||null,
        connected:p.connected===true,personal_connected:p.personal_connected===true,
        personal_status:p.personal_status||'not_connected',
        platform:p.platform===true,platform_models:p.platform_models||[],platform_model_names:p.platform_model_names||{},
        verified:p.verified===true,credit_status:p.credit_status||'unknown',
        connection_last4:p.connection_last4||null,allowed:p.allowed!==false,last_synced_at:p.last_synced_at||null,models:Object.values(p.models||{}).map(m=>({id:m.id,name:m.name||m.id,enabled:m.enabled===true}))
      }));
    }
    const message=(text,error=false)=>{
      progress.textContent=text;progress.classList.toggle('connection-error',error);
    };
    // Account-owned Gateway credential actions. No Pi auth.json mutations.
    let providerMutation=false;
    function providerLinkError(error){
      const reason=String(error?.message||'');
      if(/rejected this API key|invalid API key|invalid credential/i.test(reason))return tr(
        'The provider rejected this API key. Check that it belongs to the selected provider. The key was not saved.',
        'رفض المزوّد مفتاح API. تأكد من أن المفتاح صادر للمزوّد المختار. لم يُحفظ المفتاح.');
      if(error?.status===402||/insufficient balance/i.test(reason))return tr(
        'The provider reports insufficient credit. The key was not saved.',
        'أبلغ المزوّد عن عدم كفاية الرصيد. لم يُحفظ المفتاح.');
      if(error?.status===429||/rate limited/i.test(reason))return tr(
        'Verification is temporarily limited. Try again shortly. The key was not saved.',
        'التحقق محدود مؤقتًا. حاول بعد قليل. لم يُحفظ المفتاح.');
      if(error?.status===403||/denied access|denied API access/i.test(reason))return tr(
        'The provider denied API access. Check the key permissions and your provider plan. The key was not saved.',
        'رفض المزوّد الوصول إلى واجهة API. راجع صلاحيات المفتاح وخطتك لدى المزوّد. لم يُحفظ المفتاح.');
      if(error?.status===409)return tr('This provider is already connected.','هذا المزوّد مرتبط بحسابك بالفعل.');
      return tr('Could not verify this connection. Check the provider and try again.',
        'تعذّر التحقق من الاتصال. راجع المزوّد وحاول مرة أخرى.');
    }
    async function openGatewayLogin(p=null,replaceExisting=false){
      if(!alive()||providerMutation)return;
      const host=node('div'),f=node('form','','manage-form');
      const showKeyTools=platform&&replaceExisting;
      const providerField=replaceExisting?null:input(f,tr('Find a supported provider','ابحث عن اسم المزوّد'),'provider_id');
      let approvedProviders=[],suggestions=null,providerHint=null,searchProviderButton=null,catalogReady=false;
      // Reflect the authentication methods reported by the installed Pi
      // integration. Only a provider-verified API key may currently be saved.
      let methodHint=null;
      const authDescription=p=>{
        const declared=new Set(Array.isArray(p?.auth_methods)?p.auth_methods:[]);
        const methods=[];
        if(p?.api_key_model_probe)methods.push(tr(
          'API key — verified with one short model request that may use provider credits',
          'مفتاح API — يُتحقق منه بطلب نموذج قصير قد يستهلك من رصيد المزوّد'));
        else if(p?.api_key_supported)methods.push(tr('API key — verified before saving',
          'مفتاح API — يتم التحقق منه قبل الحفظ'));
        else if(declared.has('apiKey'))methods.push(tr(
          'API key — awaiting a safe provider verification method',
          'مفتاح API — يحتاج آلية تحقق آمنة قبل تفعيله'));
        if(declared.has('oauth'))methods.push(tr(
          'Account sign-in / OAuth — offered by Pi, not yet enabled securely in Gateway',
          'تسجيل الحساب / OAuth — يدعمه Pi، لكن الربط الآمن غير مفعّل بعد في Gateway'));
        return methods.length?methods.join(' · '):tr(
          'No verified connection method available in Gateway',
          'لا توجد طريقة ربط موثقة متاحة حاليًا في Gateway');
      };
      const matchedProvider=()=>{
        const text=providerField?.value.trim().toLowerCase()||'';
        return approvedProviders.find(p=>p.id.toLowerCase()===text||p.name.toLowerCase()===text)||null;
      };
      const selectedProvider=()=>{
        const provider=matchedProvider();
        return provider?.api_key_supported===true?provider:null;
      };
      if(providerField){
        providerField.required=true;providerField.maxLength=120;providerField.autocomplete='off';
        providerField.placeholder=tr('Type DeepSeek, OpenRouter, Google…',
          'اكتب DeepSeek أو OpenRouter أو Google…');
        providerField.setAttribute('role','combobox');
        providerField.setAttribute('aria-autocomplete','list');
        // Keep the existing labelled field and form: place one explicit
        // provider-search button right beside the field, not on a new page.
        const nameLabel=providerField.closest('label');
        providerField.id='provider-lookup-'+Math.random().toString(36).slice(2);
        nameLabel.htmlFor=providerField.id;
        const nameRow=node('div','','provider-search-inline');
        nameLabel.after(nameRow);
        nameRow.append(providerField);
        searchProviderButton=node('button','🔍 '+tr('Search provider','بحث عن المزوّد'),
          'button ghost provider-search-button');
        searchProviderButton.type='button';
        searchProviderButton.disabled=true;
        nameRow.append(searchProviderButton);
        suggestions=node('div','','provider-real-suggestions');
        suggestions.hidden=true;
        suggestions.id='verified-providers-'+Math.random().toString(36).slice(2);
        suggestions.setAttribute('role','listbox');
        providerField.setAttribute('aria-controls',suggestions.id);
        providerField.setAttribute('aria-expanded','false');
        providerHint=node('p',tr('Loading supported providers…',
          'جارٍ تحميل أسماء المزوّدين المدعومين…'),'provider-picker-help');
        f.append(suggestions,providerHint);
      }
      const key=input(f,tr('Personal API key','مفتاح API الشخصي'),'api_key');
      key.type='password';key.required=true;key.autocomplete='off';key.maxLength=8192;
      key.spellcheck=false;key.autocapitalize='none';key.dir='ltr';
      key.classList.add('provider-secret-input');
      const keyActions=node('div','','provider-key-actions');
      keyActions.setAttribute('role','group');
      keyActions.setAttribute('aria-label',tr('API key editing','تحرير مفتاح API'));
      const pasteKey=node('button',tr('Paste API key','لصق مفتاح API'),'button ghost');
      const copyKey=node('button',tr('Copy','نسخ'),'button ghost');
      const selectKey=node('button',tr('Select all','تحديد الكل'),'button ghost');
      const revealKey=node('button',tr('Show key for editing','إظهار المفتاح للتحرير'),'button ghost');
      for(const button of [pasteKey,copyKey,selectKey,revealKey])button.type='button';
      keyActions.append(pasteKey,copyKey,selectKey,revealKey);
      if(showKeyTools)key.closest('label').after(keyActions);
      const setKeyVisible=visible=>{
        key.type=visible?'text':'password';
        revealKey.textContent=visible?tr('Hide key','إخفاء المفتاح'):tr('Show key for editing','إظهار المفتاح للتحرير');
        revealKey.setAttribute('aria-pressed',String(visible));
      };
      setKeyVisible(false);
      const accountId=input(f,tr('Cloudflare Account ID','معرّف حساب Cloudflare'),'account_id');
      accountId.pattern='[0-9a-fA-F]{32}';accountId.maxLength=32;accountId.autocomplete='off';
      const gatewayId=input(f,tr('Cloudflare Gateway ID','معرّف بوابة Cloudflare'),'gateway_id');
      gatewayId.pattern='[a-z0-9_\\-]{1,64}';gatewayId.maxLength=64;gatewayId.autocomplete='off';
      let currentProviderId=null, keyProviderId=null;
      const updateConnectionFields=provider=>{
        const providerId=provider?.id||null;
        if(providerId!==currentProviderId){
          accountId.value=gatewayId.value='';
          setKeyVisible(false);
          currentProviderId=providerId;
        }
        if(provider?.api_key_supported===true){
          if(keyProviderId&&providerId!==keyProviderId)key.value='';
          keyProviderId=providerId;
        }
        for(const field of [accountId,gatewayId]){
          const active=provider?.api_key_supported===true&&provider.connection_fields?.includes(field.name);
          const label=field.closest('label');
          label.hidden=!active;
          label.style.display=active?'':'none';
          field.required=active;
          field.disabled=!active;
        }
      };
      updateConnectionFields(replaceExisting?p:null);
      methodHint=node('p','','provider-picker-help');
      methodHint.setAttribute('role','status');
      methodHint.textContent=tr('Choose a provider to see available authentication methods.',
        'اختر مزوّدًا لمعرفة طرق المصادقة المتاحة.');
      if(showKeyTools){
        f.append(methodHint);
        f.append(node('p',tr('The key is verified with the provider before encrypted storage. It is never returned to your browser.','يتم التحقق من المفتاح لدى المزوّد قبل حفظه مشفرًا، ولا يُعاد إلى المتصفح.')));
      }
      const feedback=node('p','','provider-feedback');feedback.setAttribute('role','status');
      if(showKeyTools)keyActions.after(feedback);else key.closest('label').after(feedback);
      const submit=node('button',replaceExisting?tr('Verify and replace','تحقق واستبدل'):tr('Verify and connect','تحقق واربط'),'button');
      submit.type='submit';f.append(submit);
      host.append(f);document.body.append(host);
      const title=replaceExisting?tr('Replace provider key','استبدال مفتاح المزوّد'):
        tr('Add private provider','إضافة مزوّد خاص');
      const dialog=window.mountFormDialog(host,f,title);
      f.dialogTrigger.hidden=true;
      revealKey.onclick=()=>{
        setKeyVisible(key.type==='password');
        key.focus();
      };
      selectKey.onclick=()=>{
        key.focus();
        key.select();
      };
      copyKey.onclick=async()=>{
        if(!key.value)return;
        const providerId=currentProviderId;
        try{
          await navigator.clipboard.writeText(key.value);
          if(dialog.open&&currentProviderId===providerId)feedback.textContent=tr('API key copied.','تم نسخ مفتاح API.');
        }catch{
          if(!dialog.open||currentProviderId!==providerId)return;
          feedback.textContent=tr(
            'Show the key for editing, then touch and hold it and choose Copy.',
            'اضغط إظهار المفتاح للتحرير، ثم اضغط مطولًا داخل الحقل واختر نسخ.'
          );
        }
      };
      pasteKey.onclick=async()=>{
        const providerId=currentProviderId;
        try{
          // Request clipboard access before moving focus or opening the mobile keyboard.
          const value=(await navigator.clipboard.readText()).trim();
          if(!dialog.open||currentProviderId!==providerId)return;
          if(!value||value.length>key.maxLength||/[\r\n]/.test(value)){
            feedback.textContent=tr('Copy a single API key, then try again.','انسخ مفتاح API واحدًا ثم أعد المحاولة.');
            return;
          }
          key.value=value;
          key.focus();
          feedback.textContent='';
        }catch{
          if(!dialog.open||currentProviderId!==providerId)return;
          key.focus();
          feedback.textContent=tr(
            'Touch and hold the field and choose Paste. If it is missing, tap Show key for editing and try again.',
            'اضغط مطولًا داخل الحقل واختر لصق. إذا لم يظهر الخيار، اضغط إظهار المفتاح للتحرير ثم جرّب مجددًا.'
          );
        }
      };
      dialog.addEventListener('close',()=>{
        key.value='';
        setKeyVisible(false);
      });
      if(providerField){
        submit.disabled=true;
        const showMatches=()=>{
          if(!dialog.open||!catalogReady)return;
          const query=providerField.value.trim();
          const text=query.toLowerCase();
          const matches=approvedProviders.filter(p=>!text||
            [p.name,p.id,...(p.aliases||[])].some(term=>term.toLowerCase().includes(text)))
            .sort((a,b)=>Number(b.api_key_supported)-Number(a.api_key_supported));
          suggestions.replaceChildren();
          for(const item of matches){
            const option=node('button','','provider-real-option');option.type='button';
            option.setAttribute('role','option');
            option.append(node('strong',item.name),node('small',
              authDescription(item)));
            // Discovery is useful for all Pi providers, even ones whose
            // OAuth flow has not been safely connected to Gateway yet.
            option.disabled=false;
            option.onclick=()=>{
              providerField.value=item.id;
              suggestions.hidden=true;
              providerField.setAttribute('aria-expanded','false');
              providerHint.textContent=tr('Selected provider: ','المزوّد المختار: ')+item.name;
              updateConnectionFields(item);
              methodHint.textContent=authDescription(item);
              submit.disabled=!item.api_key_supported;
              if(item.api_key_supported)key.focus();
            };
            suggestions.append(option);
          }
          const unsupported=Boolean(query&&!matches.length);
          if(unsupported){
            const result=node('div','','provider-real-option');
            result.setAttribute('role','option');
            result.setAttribute('aria-disabled','true');
            result.append(node('strong',query),node('small',tr(
              'Not currently supported for linking in Gateway.',
              'غير مدعوم للربط حاليًا في Gateway.')));
            suggestions.append(result);
          }
          suggestions.hidden=!matches.length&&!unsupported;
          providerField.setAttribute('aria-expanded',String(!suggestions.hidden));
          const matched=matchedProvider();
          providerHint.textContent=matched?
            tr('Selected provider: ','المزوّد المختار: ')+matched.name:
            unsupported?tr('Gateway has no verified integration for this name.','لا يوجد تكامل موثّق لهذا الاسم في Gateway.'):
            tr('Public provider names and Pi integrations are listed. A key is verified only when you connect.',
              'تظهر الأسماء من الدليل العام وتكاملات Pi. يبدأ التحقق من المفتاح عند طلب الربط.');
          updateConnectionFields(matched);
          methodHint.textContent=authDescription(matched);
          submit.disabled=matched?.api_key_supported!==true;
          return matches;
        };
        // Clicking Search explicitly opens real, backend-supported names.
        // Typing continues to filter the same list; neither action contacts
        // upstream APIs or sends the customer's key.
        searchProviderButton.onclick=()=>{
          if(!catalogReady)return;
          const matches=showMatches()?.filter(p=>p.api_key_supported);
          if(selectedProvider()){
            suggestions.hidden=true;
            providerField.setAttribute('aria-expanded','false');
            key.focus();
          }else if(providerField.value.trim()&&matches?.length===1){
            suggestions.querySelector('button')?.click();
          }else providerField.focus();
        };
        providerField.addEventListener('input',()=>{
          feedback.textContent='';
          showMatches();
        });
        if(platform)providerField.addEventListener('focus',showMatches);
        providerField.addEventListener('keydown',event=>{
          if(event.key==='Escape'){
            suggestions.hidden=true;
            providerField.setAttribute('aria-expanded','false');
          }
          if(event.key==='Enter'&&!selectedProvider()){
            const first=suggestions.querySelector('button');
            event.preventDefault();
            if(first)first.click();
          }
        });
        api('/api/opencode/catalog/providers?provider_directory=true').then(data=>{
          if(!host.isConnected)return;
          if(data.source!=='provider-directory'||!Array.isArray(data.connectable))
            throw Error(tr('Gateway has no saved provider directory.',
              'لا يوجد دليل مزوّدين محفوظ في Gateway.'));
          approvedProviders=data.connectable.filter(p=>p&&
            typeof p.id==='string'&&typeof p.name==='string'&&
            /^[a-zA-Z0-9._-]{1,120}$/.test(p.id)).map(p=>({
              id:p.id,name:p.name,api_key_supported:p.api_key_supported===true,
              api_key_model_probe:p.api_key_model_probe===true,
              connection_fields:Array.isArray(p.connection_fields)?p.connection_fields:[],
              aliases:/^qwen(?:-|$)/i.test(p.id)?['Alibaba Cloud','علي بابا']:
                /^amazon-bedrock/i.test(p.id)?['AWS','أمازون']:[],
              auth_methods:Array.isArray(p.auth_methods)?p.auth_methods.filter(
                method=>method==='apiKey'||method==='oauth'):[]
            }));
          catalogReady=true;
          // Authentication methods may be discoverable before a verifier is
          // implemented. Never hide the providers or fabricate a connection.
          searchProviderButton.disabled=false;
          providerHint.textContent=tr(
            'Browse available provider names and see which connection methods Gateway supports.',
            'تصفّح أسماء المزوّدين واطّلع على طرق الربط المتاحة في Gateway.');
          if(dialog.open&&providerField.value.trim())showMatches();
        }).catch(error=>{
          if(host.isConnected){
            providerHint.textContent=tr('Could not load provider availability. Try again later.',
              'تعذّر تحميل حالة المزوّدين. حاول مرة أخرى لاحقًا.');
            submit.disabled=true;
          }
        });
      }
      f.onsubmit=async event=>{
        event.preventDefault();
        if(providerMutation||submit.disabled||!alive()||!dialog.open||!f.reportValidity())return;
        if(providerField&&!selectedProvider()){
          feedback.textContent=tr('Choose a supported provider from the results before linking.',
            'اختر مزوّدًا صحيحًا من النتائج قبل الربط.');return;
        }
        providerMutation=true;submit.disabled=true;
        feedback.textContent=tr('Verifying your API key with the real provider…','جارٍ التحقق من المفتاح لدى المزوّد الحقيقي…');
        const value=key.value;key.value='';
        const providerId=replaceExisting?p.id:selectedProvider().id;
        const credentials={provider_id:providerId,api_key:value};
        for(const field of [accountId,gatewayId]){
          if(!field.disabled)credentials[field.name]=field.value.trim();
        }
        try{
          const result=await api('/api/opencode/connections'+(replaceExisting?'/'+encodeURIComponent(providerId):''),{
            method:replaceExisting?'PUT':'POST',body:JSON.stringify(credentials)});
          if(result?.provider_id!==providerId||result.auth_status!=='verified')
            throw Error(tr('Provider did not confirm authentication','لم يؤكد المزوّد صلاحية المفتاح'));
          dialog.close();await reload();
          message(providerId==='ollama-cloud'&&result.credit_status==='insufficient_balance'
            ?tr('Key verified and saved. Ollama reports no remaining usage credit.',
              'تم التحقق من المفتاح وحفظه. رصيد الاستخدام لدى Ollama غير كافٍ لتشغيل النماذج.')
            :tr('Verified and saved for your account','تم التحقق والحفظ لحسابك فقط'));
        }catch(error){
          if(dialog.open)feedback.textContent=providerLinkError(error)+(!accountId.disabled?
            tr(' Check that the token and IDs belong to the same Cloudflare account.',
              ' تأكد من أن الرمز والمعرّفات تخص حساب Cloudflare نفسه.'):'');
        }
        finally{providerMutation=false;submit.disabled=Boolean(providerField&&!selectedProvider());}
      };
      dialog.addEventListener('close',()=>{key.value='';host.remove()},{once:true});
      f.openDialog();
    }
    async function disconnectGateway(p){
      if(providerMutation||!p.connected||!alive())return;
      if(!await window.confirmAction(tr('Delete your saved '+(p.name||p.id)+' key? Pi will reject further requests using this connection.','حذف مفتاح '+(p.name||p.id)+' المحفوظ لحسابك؟ لن يقبل Pi استخدام هذا الاتصال بعد الحذف.')))return;
      providerMutation=true;
      try{
        await api('/api/opencode/connections/'+encodeURIComponent(p.id),{method:'DELETE'});
        await reload();
        message(tr('Connection deleted from your account','تم حذف الاتصال من حسابك'));
      }catch(error){message(error.message||String(error),true);}
      finally{providerMutation=false;}
    }
    // ONE reusable list for shared and personal models. Administrative
    // actions are added by role, never by creating another provider screen.
    // One model panel for my own connection AND the administrator's customer
    // oversight. The server uses the same encrypted preference mutation for
    // both, but scopes each route to the authorized account.
    async function appendExternalCatalog(p,models){
      if(!platform||!admin()||!models.isConnected)return;
      const data=await api('/api/admin/ai-catalog/providers/'+encodeURIComponent(p.id)+'/external-models');
      if(!alive()||!models.isConnected)return;
      const previous=models.querySelector('[data-external-catalog]');if(previous)previous.remove();
      const section=node('details','','provider-extra-controls');section.dataset.externalCatalog='true';
      section.append(node('summary',tr('Models outside Pi','نماذج خارج Pi')+' ('+data.count+')'));
      section.append(node('p',tr('Saved catalog · runtime support pending. Prices are external estimates.','محفوظة ونشطة في الكتالوج · يحدد Pi قبول التشغيل. الأسعار من المصدر الخارجي.')));
      for(const m of data.models||[]){
        const row=node('div','','provider-model-choice');
        row.append(node('span',m.name+' · '+m.id),node('small',m.price_type==='free'?tr('Free per source','مجاني حسب المصدر'):m.price_type==='paid'?tr('Paid per source','مدفوع حسب المصدر'):tr('Price unknown','السعر غير معروف'),'provider-model-tag'));
        section.append(row);
      }
      models.append(section);
    }
    async function renderModelPanel(p,models,countLabel,customerId='',pendingPlatform=new Map()){
      const isCustomerAdmin=Boolean(customerId);
      const platformManager=platform&&admin()&&!isCustomerAdmin;
      if(!p.personal_connected&&!isCustomerAdmin){
        models.replaceChildren();
        const fresh=await api('/api/opencode/catalog/providers?provider_id='+encodeURIComponent(p.id)+'&include_connected_models=true');
        if(!alive()||!models.isConnected)return;
        const updated=fresh.all?.find(item=>item.id===p.id);
        if(updated)Object.assign(p,updated);
        const shared=p.platform_models||[];
        if(!platform)countLabel.textContent=shared.length+' '+tr('available platform models','نموذج متاح من المنصة');
        for(const id of shared){
          const row=node('div','','provider-model-choice provider-locked-model');
          const name=p.platform_model_names?.[id]||p.models?.[id]?.name||id;
          const label=node('span',name);label.title=id;
          row.append(label,node('span',tr('Platform default · locked','منصة · ثابت'),'provider-model-tag locked'),eyeButton(p.id,id));
          models.append(row);
        }
        if(shared.length){const controls=node('div','','manage-actions');controls.append(button(tr('Show all in chat','إظهار الكل بالدردشة'),()=>{setChatVisible(p.id,[undefined,...shared],true);return renderModelPanel(p,models,countLabel);}),button(tr('Hide all from chat','إخفاء الكل من الدردشة'),()=>{setChatVisible(p.id,shared,false);return renderModelPanel(p,models,countLabel);}));models.prepend(controls);}
        if(!shared.length)models.append(node('p',tr('No platform models are enabled yet.','لا توجد نماذج منصة مفعلة بعد.')));
        return;
      }
      const route=isCustomerAdmin
        ?'/api/admin/ai-connections/'+encodeURIComponent(customerId)+'/'+encodeURIComponent(p.id)+'/models'
        :'/api/opencode/connections/'+encodeURIComponent(p.id)+'/models';
      const data=await api(route);
      if(!alive()||!models.isConnected)return;
      const records=Array.isArray(data.models)?data.models:[];
      models.replaceChildren();
      countLabel.textContent=(p.model_count??records.length)+' '+tr('catalog models','نموذج محفوظ');
      if(!records.length){
        models.append(node('p',tr('No models are stored for this provider yet.','لا توجد نماذج محفوظة لهذا المزوّد بعد.')));
        return;
      }
      records.sort((a,b)=>String(a.name||a.id).localeCompare(String(b.name||b.id)));
      const panelTitle=node('p',tr(
        platformManager?'Choose models to make available to platform customers. Save your platform selection below.':'Choose the models available to this customer account. Administrator restrictions still apply.',
        platformManager?'اختر النماذج المتاحة لعملاء المنصة، ثم احفظ الاختيارات أدناه.':'اختر النماذج المتاحة لحساب العميل. تبقى قيود الإدارة سارية.'),'provider-model-help');
      const filter=node('input','','provider-model-search');filter.type='search';
      filter.placeholder=tr('Search models within this provider…','ابحث في نماذج هذا المزوّد…');
      const priceLabel=node('label','','provider-free-filter');
      const priceFilter=node('select');
      for(const [value,label] of [
        ['',tr('All prices','كل الأسعار')],
        ['free',tr('Free','مجاني')],
        ['paid',tr('Paid','مدفوع')],
        ['unknown',tr('Price unknown','السعر غير معروف')]
      ]){
        const option=node('option',label);
        option.value=value;
        priceFilter.append(option);
      }
      priceLabel.append(priceFilter);priceLabel.hidden=true;
      const priceTabs=node('div','','provider-price-tabs');
      for(const [value,label] of [['',tr('All','الكل')],['free',tr('Free','مجانية')],['paid',tr('Paid','مدفوعة')],['unknown',tr('Unknown','غير محددة')]]){
        const tab=button(label+' ('+records.filter(m=>!value||(m.price_type||'unknown')===value).length+')',()=>{priceFilter.value=value;repaint();});
        tab.dataset.price=value;priceTabs.append(tab);
      }
      const bar=node('div','','provider-model-toolbar');
      const shown=node('small','','provider-model-counter');
      const selectAll=button(tr('Enable all','تحديد الكل'),()=>bulk(true));
      const selectFree=button(tr('Enable free models','تفعيل النماذج المجانية'),()=>{
        if(platformManager){for(const {model} of items){const check=platformChoices.get(model.id);if(check&&!check.disabled&&model.free_eligible&&(p.id!=='openrouter'||model.id.endsWith(':free')))check.checked=true;}updateCounter();return;}
        return sendBulk(items.filter(item=>item.model.personal_selectable!==false&&item.model.price_type==='free'&&!item.toggle.checked).map(item=>item.model.id),true);
      });
      const clearAll=button(tr('Deselect all','إلغاء تحديد الكل'),()=>bulk(false));
      const list=node('div','','provider-model-choice-list'),items=[];
      const platformChoices=new Map();
      let saving=false;
      const saveStatus=node('small','','provider-publish-status');
      saveStatus.setAttribute('role','status');
      const save=button(tr('Save and publish models','حفظ ونشر النماذج للعملاء'),savePlatformSelection);
      save.className='button provider-publish-save';
      const hasChanges=()=>[...platformChoices.values()].some(check=>check.checked!==check.defaultChecked);
      function updateSaveStatus(){
        if(!platformManager)return;
        save.disabled=saving||!hasChanges();
        saveStatus.textContent=saving?tr('Saving…','جارٍ الحفظ…'):hasChanges()?tr('Unsaved changes','تعديلات غير محفوظة'):tr('All changes saved','جميع التعديلات محفوظة');
        saveStatus.dataset.dirty=String(hasChanges());
      }
      async function savePlatformSelection(){
        if(!platformManager||saving||!hasChanges())return;
        saving=true;
        const chosen=[...platformChoices].filter(([,check])=>check.checked).map(([id])=>id);
        for(const check of platformChoices.values())check.disabled=true;
        updateSaveStatus();
        try{
          const receipt=await api('/api/admin/ai-defaults/'+encodeURIComponent(p.id),{method:'PUT',body:JSON.stringify({model_ids:chosen})});
          if(JSON.stringify([...(receipt.models||[])].sort())!==JSON.stringify([...chosen].sort()))throw Error(tr('Publication not confirmed','لم يؤكد الخادم نشر النماذج'));
          for(const [id,check] of platformChoices)check.defaultChecked=chosen.includes(id);
          p.platform_models=chosen;
          toast(tr('Platform models saved: ','تم حفظ نماذج المنصة: ')+chosen.length);
        }catch(error){toast(error.message);}
        finally{saving=false;for(const check of platformChoices.values())check.disabled=false;updateSaveStatus();}
      }
      const updateCounter=()=>{
        if(platformManager){
          shown.textContent=[...platformChoices.values()].filter(check=>check.checked).length+' / '+platformChoices.size+' '+tr('platform models selected','نموذج مختار للمنصة');
          updateSaveStatus();return;
        }
        const editable=items.filter(x=>x.model.personal_selectable!==false);
        const selected=editable.filter(x=>x.toggle.checked).length;
        shown.textContent=selected+' / '+editable.length+' '+tr('models enabled','نموذج مفعّل');
      };
      function repaint(){
        const search=filter.value.trim().toLowerCase();
        for(const item of items){
          const m=item.model;
          item.row.hidden=(!!search&&!String(m.name||m.id).toLowerCase().includes(search)
            &&!m.id.toLowerCase().includes(search))||
            (priceFilter.value!==''&&(m.price_type||'unknown')!==priceFilter.value);
        }
        for(const tab of priceTabs.children)tab.setAttribute('aria-pressed',String(tab.dataset.price===priceFilter.value));updateCounter();
      }
      async function sendBulk(modelIds,enabled,previousStates=null){
        if(!modelIds.length||saving)return;
        saving=true;
        const before=new Map(items.map(item=>[item.model.id,item.toggle.checked]));
        if(previousStates)for(const [id,checked] of previousStates)before.set(id,checked);
        const changed=new Set(modelIds);
        for(const item of items)if(changed.has(item.model.id))item.toggle.checked=enabled;
        for(const item of items)item.toggle.disabled=true;
        selectAll.disabled=clearAll.disabled=true;updateCounter();
        try{
          const receipt=await api(route+'/bulk',{method:'PUT',body:JSON.stringify({model_ids:modelIds,enabled})});
          if(receipt?.provider_id!==p.id||receipt.updated!==modelIds.length)
            throw Error(tr('Gateway did not confirm model selection.','لم يؤكد Gateway حفظ اختيار النماذج.'));
          for(const item of items)if(changed.has(item.model.id)){
            item.model.personal_enabled=enabled;
            item.model.enabled=enabled&&item.model.admin_allowed!==false||
              item.model.platform_locked===true;
          }
          const restricted=items.some(item=>changed.has(item.model.id)&&
            item.model.admin_allowed===false);
          toast(restricted?
            tr('Personal choice saved; administrator restrictions still apply.',
              'تم حفظ الاختيار الشخصي، وتبقى قيود الأدمن سارية.'):
            tr('Model selection saved','تم حفظ اختيار النماذج'));
          invalidateOwnedWorkspaceProviders();
          window.nativeDirectTest?.forget({keepSession:true});
          if(window.refreshWorkspaceChoices)
            window.refreshWorkspaceChoices('',false).catch(()=>{});
        }catch(error){
          for(const item of items)item.toggle.checked=before.get(item.model.id);
          toast(error.message||String(error));
        }finally{
          for(const item of items)item.toggle.disabled=item.model.personal_selectable===false;
          saving=false;selectAll.disabled=clearAll.disabled=false;updateCounter();
        }
      }
      function bulk(enabled){
        if(platformManager){for(const check of platformChoices.values()){if(!check.disabled)check.checked=enabled;}updateCounter();return;}
        const ids=items.filter(item=>item.model.personal_selectable!==false&&
          item.toggle.checked!==enabled)
          .map(item=>item.model.id);
        return sendBulk(ids,enabled);
      }
      for(const m of records){
        const row=node('div','','provider-model-choice');
        const toggle=node('input');toggle.type='checkbox';
        toggle.checked=m.personal_enabled===undefined?m.enabled===true:m.personal_enabled===true;
        toggle.disabled=m.personal_selectable===false;
        toggle.setAttribute('aria-label',
          tr('Enable model for account: ','تفعيل النموذج للحساب: ')+(m.name||m.id));
        const personal=node('label','','provider-personal-model');
        const modelName=node('div','','provider-model-label');
        const title=node('span',m.name||m.id,'provider-model-title');
        title.title=m.name||m.id;
        const modelId=node('small',m.id,'provider-model-id');
        modelId.dir='ltr';modelId.title=m.id;
        modelName.append(title,modelId);
        if(m.catalog_source==='external')modelName.append(node('small',tr('External catalog · Pi decides runtime acceptance','فهرس خارجي · Pi يحدد قبول التشغيل'),'provider-model-source'));
        const isOpenRouterFree=p.id==='openrouter'&&m.price_type==='free'&&m.id.endsWith(':free');
        const tag=m.platform_locked?node('span',tr('Platform default','منصة'),'provider-model-tag locked'):
          isOpenRouterFree?node('span',tr('OpenRouter FREE','مجاني OpenRouter'),'provider-model-tag free'):
          node('span',m.price_type==='free'?tr('Free','مجاني'):
            m.price_type==='paid'?tr('Paid','مدفوع'):
            tr('Price unknown','السعر غير محدد'),
            'provider-model-tag '+(m.price_type||'unknown'));
        if(platformManager)personal.append(modelName);
        else {toggle.classList.add('provider-account-switch');personal.append(modelName);}
        if(m.admin_allowed===false){
          const warning=node('small',tr('Restricted by administrator · selection can be saved but execution is blocked',
            'محجوب من الأدمن · يمكن حفظ اختيارك لكن التشغيل ممنوع'),'provider-model-restriction');
          modelName.append(warning);
          row.title=warning.textContent;
        }
        row.append(personal,tag);
        if(!platformManager)row.append(toggle);
        toggle.addEventListener('change',()=>{
          const enabled=toggle.checked;
          // Keep the native checkbox's immediate visual response. If
          // saving fails, restore the exact previous state for this row.
          void sendBulk([m.id],enabled,new Map([[m.id,!enabled]]));
        });
        if(platformManager){
          const platformCheck=node('input','','provider-account-switch');platformCheck.type='checkbox';
          platformCheck.defaultChecked=m.platform_locked===true;
          platformCheck.disabled=m.platform_selectable!==true;
          platformCheck.dataset.platformModel=m.id;
          platformCheck.setAttribute('aria-label',tr('Available to platform customers: ','متاح لعملاء المنصة: ')+(m.name||m.id));
          if(!platformCheck.disabled){
            if(pendingPlatform.has(m.id))platformCheck.checked=pendingPlatform.get(m.id);
            platformChoices.set(m.id,platformCheck);
          }
          platformCheck.addEventListener('change',updateCounter);
          row.append(platformCheck);
        }
        list.append(row);items.push({row,toggle,model:m});
      }
      filter.oninput=repaint;priceFilter.onchange=repaint;
      bar.append(shown,selectAll,clearAll,selectFree,priceLabel);if(!isCustomerAdmin&&!platformManager){const chatActions=node('div','','provider-chat-actions');const applyChat=(visible,freeOnly=false)=>{const ids=records.filter(m=>!freeOnly||m.price_type==='free').map(m=>m.id);setChatVisible(p.id,visible?[undefined,...ids]:ids,visible);};chatActions.append(button(tr('Show all in chat','إظهار الكل بالدردشة'),()=>applyChat(true)),button(tr('Hide all from chat','إخفاء الكل من الدردشة'),()=>applyChat(false)),button(tr('Show free in chat','إظهار المجانية بالدردشة'),()=>applyChat(true,true)));bar.append(chatActions);}
      if(false&&platformManager&&platformChoices.size){
        const platformBulk=node('div','','provider-platform-bulk');
        platformBulk.setAttribute('role','group');
        platformBulk.setAttribute('aria-label',tr('Platform model selection','اختيار نماذج المنصة'));
        const selectPlatform=button(tr('Select all for platform','تحديد الكل للمنصة'),()=>{
          for(const check of platformChoices.values())check.checked=true;
        });
        selectPlatform.classList.add('provider-platform-select-all');
        const clearPlatform=button(tr('Deselect all for platform','إلغاء تحديد الكل للمنصة'),()=>{
          for(const check of platformChoices.values())check.checked=false;
        });
        platformBulk.append(selectPlatform,clearPlatform);
        bar.append(platformBulk);
      }
      const extra=node('details','','provider-extra-controls');extra.append(node('summary',tr('Advanced model selection','خيارات إضافية للنماذج')));for(const selector of ['.provider-chat-actions','.provider-platform-bulk']){const el=bar.querySelector(selector);if(el)extra.append(el);}extra.append(selectFree,panelTitle);models.append(filter,priceTabs,bar,list,extra);
      repaint();
      if(platformManager){
        const adminBar=node('div','','provider-platform-controls');
        adminBar.append(node('p',tr('Choose the models to publish to customers. Paid or unpriced models may charge the platform provider account.','اختر النماذج التي تنشرها للعملاء. قد تُخصم تكلفة النماذج المدفوعة أو مجهولة السعر من حساب المنصة لدى المزوّد.')));
        models.append(adminBar);
        const footer=models.closest('.provider-drawer')?.querySelector('.provider-drawer-footer');
        const saveBox=node('div','','provider-publish-actions');saveBox.append(saveStatus,save);
        if(footer){footer.querySelector('.provider-publish-actions')?.remove();footer.prepend(saveBox);}
        else models.append(saveBox);
        updateSaveStatus();
      }
    }
    // Use the existing account-scoped browser preference, not model entitlement mutations.
    function chatVisible(provider,model){
      try{const values=JSON.parse(localStorage.getItem('og-chat-model-visibility:'+view.owner)||'[]');return !Array.isArray(values)||!values.includes(JSON.stringify(model===undefined?[provider]:[provider,model]));}catch{return true;}
    }
    function setChatVisible(provider,models,visible){
      if(!alive())return;
      const key='og-chat-model-visibility:'+view.owner;
      const raw=JSON.parse(localStorage.getItem(key)||'[]'),values=new Set(Array.isArray(raw)?raw:[]);
      for(const model of models){const id=JSON.stringify(model===undefined?[provider]:[provider,model]);if(visible)values.delete(id);else values.add(id);}
      localStorage.setItem(key,JSON.stringify([...values]));for(const control of document.querySelectorAll('.provider-eye-action'))if(control.dataset.providerVisibility===provider&&typeof control.repaintVisibility==='function')control.repaintVisibility();
      connectedBox.onProviderVisibilityChanged?.();
      if(window.refreshWorkspaceChoices)window.refreshWorkspaceChoices('',true).catch(()=>{});
    }
    function eyeButton(provider,model){
      const control=button('',()=>{setChatVisible(provider,[model],!chatVisible(provider,model));paint();});
      control.classList.add('provider-eye-action');control.dataset.providerVisibility=provider;control.dataset.modelVisibility=model===undefined?'':model;
      function paint(){const visible=chatVisible(provider,model);control.setAttribute('aria-pressed',String(visible));control.title=tr(visible?'Hide in chat only':'Show in chat',visible?'إخفاء من الدردشة فقط':'إظهار في الدردشة');control.setAttribute('aria-label',control.title);
        control.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'+(visible?'':'<path d="m3 3 18 18"/>')+'</svg>';
      }control.repaintVisibility=paint;paint();return control;
    }
    function providerBrand(p){
      const brand=node('span','','provider-brand-mark');const id=String(p.id||'').toLowerCase();
      const known={'cloudflare-workers-ai':'cloudflare','cloudflare':'cloudflare','deepseek':'deepseek','google':'google','google-vertex':'google','groq':'groq','nvidia':'nvidia','openai':'openai','anthropic':'anthropic','openrouter':'openrouter','mistral':'mistral','xai':'xai'};const key=known[id]||(/qwen|dashscope/.test(id+' '+p.name?.toLowerCase())?'qwen':/opencode/.test(id)?'opencode':null);
      if(key){const img=node('img');img.src='/assets/providers/'+key+'.svg';img.alt='';img.width=32;img.height=32;img.addEventListener('error',()=>{brand.textContent=(p.name||p.id).slice(0,2).toUpperCase();},{once:true});brand.append(img);}
      else brand.textContent=String(p.name||p.id).slice(0,2).toUpperCase();return brand;
    }
    let providerDrawer=null;
    function closeProviderDrawer(){if(providerDrawer?.open)providerDrawer.close();}
    controller.signal.addEventListener('abort',closeProviderDrawer,{once:true});
    function openProviderDrawer(p,content,trigger,customer=''){
      if(!alive())return;
      closeProviderDrawer();
      const dialog=node('dialog','','provider-drawer');providerDrawer=dialog;
      dialog.dir=lang==='ar'?'rtl':'ltr';
      const header=node('header','','provider-drawer-header'),identity=node('div','','provider-drawer-identity');
      const name=node('h2',p.name||p.id);name.id='providerDrawerTitle';
      identity.append(providerBrand(p),name);const suspended=p.personal_status==='admin_disabled'||p.enabled===false;identity.append(node('span',suspended?tr('Suspended','موقوف'):tr('Connected','متصل'),'provider-card-state'+(suspended?' provider-state-off':'')));
      if(customer)identity.append(node('small',customer));
      const close=button('×',()=>dialog.close());close.setAttribute('aria-label',tr('Close','إغلاق'));
      header.append(identity,close);dialog.setAttribute('aria-labelledby',name.id);
      const desc=node('p',tr('Manage provider models and conversation visibility.','إدارة نماذج المزوّد وظهورها في المحادثات.'),'provider-drawer-description');
      const scroll=node('div','','provider-drawer-scroll');
      const actions=content.querySelector('.manage-actions');
      if(actions){actions.classList.add('provider-quick-actions');const heading=node('h3',tr('Quick provider actions','إجراءات سريعة للمزود'),'provider-quick-title');if(actions.children.length)content.prepend(heading);}
      if(!customer){const visibility=node('div','','provider-master-visibility');visibility.append(node('strong',tr('Show this provider in conversations','إظهار هذا المزود في المحادثات')),eyeButton(p.id));content.insertBefore(visibility,content.querySelector('.provider-connected-models'));}
      scroll.append(content);
      const footer=node('footer','','provider-drawer-footer');
      footer.append(node('small',platform&&admin()&&!customer?tr('Save changes to publish models to customers.','احفظ التعديلات لنشر النماذج للعملاء.'):tr('Model visibility choices apply to your account.','اختيارات الظهور تخص حسابك.')),button(tr('Close','إغلاق'),()=>dialog.close()));
      dialog.append(header,desc,scroll,footer);document.body.append(dialog);
      let outside=false;
      const isOutside=e=>{const r=dialog.getBoundingClientRect();return e.target===dialog&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom);};
      dialog.addEventListener('pointerdown',e=>{outside=isOutside(e);});
      dialog.addEventListener('pointercancel',()=>{outside=false;});
      dialog.addEventListener('click',e=>{if(outside&&isOutside(e))dialog.close();outside=false;});
      dialog.addEventListener('close',()=>{dialog.remove();if(providerDrawer===dialog)providerDrawer=null;if(trigger?.isConnected)trigger.focus();},{once:true});
      dialog.showModal();
      return dialog;
    }
    function buildProviderHeading(){
      const heading=node('div','','provider-page-heading'),headingText=node('div');
      const headingTitle=node('h2',tr('Model providers','مزودو النماذج'));headingTitle.prepend(gridIcon('icon-grid'));
      headingText.append(headingTitle,node('p',tr('Manage AI providers, their models and conversation visibility.','إدارة مزودي خدمات الذكاء الاصطناعي ونماذجهم والتحكم في ظهورها داخل المحادثات.')));
      const addLabel=tr('Add private provider','إضافة مزوّد خاص');
      const add=button(addLabel,()=>openGatewayLogin(null,false));add.classList.add('provider-add');add.prepend(gridIcon('icon-plus'));const headingActions=node('div','','provider-heading-actions');headingActions.append(add);
      if(admin()){
        const addLabel=tr('Add provider outside Pi','إضافة مزوّد خارج Pi');
        const create=form(headingActions,f=>{
          f.append(node('p',tr('Use an OpenAI-compatible Chat Completions API. Customers link their keys separately.',
            'استخدم واجهة محادثة متوافقة مع OpenAI. يربط كل عميل مفتاحه بشكل مستقل.')));
          const name=input(f,tr('Provider name','اسم المزوّد'),'name');
          name.required=true;name.maxLength=100;
          const url=input(f,tr('HTTPS API base URL','عنوان API الأساسي عبر HTTPS'),'base_url','url');
          url.required=true;url.maxLength=350;url.dir='ltr';url.placeholder='https://api.example.com/v1';
          const models=input(f,tr('Model IDs, separated by commas','معرّفات النماذج، مفصولة بفواصل'),'model_ids');
          models.required=true;models.dir='ltr';
          for(const [key,label,min,max,step] of [
            ['context_window',tr('Context window in tokens','سعة السياق بالرموز'),2048,2097152,1],
            ['max_tokens',tr('Maximum output tokens','الحد الأقصى لرموز الرد'),32,65536,1],
            ['input_rate',tr('Input USD per million tokens','سعر الإدخال بالدولار لكل مليون رمز'),0,5,0.000001],
            ['output_rate',tr('Output USD per million tokens','سعر الإخراج بالدولار لكل مليون رمز'),0,5,0.000001]
          ]){
            const field=input(f,label,key,'number');
            field.required=true;field.min=String(min);field.max=String(max);field.step=String(step);
          }
        },addLabel,async(values,fields)=>{
          const models=values.model_ids.split(/[,،]/).map(id=>id.trim()).filter(Boolean);
          await api('/api/admin/ai-catalog/custom-providers',{method:'POST',body:JSON.stringify({
            ...values,model_ids:models,context_window:Number(values.context_window),
            max_tokens:Number(values.max_tokens),input_rate:Number(values.input_rate),output_rate:Number(values.output_rate)
          })});
          fields.reset();
          toast(tr('Provider added. It is available for API key linking.',
            'أُضيف المزوّد وأصبح متاحًا لربط مفتاح API.'));
          if(alive()&&refreshInventoryCounts)await refreshInventoryCounts().catch(()=>{});
        });
        create.dialogTrigger.textContent=addLabel;
        create.formDialog?.setAttribute('aria-label',addLabel);
      }
      if(platform&&admin()){
        const discover=button(tr('Refresh connected providers','تحديث المزودين المرتبطين'),async()=>{
          const result=await api('/api/admin/ai-catalog/external-discovery',{method:'POST'});
          if(!alive())return;
          const dialog=node('dialog','','provider-drawer provider-discovery-dialog');
          dialog.dir=lang==='ar'?'rtl':'ltr';
          const header=node('header','','provider-drawer-header');
          const title=node('h2',tr('External model discovery','اكتشاف النماذج خارج Pi'));
          header.append(title,button('×',()=>dialog.close()));
          const desc=node('p',tr('Sources: public model directory and official plan catalogs when available. Runtime compatibility is not verified.','المصادر: دليل النماذج العام والكتالوجات الرسمية للخطط عند توفرها. لم يتم التحقق من توافق التشغيل.'));
          const scroll=node('div','','provider-drawer-scroll');
          let pending=[];
          const summary=node('div','','provider-extra-controls');
          function renderDiscovery(result){
          const allProviders=result.providers||[];
          const providers=allProviders.filter(item=>item.status==='compared'&&item.new_count>0);
          const current=allProviders.filter(item=>item.status==='compared'&&item.new_count===0);
          const unavailable=allProviders.filter(item=>item.status!=='compared');
          scroll.replaceChildren();
          summary.replaceChildren(node('p',tr('Connected providers checked: ','المزودون المرتبطون المفحوصون: ')+result.provider_count),
            node('p',tr('Compared successfully: ','تمت مقارنتهم: ')+result.compared_count),
            node('strong',tr('New models: ','النماذج الجديدة: ')+result.new_count),
            node('p',tr('Up to date: ','لا توجد نماذج جديدة: ')+current.length+' · '+tr('Unavailable source: ','تعذّرت المقارنة: ')+unavailable.length));
          if(result.checked_at)summary.append(node('p',tr('Checked at: ','وقت الفحص: ')+new Date(result.checked_at).toLocaleString(lang==='ar'?'ar':'en')));
          scroll.append(summary);
          pending=[];
          if(providers.length)scroll.append(node('h3',tr('New models available','مزودون لديهم نماذج جديدة')));
          for(const item of providers){
            const section=node('details','','provider-extra-controls');
            section.open=providers.length===1;
            const heading=node('summary');
            heading.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 4px;cursor:pointer';
            const totals=node('span');totals.style.cssText='display:flex;flex-direction:column;gap:4px;text-align:end';
            const newCount=node('strong','+'+item.new_count+' '+tr('new','جديدة'));newCount.style.color='#15803d';
            totals.append(newCount,node('small',item.saved_count+' '+tr('existing','موجودة سابقاً')));
            heading.append(node('strong',item.provider_id),totals);
            section.style.cssText='border:0;border-bottom:1px solid var(--border, #ddd);border-radius:0;padding:4px 0';
            section.append(heading);
            const modelRows=new Map();
            for(const model of item.new_models||[]){
              const line=node('p',model.name+' · '+model.id);
              const state=node('small','','provider-model-tag');
              line.append(state);section.append(line);modelRows.set(model.id,state);
            }
            if(item.truncated)section.append(node('small',tr('First 100 candidates; discover again after importing.','أول 100 مرشح؛ أعد الاكتشاف بعد التحديث.')));
            const outcome=node('p','','provider-picker-help');outcome.setAttribute('role','status');
            section.append(outcome);scroll.append(section);
            if(modelRows.size)pending.push({item,modelRows,outcome});
          }
          if(!pending.length)scroll.append(node('p',tr('No new models found in comparable sources.','لا توجد نماذج جديدة في المصادر التي أمكن مقارنتها.')));
          function statusGroup(items,title,describe,color){
            if(!items.length)return;
            const group=node('details','','provider-extra-controls');group.open=true;
            const heading=node('summary',title+' ('+items.length+')');
            group.append(heading);
            for(const item of items){
              const line=node('div');line.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 4px;border-bottom:1px solid var(--border,#ddd)';
              const values=node('div');values.style.cssText='display:flex;flex-direction:column;gap:4px;text-align:end';
              const state=node('strong',describe(item));state.style.color=color;
              values.append(state,node('small',item.saved_count+' '+tr('saved models','نموذج محفوظ')));
              line.append(node('strong',item.provider_id),values);group.append(line);
            }
            scroll.append(group);
          }
          statusGroup(current,tr('No new models','مزودون لا توجد لهم نماذج جديدة'),
            item=>item.returning_count>0?tr('No new IDs; previously saved inactive models exist','لا توجد معرفات جديدة؛ توجد نماذج محفوظة غير نشطة'):tr('No new models found','لا توجد نماذج جديدة'),'var(--text-secondary,#64748b)');
          statusGroup(unavailable,tr('Could not check','مزودون تعذّر فحصهم'),item=>{
            if(item.status==='not_listed')return tr('No matching source or official source unavailable','لا يوجد مصدر مطابق أو تعذّر الوصول للمصدر الرسمي');
            if(item.status==='no_data')return tr('Source contains no valid models','المصدر لا يحتوي نماذج صالحة للمقارنة');
            if(item.status==='limit_exceeded')return tr('Source exceeds safety limit','بيانات المصدر تتجاوز حد الفحص الآمن');
            return tr('Comparison unavailable','المقارنة غير متاحة');
          },'#b45309');
          }
          renderDiscovery(result);
          const footer=node('footer','','provider-drawer-footer');
          const applyStatus=node('p','','provider-picker-help');applyStatus.setAttribute('role','status');
          const apply=button(tr('Update connected providers','تنفيذ تحديث المزودين المرتبطين'),async()=>{
            if(!await window.confirmAction(tr('Save newly discovered models for connected providers only, under existing account permissions?','حفظ النماذج الجديدة للمزودين المرتبطين فقط وإتاحتها حسب صلاحيات الحسابات الحالية؟')))return;
            applyStatus.textContent=tr('Saving external catalog…','جارٍ حفظ الفهرس الخارجي…');
            const receipt=await api('/api/admin/ai-catalog/external-save',{method:'POST'});
            if(!alive()||!dialog.open)return;
            if(receipt.database_verified!==true){
              applyStatus.textContent=tr('Server did not confirm database persistence. Check deployed release.','لم يؤكد الخادم الحفظ في قاعدة البيانات. تحقق من النسخة المنشورة.');
              return;
            }
            renderDiscovery(receipt.discovery);
            applyStatus.textContent=tr('Saved: ','تم الحفظ: ')+receipt.saved_external+' · '+tr('Active in database: ','النشطة في قاعدة البيانات: ')+receipt.active_saved_count+' · '+tr('Remaining new models: ','المتبقية: ')+receipt.discovery.new_count;
            if(!pending.length)apply.hidden=true;
            if(alive()&&dialog.open){
              if(refreshInventoryCounts)await refreshInventoryCounts();
              window.nativeDirectTest?.forget({keepSession:true});invalidateOwnedWorkspaceProviders();
              if(window.refreshWorkspaceChoices)window.refreshWorkspaceChoices('',false).catch(()=>{});
              if(view.refresh)await view.refresh();
            }
          });
          apply.disabled=!pending.length;
          footer.append(apply,applyStatus,button(tr('Close','إغلاق'),()=>dialog.close()));
          dialog.append(header,desc,scroll,footer);document.body.append(dialog);
          dialog.addEventListener('close',()=>{dialog.remove();if(discover.isConnected)discover.focus();},{once:true});
          controller.signal.addEventListener('abort',()=>{if(dialog.open)dialog.close();},{once:true});
          dialog.addEventListener('click',e=>{const b=dialog.getBoundingClientRect();if(e.target===dialog&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom))dialog.close();});
          dialog.showModal();
        });headingActions.append(discover);
      }
      heading.append(headingText,headingActions);
      return heading;
    }
    function renderConnected(){
      closeProviderDrawer();
      while(providerHeading.nextSibling)providerHeading.nextSibling.remove();
      const rows=(snapshot?.providers||[]).filter(p=>p.platform||p.personal_connected||
        p.personal_status==='admin_disabled');
      if(!rows.length)
        connectedBox.append(node('p',tr('No providers are connected yet.','لا توجد مزوّدات مربوطة بعد.')));
      const visibleCount=p=>p.connected&&p.allowed&&chatVisible(p.id)?p.models.filter(m=>m.enabled&&chatVisible(p.id,m.id)).length:0;
      const stats=node('div','','provider-page-stats'),statValues=[];
      for(const [label,icon,kind] of [[tr('Active providers','مزوداً مفعّلاً'),'icon-grid','active'],[tr('Available models','نموذجاً متاحاً'),'icon-file','models'],[tr('Visible in conversations','ظاهر في المحادثات'),'icon-eye','visible']]){
        const item=node('div','','provider-stat provider-stat-'+kind),value=node('strong','0'),desc=node('div');desc.append(value,node('small',label));item.append(gridIcon(icon),desc);stats.append(item);statValues.push(value);
      }
      const filters=node('div','','provider-page-filters'),search=node('input');search.type='search';search.placeholder=tr('Search providers…','بحث عن مزود…');search.setAttribute('aria-label',search.placeholder);
      function picker(label,options){const control=node('select');control.setAttribute('aria-label',label);for(const [key,title] of options)control.add(new Option(title,key));return control;}
      const stateFilter=picker(tr('Connection status','حالة الاتصال'),[['',tr('All statuses','جميع الحالات')],['active',tr('Connected','متصل')],['off',tr('Suspended','موقوف')],['hidden',tr('Hidden in chat','مخفي في الدردشة')]]);
      const sourceFilter=picker(tr('Connection source','نوع الاتصال'),[['',tr('All connection types','جميع أنواع الاتصال')],['platform',tr('Platform','المنصة')],['personal',tr('Personal','شخصي')],['both',tr('Platform + personal','المنصة + شخصي')]]);
      const order=picker(tr('Sort providers','ترتيب المزودين'),[['name',tr('Sort: name','الترتيب: الاسم')],['recent',tr('Recently synced','آخر تحديث')],['count',tr('Most models','الأكثر نماذج')]]);
      filters.append(search,stateFilter,sourceFilter,order);connectedBox.append(stats,filters);
      const grid=node('div','','provider-connected-grid');connectedBox.append(grid);
      const cards=[];
      const empty=node('p',tr('No matching providers.','لا توجد مزودات مطابقة.'),'provider-filter-empty');empty.hidden=true;connectedBox.append(empty);
      function updateStats(){statValues[0].textContent=rows.filter(p=>p.connected&&p.allowed).length;statValues[1].textContent=rows.reduce((n,p)=>n+(p.connected&&p.allowed?p.models.filter(m=>m.enabled).length:0),0);statValues[2].textContent=rows.reduce((n,p)=>n+visibleCount(p),0);for(const {p,visible} of cards)visible.textContent=visibleCount(p)+' '+tr('visible','ظاهر');}
      function applyFilters(){const q=search.value.trim().toLowerCase();let count=0;const sorted=[...cards].sort((a,b)=>order.value==='count'?b.p.model_count-a.p.model_count:order.value==='recent'?String(b.p.last_synced_at||'').localeCompare(String(a.p.last_synced_at||'')):a.p.name.localeCompare(b.p.name));for(const {p,card} of sorted){const active=p.connected&&p.allowed;card.hidden=!(p.name+' '+p.id).toLowerCase().includes(q)||(stateFilter.value==='active'&&!active)||(stateFilter.value==='off'&&active)||(stateFilter.value==='hidden'&&chatVisible(p.id))||(sourceFilter.value==='platform'&&!p.platform)||(sourceFilter.value==='personal'&&!p.personal_connected)||(sourceFilter.value==='both'&&!(p.platform&&p.personal_connected));if(!card.hidden)count++;grid.append(card);}empty.hidden=count!==0;}
      for(const el of [search,stateFilter,sourceFilter,order])el.addEventListener(el===search?'input':'change',applyFilters);
      connectedBox.onProviderVisibilityChanged=()=>{updateStats();applyFilters();};
      for(const p of rows){
        const details=node('div','','provider-connected-detail');
        // Always start collapsed. Only the customer's click may expand this list.
        details.open=false;
        const summary=node('div','','provider-connected-summary');
        const state=p.platform&&p.personal_connected
          ?tr('Platform models + my personal connection','نماذج المنصة + اتصالي الشخصي')
          :p.platform?tr('Gateway default · locked','افتراضي للمنصة · ثابت')
          :p.personal_status==='admin_disabled'?tr('Suspended by administrator','موقوف من الإدارة')
          :tr('My personal API connection','اتصالي الشخصي بمفتاح API');
        const source=state;
        // Native <details> remains keyboard-accessible. The whole header
        // opens the model list; show an explicit arrow and action hint so
        // users cannot mistake this for a static provider label.
        const summaryInfo=node('div','','provider-summary-info');
        const summaryName=node('strong',p.name||p.id);
        const summaryMeta=node('small',source);
        summaryInfo.append(summaryName,summaryMeta);if(p.connection_last4){const masked=node('small','••••'+p.connection_last4,'provider-key-mask');masked.dir='ltr';summaryInfo.append(masked);}
        const summaryAction=node('span','','provider-summary-action');
        const count=p.model_count||0;
        const countLabel=node('small',count+' '+tr('catalog models','نموذج محفوظ'));
        const breakdown=node('small',tr('Pi: ','Pi: ')+p.pi_model_count+' · '+tr('External: ','خارج Pi: ')+p.external_model_count);
        const availableLabel=node('small',p.models.length+' '+tr('available to account','متاح للحساب'));
        const openHint=button(tr('Manage models','إدارة النماذج'),()=>openModels(openHint));openHint.classList.add('provider-manage-models');
        const chevron=node('span','⌄','provider-expand-chevron');
        chevron.setAttribute('aria-hidden','true');
        const visible=node('small','','provider-visible-count');visible.append(gridIcon('icon-eye'));
        const metrics=node('div','','provider-card-metrics');metrics.append(countLabel,visible);
        const catalogMeta=node('div','','provider-picker-help');catalogMeta.append(breakdown,node('span',' · '),availableLabel);
        const brandRow=node('div','','provider-brand-row');const badge=node('span',p.connected&&p.allowed?tr('Connected','متصل'):tr('Suspended','موقوف'),'provider-card-state'+(p.connected&&p.allowed?'':' provider-state-off'));const newBadge=newProviderBadge(p.new_until);brandRow.append(providerBrand(p));const states=node('div');states.style.cssText='display:flex;align-items:center;gap:6px;flex-wrap:wrap';if(newBadge)states.append(newBadge);states.append(badge);brandRow.append(states);
        summaryAction.append(openHint);
        summary.append(brandRow,summaryInfo,metrics,catalogMeta,summaryAction);
        const content=node('div','','provider-connected-content');
        const actions=node('div','','manage-actions');
        if(p.personal_connected){
          const changeKey=button(tr('Change API key','تغيير مفتاح API'),()=>openGatewayLogin(p,true).catch(error=>message(error.message,true)));changeKey.classList.add('provider-action-key');changeKey.prepend(gridIcon('icon-edit'));actions.append(changeKey);
          if(!p.platform||!platform||!admin())
            {const disconnect=button(tr('Disconnect','قطع الاتصال'),()=>disconnectGateway(p));disconnect.classList.add('provider-action-danger');disconnect.prepend(gridIcon('icon-link'));actions.append(disconnect);}
        }else if(p.personal_status==='admin_disabled'){
          actions.append(node('p',tr('This personal connection is suspended by the administrator.','أوقف الأدمن هذا الاتصال الشخصي.')));
        }
        content.append(actions);
        const models=node('div','','provider-connected-models');
        if(p.personal_connected||(p.platform&&platform&&admin())){
          const status=node('small','','provider-picker-help');
          status.setAttribute('role','status');
          const refreshModels=button(tr('Refresh models','تحديث النماذج'),async()=>{
            if(details.dataset.modelsLoaded==='loading')return;
            refreshModels.disabled=true;
            status.textContent=tr('Refreshing this provider…','جارٍ تحديث هذا المزوّد…');
            const pendingPlatform=new Map([...models.querySelectorAll('[data-platform-model]')]
              .filter(check=>check.checked!==check.defaultChecked)
              .map(check=>[check.dataset.platformModel,check.checked]));
            try{
              const result=await api('/api/opencode/connections/'+encodeURIComponent(p.id)+'/models/refresh',{method:'POST'});
              window.nativeDirectTest?.forget({keepSession:true});
              invalidateOwnedWorkspaceProviders();
              if(window.refreshWorkspaceChoices)window.refreshWorkspaceChoices('',false).catch(()=>{});
              if(!alive()||!models.isConnected)return;
              p.model_count=result.count;
              await renderModelPanel(p,models,countLabel,'',pendingPlatform);
              await appendExternalCatalog(p,models);
              if(!p.personal_connected)countLabel.textContent=result.count+' '+tr('catalog models','نموذج في الفهرس');
              details.dataset.modelsLoaded='yes';
              status.textContent=tr('Saved catalog models: ','النماذج المحفوظة في الفهرس: ')+result.count;
            }catch(error){
              status.textContent=tr('Could not refresh models. ','تعذّر تحديث النماذج. ')+(error.message||String(error));
            }finally{refreshModels.disabled=false;}
          });
          refreshModels.dataset.providerRefresh='true';refreshModels.classList.add('provider-action-refresh');refreshModels.prepend(node('span','⟳','provider-action-symbol'));actions.append(refreshModels,status);
        }
        content.append(models);
        const card=node('div','','provider-grid-card'),quick=node('div','','provider-card-actions');
        if(platform&&admin()&&p.platform){const unpublish=button(tr('Remove platform access','إلغاء نشر المزود للمنصة'),async()=>{if(!await window.confirmAction(tr('Remove all shared models for this provider? Personal connections will remain.','إلغاء نشر جميع نماذج هذا المزود للمنصة؟ ستبقى الاتصالات الشخصية.')))return;await api('/api/admin/ai-defaults/'+encodeURIComponent(p.id),{method:'PUT',body:JSON.stringify({model_ids:[]})});await reload();});unpublish.classList.add('provider-action-danger');unpublish.prepend(gridIcon('icon-stop'));actions.append(unpublish);}
        quick.append(eyeButton(p.id));
        if(p.personal_connected){const edit=button('',()=>openGatewayLogin(p,true).catch(error=>message(error.message,true)));edit.title=tr('Replace my API key','استبدال مفتاحي');edit.setAttribute('aria-label',edit.title);edit.append(gridIcon('icon-edit',edit.title));quick.append(edit);
          if(!p.platform||!platform||!admin()){const unlink=button('',()=>disconnectGateway(p));unlink.title=tr('Disconnect my key','فصل مفتاحي');unlink.setAttribute('aria-label',unlink.title);unlink.append(gridIcon('icon-link',unlink.title));quick.append(unlink);}}
        else {const lock=node('span','🔒');lock.title=tr('Platform managed','تديره المنصة');quick.append(lock);}
        const more=node('button','⋯','button ghost provider-more-action');more.type='button';more.title=tr('Manage provider','إدارة المزود');more.setAttribute('aria-label',more.title);more.onclick=()=>openModels(more);quick.append(more);
        if(p.personal_connected||(platform&&admin()&&p.platform)){const refresh=button('',async()=>{refresh.classList.add('provider-refreshing');try{const result=await api('/api/opencode/connections/'+encodeURIComponent(p.id)+'/models/refresh',{method:'POST'});if(platform&&admin()&&result.database_verified!==true)throw Error(tr('Database save not confirmed','لم يتأكد الحفظ في قاعدة البيانات'));if(platform&&admin()&&result.providers?.[0]?.status==='no_data')toast(tr('No external catalog for this provider; saved models retained','لا يوجد فهرس خارجي مطابق لهذا المزود؛ بقيت النماذج المحفوظة'));if(refreshInventoryCounts)await refreshInventoryCounts();if(!alive())return;window.nativeDirectTest?.forget({keepSession:true});invalidateOwnedWorkspaceProviders();if(window.refreshWorkspaceChoices)window.refreshWorkspaceChoices('',false).catch(()=>{});const updated=await accountCatalogRows();if(!alive())return;const fresh=updated.find(item=>item.id===p.id);if(fresh){Object.assign(p,fresh);countLabel.textContent=p.model_count+' '+tr('catalog models','نموذج محفوظ');breakdown.textContent='Pi: '+p.pi_model_count+' · '+tr('External: ','خارج Pi: ')+p.external_model_count;availableLabel.textContent=p.models.length+' '+tr('available to account','متاح للحساب');}connectedBox.onProviderVisibilityChanged?.();refresh.title=tr('Models refreshed: ','تم تحديث النماذج: ')+result.count;}finally{refresh.classList.remove('provider-refreshing');}});refresh.title=tr('Refresh models','تحديث النماذج');refresh.setAttribute('aria-label',refresh.title);refresh.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M5 9a8 8 0 0 1 13-4l2 2M19 15a8 8 0 0 1-13 4l-2-2"/></svg>';quick.insertBefore(refresh,more);}
        details.append(summary);card.append(details,quick);grid.append(card);cards.push({p,card,visible});
        async function openModels(trigger){
          if(providerDrawer?.open&&providerDrawer.contains(content))return;
          const dialog=openProviderDrawer(p,content,trigger);
          if(!dialog)return;
          details.dataset.modelsLoaded='loading';
          models.textContent=tr('Loading saved models…','جارٍ تحميل النماذج المحفوظة…');
          try{await renderModelPanel(p,models,countLabel);await appendExternalCatalog(p,models);details.dataset.modelsLoaded='yes';}
          catch(error){delete details.dataset.modelsLoaded;if(dialog.open)models.replaceChildren(node('p',error.message||String(error),'connection-error'),button(tr('Retry','إعادة المحاولة'),async()=>{dialog.close();await openModels(trigger);}));}
        }

      }
      updateStats();applyFilters();
      if(platform&&admin()){
        const overview=node('div','','provider-admin-overview');
        connectedBox.append(overview);
        overview.append(node('h3',tr('Customer connections · metadata only','اتصالات العملاء · معلومات دون مفاتيح')));
        api('/api/admin/ai-connections').then(result=>{
          if(!alive()||!overview.isConnected)return;
          const records=result.connections||[];
          if(!records.length){
            overview.append(node('p',tr('No customer connections.','لا توجد اتصالات للعملاء.')));return;
          }
          const customerGrid=node('div','','provider-admin-customer-grid');overview.append(customerGrid);
          for(const entry of records){
            const detail=node('div','','provider-connected-detail provider-admin-customer provider-grid-card');
            const header=node('div','','provider-connected-summary');
            const info=node('div','','provider-summary-info');
            info.append(node('strong',(entry.username||entry.user_id)+' · '+entry.provider_id),
              node('small',entry.enabled?tr('Customer link · active','اتصال العميل · مفعّل'):
                tr('Customer link · suspended','اتصال العميل · موقوف')));
            const label=node('span','','provider-summary-action');
            const newBadge=newProviderBadge(entry.new_until);if(newBadge)info.append(newBadge);
            const count=node('small',entry.model_count+' '+tr('catalog models','نموذج محفوظ'));
            info.append(node('small','Pi: '+entry.pi_model_count+' · '+tr('External: ','خارج Pi: ')+entry.external_model_count));
            const hint=button(tr('Manage models','إدارة النماذج'),()=>openCustomer());hint.classList.add('provider-manage-models');
            const arrow=node('span','⌄','provider-expand-chevron');
            arrow.setAttribute('aria-hidden','true');
            label.append(count,hint);
            if(entry.enabled){
              const refreshOne=button('⟳',async()=>{
                const receipt=await api('/api/admin/ai-catalog/providers/'+encodeURIComponent(entry.provider_id)+'/external-save',{method:'POST'});
                if(receipt.database_verified!==true)throw Error(tr('Database save not confirmed','لم يتأكد الحفظ في قاعدة البيانات'));
                if(receipt.providers?.[0]?.status==='no_data')toast(tr('No matching external catalog','لا يوجد فهرس خارجي مطابق'));
                if(refreshInventoryCounts)await refreshInventoryCounts();
                await reload();
              });
              refreshOne.title=tr('Refresh this provider only','تحديث هذا المزود فقط');refreshOne.setAttribute('aria-label',refreshOne.title);
              label.append(refreshOne);
            }
            header.append(providerBrand({id:entry.provider_id,name:entry.provider_id}),info,label);
            const content=node('div','','provider-connected-content');
            const actions=node('div','','manage-actions');
            const toggle=button(entry.enabled?
              tr('Suspend customer provider','إيقاف مزوّد العميل'):
              tr('Restore customer provider','إعادة تفعيل مزوّد العميل'),async()=>{
              if(!await window.confirmAction(tr('Change this customer connection status?','تغيير حالة اتصال هذا العميل؟')))return;
              toggle.disabled=true;
              try{
                await api('/api/admin/ai-connections/'+encodeURIComponent(entry.user_id)+'/'+encodeURIComponent(entry.provider_id),{
                  method:'PATCH',body:JSON.stringify({enabled:!entry.enabled})
                });
                await reload();
              }catch(error){toggle.disabled=false;toast(error.message||String(error));}
            });
            const remove=button(tr('Delete customer connection','حذف اتصال العميل'),async()=>{
              if(!await window.confirmAction(tr(
                'Permanently delete this customer provider connection and its encrypted key? This cannot be undone.',
                'حذف اتصال العميل ومفتاحه المشفر نهائيًا؟ لا يمكن التراجع عن ذلك.')))return;
              remove.disabled=true;
              try{
                await api('/api/admin/ai-connections/'+encodeURIComponent(entry.user_id)+'/'+encodeURIComponent(entry.provider_id),{method:'DELETE'});
                await reload();
              }catch(error){remove.disabled=false;toast(error.message||String(error));}
            });
            toggle.classList.add(entry.enabled?'provider-action-danger':'provider-action-refresh');remove.classList.add('provider-action-danger');actions.append(toggle,remove);content.append(actions);
            const modelBox=node('div','','provider-connected-models');content.append(modelBox);
            detail.append(header);customerGrid.append(detail);
            async function openCustomer(){
              if(providerDrawer?.open&&providerDrawer.contains(content))return;
              const p={id:entry.provider_id,name:entry.provider_id,personal_connected:true,enabled:entry.enabled,model_count:entry.model_count};
              const dialog=openProviderDrawer(p,content,hint,entry.username||entry.user_id);
              if(!dialog)return;
              modelBox.textContent=tr('Loading saved models…','جارٍ تحميل النماذج المحفوظة…');
              try{await renderModelPanel(p,modelBox,count,entry.user_id);}
              catch(error){if(dialog.open)modelBox.replaceChildren(node('p',error.message||String(error),'connection-error'),button(tr('Retry','إعادة المحاولة'),()=>{dialog.close();return openCustomer();}));}
            }
          }
        }).catch(error=>{if(alive()&&overview.isConnected)overview.append(node('p',error.message));});
      }
    }
    // The main provider heading now owns the add-provider action.
    async function refresh(){
      if(!alive())return;
      view.ready=false;
      message(tr('Loading account connections…','جارٍ تحميل اتصالات الحساب…'));
      try{
        const rows=await accountCatalogRows();
        if(!alive())return;
        snapshot={providers:rows};
        view.ready=true;renderConnected();
        message(rows.length?tr('Connected services: ','الخدمات المربوطة: ')+rows.length:'');
      }catch(error){if(alive())message(error.message||String(error),true);}
    }
    function invalidateOwnedWorkspaceProviders(){
      // Account connections are shared across all of this user's workspaces.
      // Clear stale composer snapshots without changing active project/session.
      if(activeWorkspace?.id)window.workspaceRuntime.invalidate(activeWorkspace.id);
    }
    async function reload(){
      // Invalidate only account catalog presentation; keep active Pi session.
      window.nativeDirectTest?.forget({keepSession:true});
      invalidateOwnedWorkspaceProviders();
      if(window.refreshWorkspaceChoices)window.refreshWorkspaceChoices('',false).catch(()=>{});
      return refresh();
    }
    const providerHeading=buildProviderHeading();
    connectedBox.classList.add('provider-reference-section');
    connectedBox.replaceChildren(providerHeading);
    view.refresh=refresh;
    await refresh();
  }

  async function roles(body,platform=false){const box=section(body,tr('User roles','أدوار المستخدمين'));for(const u of await api('/api/admin/users'))row(box,u.username,u.role,[...(currentUser.role==='owner'&&u.id!==currentUser.id&&u.role!=='owner'?[button(tr('Change role','تغيير الدور'),async()=>{const picked=await window.requestForm(tr('Change role','تغيير الدور'),[{name:'role',label:tr('Role','الدور'),value:u.role,options:['admin','support','finance','customer']}]);const role=picked?.role;if(!role)return;await api('/api/admin/users/'+u.id+'/role',{method:'PUT',body:JSON.stringify({role})});await open('roles',true)})]:[])]);box.append(node('p',tr('Only an owner can assign roles. Finance can manage platform payment methods through its authorized API. Support currently has account-only access.','المالك وحده يعيّن الأدوار. دور المالية يتيح إدارة وسائل المنصة عبر واجهته المصرح بها. الدعم يمتلك حاليًا صلاحيات الحساب الشخصي فقط.')))}
  function clientActivityLabel(action){
    const labels={
      'password.changed':['Password changed','تم تغيير كلمة المرور'],
      'password.reset':['Password reset','تمت إعادة تعيين كلمة المرور'],
      'password.recovery_delivery_unavailable':['Password recovery message could not be sent','تعذر إرسال رسالة استعادة كلمة المرور'],
      'session.revoked':['Sign-in session ended','تم إنهاء جلسة دخول'],
      'session.login':['Successful sign-in','تسجيل دخول ناجح'],
      'security.failed_login':['Failed sign-in','محاولة دخول غير ناجحة'],
      'account.reactivation_verified':['Account reactivation verified','تم تأكيد طلب إعادة تفعيل الحساب'],
      'account.reactivation_completed':['Account reactivated','تمت إعادة تفعيل الحساب'],
      'account.suspended':['Account suspended','تم تعليق الحساب'],
      'account.deletion_requested':['Account deletion requested','تم طلب حذف الحساب'],
      'billing.method_created':['Payment method added','تمت إضافة وسيلة دفع'],
      'billing.method_updated':['Payment method updated','تم تحديث وسيلة الدفع'],
      'billing.method_deleted':['Payment method removed','تم حذف وسيلة الدفع'],
      'github.disconnected':['GitHub disconnected','تم إلغاء ربط GitHub'],
      'role.changed':['Account permissions updated','تم تحديث صلاحيات الحساب'],
      'marketing.opt_in':['Marketing messages enabled','تم تفعيل الرسائل التسويقية'],
      'marketing.opt_out':['Marketing messages disabled','تم إيقاف الرسائل التسويقية']
    };
    return tr(...(labels[String(action).split(':')[0]]||(String(action).startsWith('provider')?['Provider connection activity','نشاط اتصال بأحد المزوّدات']:['Account activity recorded','تم تسجيل نشاط متعلق بالحساب'])));
  }
  async function platformAudit(body){
    const heading=node('h1',tr('Audit log','سجل التدقيق'));
    const filters=node('form','','admin-filters');
    const category=select(filters,tr('Event category','نوع الحدث'),'category',[
      ['',tr('All categories','جميع الأنواع')],['account',tr('Accounts','الحسابات')],
      ['security',tr('Security','الأمان')],['ai',tr('Models and providers','النماذج والمزوّدون')],
      ['github','GitHub'],['support',tr('Support','الدعم')],['preview',tr('Previews','المعاينات')]
    ]);
    const from=input(filters,tr('From (UTC)','من (UTC)'),'from_date','date');
    const to=input(filters,tr('Through (UTC)','إلى (UTC)'),'to_date','date');
    const apply=node('button',tr('Apply filters','تطبيق الفلاتر'),'button');apply.type='submit';filters.append(apply);
    const status=node('p','','admin-feedback');status.setAttribute('role','status');
    const wrap=node('div','','table-wrap admin-responsive-table');
    const table=node('table');const header=table.createTHead().insertRow();
    const headings=[tr('Event','الحدث'),tr('Time','التوقيت'),tr('Actions','الإجراءات')];
    for(const label of headings){const th=node('th',label);th.scope='col';header.append(th);}
    const rows=table.createTBody();wrap.append(table);
    const older=button(tr('Older records','سجلات أقدم'),()=>load(false));older.hidden=true;
    body.append(heading,filters,status,wrap,older);
    const labels={
      'session.login':tr('Signed in','تسجيل دخول ناجح'), 'security.failed_login':tr('Failed sign-in','محاولة دخول فاشلة'),
      'session.revoked':tr('Session ended','إنهاء جلسة'), 'ai.platform_models.published':tr('Published models','نشر نماذج'),
      'support.feedback_reply':tr('Support replied','الرد على رسالة دعم'), 'github.repository_linked':tr('Repository linked','ربط مستودع'),
      'github.repository_detached':tr('Repository detached','فصل مستودع'), 'account.admin_updated':tr('Account updated','تعديل حساب'),
      'ai.external_catalog.saved':tr('Provider catalog saved','حفظ فهرس مزوّد'), 'ai.external_catalog.discovered':tr('Provider catalog scanned','فحص فهرس مزوّد'),
      'ai.connection.verified':tr('Provider connection verified','توثيق اتصال مزوّد'), 'password.changed':tr('Password changed','تغيير كلمة المرور'),
      'password.reset':tr('Password reset','إعادة تعيين كلمة المرور')
    };
    const datetime=new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short'});
    let before, query, revision=0;
    async function load(reset){
      const version=++revision;
      if(reset){
        before=undefined;older.hidden=true;rows.replaceChildren();
        query=new URLSearchParams();
        for(const field of [category,from,to])if(field.value)query.set(field.name,field.value);
        if(from.value&&to.value&&from.value>to.value){status.textContent=tr('The start date must be on or before the end date.','يجب أن يسبق تاريخ البداية تاريخ النهاية أو يساويه.');return;}
      }
      status.textContent=tr('Loading events…','جارٍ تحميل الأحداث…');
      const params=new URLSearchParams(query);if(before!==undefined)params.set('before',String(before));
      try{
        const items=await api('/api/admin/logs?'+params);
        if(version!==revision||!body.contains(rows))return;
        for(const item of items){
          const row=rows.insertRow();const event=node('td',labels[item.action]||clientActivityLabel(item.action));
          event.title=item.action;
          const date=new Date(item.created_at);
          const timestamp=Number.isNaN(date.getTime())?'—':datetime.format(date);
          row.append(event,node('td',timestamp));
          const actions=row.insertCell();actions.append(window.adminRecordAction('icon-eye',tr('Review event','مراجعة الحدث'),()=>
            window.openAdminRecordReview(event.textContent,[[tr('Event code','رمز الحدث'),item.action],
              [tr('Time','التوقيت'),timestamp],[tr('Record number','رقم السجل'),item.id],
              [tr('Actor ID','معرّف صاحب الإجراء'),item.actor_id],[tr('Account ID','معرّف الحساب'),item.subject_id]])));
          [...row.cells].forEach((cell,index)=>{cell.dataset.label=headings[index];});
        }
        before=items.at(-1)?.id;older.hidden=items.length<100;
        status.textContent=rows.children.length?tr('Events shown: ','الأحداث المعروضة: ')+rows.children.length:tr('No matching events.','لا توجد أحداث مطابقة.');
      }catch{
        if(version===revision&&body.contains(rows))status.textContent=tr('Could not load the audit log. Try again.','تعذّر تحميل سجل التدقيق. حاول مجددًا.');
      }
    }
    filters.onsubmit=event=>{event.preventDefault();void load(true);};
    await load(true);
  }
  async function logs(body,platform=false,securityOnly=false){
    if(platform)return platformAudit(body);
    const box=section(body,tr(securityOnly?'Login / security activity':'Account activity',securityOnly?'نشاط الدخول والأمان':'نشاط الحساب'));
    const timeline=!securityOnly&&Boolean(body.closest('[data-client-panel="account"]'));
    if(securityOnly)box.append(node('p',tr('Recorded sign-ins, password changes and session activity.','عمليات تسجيل الدخول وتغيير كلمة المرور وإجراءات الجلسات المسجّلة.')));
    const list=timeline?node('ol','','account-activity-list'):null;if(list)box.append(list);
    let before;
    async function load(){
      const items=await api('/api/account/logs'+(before?'?before='+before:''));
      for(const r of items.filter(r=>/^(password|session|auth|security|role)\./.test(r.action)===securityOnly)){
        if(list){const item=node('li'),icon=node('span','','account-activity-icon');icon.append(gridIcon(String(r.action).startsWith('billing')?'icon-file':'icon-clock'));const text=node('div'),date=node('time',new Date(r.created_at).toLocaleString(lang==='ar'?'ar-u-nu-latn':'en'));date.dateTime=r.created_at;text.append(node('strong',clientActivityLabel(r.action)),date);item.append(icon,text);list.append(item);}
        else row(box,clientActivityLabel(r.action),new Date(r.created_at).toLocaleString());
      }
      if(list&&!list.children.length&&!box.querySelector('.account-activity-empty'))box.append(node('p',tr('No account activity yet.','لا يوجد نشاط للحساب بعد.'),'account-activity-empty'));
      before=items.at(-1)?.id;more.hidden=items.length<100;
    }
    const more=button(tr('Older records','سجلات أقدم'),load);body.append(more);await load();
  }

  async function locations(body,platform=false){
    body.append(node('h1',tr('Platform settings','إعدادات المنصة')));
    const box=section(body,tr('Locations','المواقع'));
    const filters=node('div','','admin-filters');box.append(filters);
    const picker=select(filters,tr('Type','النوع'),'type',[
      ['countries',tr('Countries','الدول')],['regions',tr('Regions','المناطق')],['cities',tr('Cities','المدن')]]);
    const search=input(filters,tr('Search locations','ابحث عن موقع'),'location_search','search');
    const parentFilter=select(filters,tr('Filter by parent','تصفية بالموقع الأب'),'parent_filter',[]);
    const choice=select(box,tr('Choose a location','اختر الموقع'),'selected_location',[]);
    const status=node('p','','admin-feedback');status.setAttribute('role','status');
    const actions=node('div','','admin-location-actions');box.append(status,actions);
    const editor=node('div');box.append(editor);
    let editing=null,revision=0,records=[],parents=[],loading=true;
    let code,parent;
    const type=()=>picker.value;
    const usesParent=()=>type()!=='countries';
    const parentId=row=>row.country_id??row.region_id??null;
    const selected=()=>records.find(row=>String(row.id)===choice.value);
    const noChoice=()=>new Option(tr('Select from the list','اختر من القائمة'),'');
    const f=form(editor,fields=>{
      const name=input(fields,tr('Name','الاسم'),'name');name.required=true;name.maxLength=120;
      code=input(fields,tr('Country code','رمز الدولة'),'code');code.pattern='[A-Za-z]{2}';code.maxLength=2;
      parent=select(fields,tr('Parent location','الموقع الأب'),'parent_id',[]);
      select(fields,tr('Enabled','مفعّل'),'enabled',[['true',tr('Yes','نعم')],['false',tr('No','لا')]]);
    },tr('Save','حفظ'),async(values)=>{
      const locationType=type(),id=editing;
      const data={name:values.name,enabled:values.enabled==='true'};
      if(usesParent())data.parent_id=id?parentId(records.find(row=>row.id===id)):Number(values.parent_id);
      else data.code=values.code.toUpperCase();
      await api('/api/admin/locations/'+locationType+(id?'/'+id:''),{method:id?'PUT':'POST',body:JSON.stringify(data)});
      if(type()===locationType)await refresh(id);
      toast(tr('Location saved.','حُفظ الموقع.'));
    });
    const dialog=f.formDialog;
    const dialogTitle=dialog.querySelector('h2');
    const add=f.dialogTrigger;
    add.textContent=tr('Add location','إضافة موقع');
    actions.append(add);
    add.onclick=()=>openEditor(null);
    const edit=button(tr('Edit location','تعديل الموقع'),()=>{const row=selected();if(row)openEditor(row);});
    edit.prepend(gridIcon('icon-edit'));
    const review=window.adminRecordAction('icon-eye',tr('Review location','مراجعة الموقع'),()=>{
      const row=selected();if(!row)return;
      const parent=parents.find(item=>item.id===parentId(row));
      window.openAdminRecordReview(row.name,[[tr('Status','الحالة'),row.enabled?tr('Enabled','مفعّل'):tr('Disabled','معطّل')],
        [tr('Country code','رمز الدولة'),row.code],[tr('Parent location','الموقع الأب'),parent?.name]]);
    });
    const changeState=button(tr('Toggle location','تغيير حالة الموقع'),async()=>{
      const row=selected(),locationType=type();if(!row)return;
      if(row.enabled&&!await window.confirmAction(tr('Disable this location for new selections?','تعطيل اختيار هذا الموقع في السجلات الجديدة؟')))return;
      if(type()!==locationType||selected()?.id!==row.id)return;
      const values={name:row.name,code:row.code||null,parent_id:parentId(row),enabled:!row.enabled};
      await api('/api/admin/locations/'+locationType+'/'+row.id,{method:'PUT',body:JSON.stringify(values)});
      if(type()===locationType)await refresh(row.id);
    });
    actions.append(review,edit,changeState);
    function openEditor(row){
      if(loading)return;
      editing=row?.id??null;f.reset();
      dialogTitle.textContent=row?tr('Edit location','تعديل الموقع'):tr('Add location','إضافة موقع');
      const hierarchical=usesParent();
      code.parentElement.hidden=hierarchical;code.disabled=hierarchical;code.required=!hierarchical;
      parent.parentElement.hidden=!hierarchical;parent.disabled=!hierarchical||Boolean(row);parent.required=hierarchical;
      parent.replaceChildren(noChoice(),...parents.map(item=>new Option(item.name,String(item.id))));
      if(row){f.elements.name.value=row.name;code.value=row.code||'';parent.value=String(parentId(row)??'');f.elements.enabled.value=String(row.enabled);}
      else if(hierarchical)parent.value=parentFilter.value;
      f.querySelector('[role=alert]')?.remove();f.openDialog();
    }
    function syncActions(){
      const row=selected();review.disabled=edit.disabled=changeState.disabled=loading||!row;add.disabled=loading;
      changeState.replaceChildren(gridIcon(row?.enabled?'icon-stop':'icon-restore'),
        document.createTextNode(row?.enabled?tr('Disable location','تعطيل الموقع'):tr('Enable location','تفعيل الموقع')));
    }
    function renderChoices(keep=choice.value){
      const term=search.value.trim().toLocaleLowerCase(),scope=parentFilter.value;
      const visible=records.filter(row=>(!scope||String(parentId(row))===scope)&&
        [row.name,row.code].some(value=>String(value||'').toLocaleLowerCase().includes(term)));
      choice.replaceChildren(noChoice(),...visible.map(row=>new Option(row.name+' · '+(row.enabled?tr('Enabled','مفعّل'):tr('Disabled','معطّل')),String(row.id))));
      if(visible.some(row=>String(row.id)===String(keep)))choice.value=String(keep);
      choice.disabled=loading||!visible.length;
      status.textContent=loading?tr('Loading locations…','جارٍ تحميل المواقع…'):
        visible.length?tr('Locations shown: ','المواقع المعروضة: ')+visible.length:tr('No matching locations.','لا توجد مواقع مطابقة.');
      syncActions();
    }
    async function refresh(keep=choice.value){
      const request=++revision,kind=type(),scope=parentFilter.value;
      loading=true;renderChoices(keep);
      try{
        const [items,ancestors]=await Promise.all([api('/api/admin/locations/'+kind),
          kind==='countries'?[]:api('/api/admin/locations/'+(kind==='regions'?'countries':'regions'))]);
        if(request!==revision||!body.contains(choice))return;
        records=items.sort((a,b)=>a.name.localeCompare(b.name,lang));parents=ancestors.sort((a,b)=>a.name.localeCompare(b.name,lang));
        parentFilter.parentElement.hidden=!usesParent();
        parentFilter.replaceChildren(new Option(tr('All parent locations','جميع المواقع الرئيسية'),''),...parents.map(item=>new Option(item.name,String(item.id))));
        if(parents.some(row=>String(row.id)===scope))parentFilter.value=scope;
        loading=false;renderChoices(keep);
      }catch(error){
        if(request!==revision||!body.contains(choice))return;
        records=[];loading=false;renderChoices();status.textContent=error.message;
      }
    }
    picker.onchange=()=>{records=[];parents=[];search.value='';parentFilter.value='';return refresh('');};
    search.oninput=()=>renderChoices();parentFilter.onchange=()=>renderChoices();choice.onchange=syncActions;
    await refresh();
  }
  const github=$('#chatGithub');if(github)github.onclick=()=>open('connections');
  const oldRefreshGit=refreshGit;refreshGit=async function(){await oldRefreshGit();const b=$('#manageProviders');if(b)b.onclick=()=>open('providers')};
  const welcome=$('#welcomePrompt');const connect=button(tr('Connect GitHub · choose repository & branch','اربط GitHub · اختر المستودع والفرع'),()=>open('connections'));connect.classList.add('landing-connect');const logo=document.createElementNS('http://www.w3.org/2000/svg','svg');const use=document.createElementNS('http://www.w3.org/2000/svg','use');use.setAttribute('href','#icon-github');logo.append(use);connect.prepend(logo);welcome.after(connect);
  const recovery=node('section','','manage-card recovery-box');recovery.hidden=true;$('#authPage').append(recovery);let resetToken=new URLSearchParams(location.hash.slice(1)).get('reset-password');if(resetToken)history.replaceState(null,'',location.pathname+location.search);
  const accountBrand=$('#authPage .auth-brand');
  const setRecoveryContent=(...content)=>recovery.replaceChildren(accountBrand.cloneNode(true),...content);
  const billingPanel=document.querySelector('[data-client-panel=billing]'),billingParent=billingPanel.parentNode,billingNext=billingPanel.nextSibling;
  function restoreBilling(){
    if(billingPanel.parentNode!==billingParent)billingParent.insertBefore(billingPanel,billingNext?.parentNode===billingParent?billingNext:null);
    billingPanel.classList.remove('active');$('#billingCancel').hidden=true;
  }
  function resetRecovery(){restoreBilling();window.passwordRecoveryActive=false;recovery.hidden=true;$('#authPage .auth-shell').hidden=false;}
  function finishPasswordReset(form){
    if(form?.elements?.password)form.elements.password.value='';
    resetToken=null;
    clearAuthenticatedState('authPage');resetRecovery();window.openAuthLogin();
    apiMessage('loginMessage',tr('Password reset. Sign in with your username or email and new password.','تم تعيين كلمة المرور. ادخل باسم المستخدم أو البريد وكلمة المرور الجديدة.'));
  }
  function showRecoveredAccountCode(data){
    // Pending accounts remain inactive until this fresh OTP is verified.
    resetToken=null;window.passwordRecoveryActive=true;
    document.getElementById('authDialog')?.close();
    showPage('authPage');$('#authPage .auth-shell').hidden=true;recovery.hidden=false;
    setRecoveryContent(
      node('h2',tr('Confirm your email','تأكيد البريد الإلكتروني')),
      node('p',tr('Enter the six-digit code sent to your email. Your 30-day trial begins only after verification.',
        'أدخل رمز التفعيل المكون من ستة أرقام المرسل إلى بريدك. تبدأ التجربة المجانية لمدة 30 يومًا بعد التحقق.'))
    );
    let challenge=data.verification_challenge;
    form(recovery,f=>{
      const code=input(f,tr('Six-digit activation code','رمز التفعيل المكون من 6 أرقام'),'code','text');
      code.required=true;code.minLength=6;code.maxLength=6;code.pattern='[0-9]{6}';
      code.inputMode='numeric';code.autocomplete='one-time-code';
    },tr('Verify and activate account','التحقق وتفعيل الحساب'),async(values,f)=>{
      const result=await api('/api/auth/verify-email-code',{
        method:'POST',body:JSON.stringify({challenge_id:challenge,code:values.code})});
      f.elements.code.value='';
      resetRecovery();renderProfile(result);
      await openWorkspaceAfterLogin();
    });
    recovery.append(button(tr('Resend activation code','إعادة إرسال رمز التفعيل'),async()=>{
      const result=await api('/api/auth/resend-verification-code',{
        method:'POST',body:JSON.stringify({challenge_id:challenge})});
      challenge=result.verification_challenge;
      toast(tr('A new code was sent to your email.','تم إرسال رمز جديد إلى بريدك المسجّل.'));
    }));
    recovery.append(button(tr('Back to login','العودة لتسجيل الدخول'),()=>closeRecovery().catch(error=>toast(error.message))));
  }
  async function closeRecovery(){
    if(window.reactivationAccount)await window.logoutSession();
    resetToken=null;resetRecovery();window.openAuthLogin();window.scrollTo(0,0);
  }
  window.addEventListener('authentication-cleared',()=>{window.reactivationAccount=null;resetRecovery();});
  window.openReactivation=async()=>{
    await authReady;
    const state=await api('/api/auth/reactivation',{allowAnonymous:true});
    window.reactivationAccount=state;window.passwordRecoveryActive=true;
    document.getElementById('authDialog')?.close();
    showPage('authPage');$('#authPage .auth-shell').hidden=true;recovery.hidden=false;
    // Email verification is complete. Billing is never part of activation.
    restoreBilling();
    setRecoveryContent(
      node('h2',tr('Reactivate your account','إعادة تفعيل حسابك')),
      node('p',tr('Email verified. Set a new password to activate your account. Subscription and payment are separate after login.',
        'تم التحقق من البريد. عيّن كلمة مرور جديدة لتفعيل الحساب. الاشتراك والدفع عمليتان منفصلتان بعد الدخول.'))
    );
    form(recovery,f=>{
      const i=input(f,tr('New password: 8+, number and symbol','كلمة مرور جديدة: 8 أحرف ورقم ورمز'),'password','password');
      i.required=true;i.minLength=8;i.maxLength=128;i.autocomplete='new-password';
    },tr('Activate account','تفعيل الحساب'),async(values,f)=>{
      await api('/api/auth/reactivation/password',{method:'POST',body:JSON.stringify(values)});
      f.elements.password.value='';
      window.reactivationAccount=null;
      finishPasswordReset(f);
    });
    recovery.append(button(tr('Back to login','رجوع للدخول'),()=>closeRecovery().catch(error=>toast(error.message))));
  };
  async function recover(reset=false){
    await authReady;window.passwordRecoveryActive=true;document.getElementById('authDialog')?.close();showPage('authPage');$('#authPage .auth-shell').hidden=true;recovery.hidden=false;
    setRecoveryContent(node('h2',tr(reset?'Reset password':'Recover password',reset?'إعادة تعيين كلمة المرور':'استعادة كلمة المرور')));
    let archived=false,activationRequired=false;
    if(reset){
      const status=node('p',tr('Checking recovery link…','جارٍ التحقق من رابط الاستعادة…'));status.setAttribute('role','status');recovery.append(status);
      try{const state=await api('/api/auth/recovery-status',{method:'POST',body:JSON.stringify({token:resetToken})});
        archived=state.reactivation_required===true;
        activationRequired=state.account_activation_required===true;status.remove();}
      catch(error){status.textContent=error.message;status.setAttribute('role','alert');recovery.append(button(tr('Back to recovery','العودة للاستعادة'),()=>recover()));return;}
    }
    if(archived){
      recovery.append(node('p',tr('Verify ownership using this email link, then set a new password. Payment is not required for activation.','أثبت ملكية الحساب باستخدام رابط البريد، ثم عيّن كلمة مرور جديدة. الدفع ليس شرطًا للتفعيل.')));
      form(recovery,()=>{},tr('Verify email and continue','إثبات البريد والمتابعة'),async()=>{
        const state=await api('/api/auth/reactivation/verify',{method:'POST',body:JSON.stringify({token:resetToken})});resetToken=null;clearAuthenticatedState();window.reactivationAccount=state;await window.openReactivation();
      });
    }else{
      if(activationRequired)recovery.append(node('p',tr(
        'Your previous account has not been activated. This email link proves mailbox ownership. Set a NEW password to activate the account; the old password will stop working.',
        'حسابك السابق لم يُفعّل بعد. يثبت رابط البريد ملكيتك للعنوان. عيّن كلمة مرور جديدة لتفعيل الحساب؛ لن تبقى كلمة المرور القديمة صالحة.'
      )));
      form(recovery,f=>{const i=input(f,tr(reset?'New password: 8+, number and symbol':'Account email',reset?'كلمة جديدة: 8 أحرف ورقم ورمز':'بريد الحساب'),reset?'password':'email',reset?'password':'email');i.required=true;if(reset){i.minLength=8;i.maxLength=128;i.autocomplete='new-password';}},tr(reset?'Reset':'Send recovery link',reset?'إعادة تعيين':'إرسال رابط الاستعادة'),async(values,f)=>{
        const data=await api(reset?'/api/auth/reset-password':'/api/auth/forgot-password',{method:'POST',body:JSON.stringify(reset?{token:resetToken,password:values.password}:values)});
        if(reset){if(data?.activation_required)showRecoveredAccountCode(data);else finishPasswordReset(f);}
        else toast(tr('If an eligible account matches, a recovery link will be emailed. Archived customers can verify ownership to renew.','إذا وُجد حساب مؤهل، سيُرسل رابط استعادة إلى البريد. يمكن للعميل المؤرشف إثبات الملكية للتجديد.'));
      });
    }
    recovery.append(button(tr('Back to login','رجوع للدخول'),()=>closeRecovery().catch(error=>toast(error.message))));window.scrollTo(0,0);
  }
  const forgot=$('#authForgotPassword');if(forgot){forgot.disabled=false;forgot.textContent=tr('Forgot password?','نسيت كلمة المرور؟');forgot.onclick=()=>recover()}
  window.renderManagement=render;
  window.openManagement=open;
  if(resetToken)recover(true).catch(error=>toast(error.message));
})();
